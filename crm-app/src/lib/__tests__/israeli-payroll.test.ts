import { describe, it, expect } from 'vitest'
import {
  calculateEmployeePayroll,
  calculateIncomeTax2026,
  calculateNationalInsurance2026,
  classifyShiftHours,
  DEFAULT_PAYROLL_SETTINGS,
  PAYROLL_CONSTANTS_2026,
} from '@/lib/israeli-payroll'
import {
  generateAccountantExcelBuffer,
  generateTimesheetTemplateBuffer,
  parseTimesheetBuffer,
  buildPayrollSummaryFromRows,
} from '@/lib/payroll-timesheet-parser'

describe('Israeli Payroll Engine 2026', () => {
  it('מחשב משמרת יום רגילה ונוספות 125% ו-150% בשבוע עבודה 5 ימים', () => {
    // 08:00 - 20:00 (12 שעות ברוטו) פחות 30 דק הפסקה = 11.5 שעות נטו
    // 5 ימים בשבוע -> תקן 8.6 שעות, 2 שעות ב-125%, 0.9 שעות ב-150%
    const shift = classifyShiftHours(
      { date: '2026-11-02', startTime: '08:00', endTime: '20:00', breakMinutes: 30 },
      5,
    )
    expect(shift.isNightShift).toBe(false)
    expect(shift.netHours).toBe(11.5)
    expect(shift.breakdown.dayRegularHours).toBe(8.6)
    expect(shift.breakdown.dayOvertime125Hours).toBe(2)
    expect(shift.breakdown.dayOvertime150Hours).toBe(0.9)
  })

  it('מזהה משמרת לילה (לפחות 2 שעות בין 22:00-06:00) ומקצר תקן ל-7 שעות', () => {
    // 22:00 - 08:30 (10.5 שעות ברוטו) פחות 30 דק הפסקה = 10 שעות נטו
    // משמרת לילה -> 7 שעות רגילות לילה, 2 שעות נוספות לילה 125%, 1 שעה נוספת לילה 150%
    const shift = classifyShiftHours(
      { date: '2026-11-02', startTime: '22:00', endTime: '08:30', breakMinutes: 30 },
      5,
    )
    expect(shift.isNightShift).toBe(true)
    expect(shift.regularThreshold).toBe(7)
    expect(shift.breakdown.nightRegularHours).toBe(7)
    expect(shift.breakdown.nightOvertime125Hours).toBe(2)
    expect(shift.breakdown.nightOvertime150Hours).toBe(1)
  })

  it('מחשב שעות שבת ב-150% מהשעה הראשונה', () => {
    const shift = classifyShiftHours(
      { date: '2026-11-07', startTime: '10:00', endTime: '16:00', breakMinutes: 0 },
      5,
    )
    expect(shift.breakdown.shabbatHours).toBe(6)
    expect(shift.breakdown.dayRegularHours).toBe(0)
  })

  it('מחשב תוספת לילה עם ובלי הכללה בשעות נוספות לילה', () => {
    const hours = {
      dayRegularHours: 0,
      dayOvertime125Hours: 0,
      dayOvertime150Hours: 0,
      nightRegularHours: 10,
      nightOvertime125Hours: 2,
      nightOvertime150Hours: 0,
      shabbatHours: 0,
    }

    const withoutBonus = calculateEmployeePayroll(hours, {
      ...DEFAULT_PAYROLL_SETTINGS,
      hourlyRate: 50,
      nightBonusPercent: 0,
      applyNightBonusToOvertime: false,
      includeIncomeTax: false,
      includeNationalInsurance: false,
      includePension: false,
    })
    // 10 * 50 + 2 * 50 * 1.25 = 500 + 125 = 625
    expect(withoutBonus.totals.grossSalary).toBe(625)

    const with20BonusRegularOnly = calculateEmployeePayroll(hours, {
      ...DEFAULT_PAYROLL_SETTINGS,
      hourlyRate: 50,
      nightBonusPercent: 20,
      applyNightBonusToOvertime: false,
      includeIncomeTax: false,
      includeNationalInsurance: false,
      includePension: false,
    })
    // 10 * 50 * 1.2 + 2 * 50 * 1.25 = 600 + 125 = 725
    expect(with20BonusRegularOnly.earnings.nightBonusPay).toBe(100)
    expect(with20BonusRegularOnly.totals.grossSalary).toBe(725)

    const with20BonusAllNight = calculateEmployeePayroll(hours, {
      ...DEFAULT_PAYROLL_SETTINGS,
      hourlyRate: 50,
      nightBonusPercent: 20,
      applyNightBonusToOvertime: true,
      includeIncomeTax: false,
      includeNationalInsurance: false,
      includePension: false,
    })
    // 10 * 60 + 2 * 60 * 1.25 = 600 + 150 = 750
    expect(with20BonusAllNight.totals.grossSalary).toBe(750)
  })

  it('מחשב מס הכנסה 2026 מדויק כולל נקודות זיכוי וזיכוי פנסיה סעיף 45א', () => {
    // הכנסה 15,000 ש"ח, 2.25 נקודות זיכוי (2.25 * 242 = 544.50), הפקדת פנסיה 600 ש"ח (35% = 210)
    // מדרגה 1: 7010 * 10% = 701
    // מדרגה 2: (10060 - 7010) * 14% = 3050 * 0.14 = 427
    // מדרגה 3: (15000 - 10060) * 20% = 4940 * 0.20 = 988
    // מס גולמי: 701 + 427 + 988 = 2,116
    // פחות זיכויים: 2,116 - 544.50 - 210 = 1,361.50
    const tax = calculateIncomeTax2026(15000, 2.25, 600)
    expect(tax.grossTaxBeforeCredits).toBe(2116)
    expect(tax.creditPointsValue).toBe(544.5)
    expect(tax.pensionCreditValue).toBe(210)
    expect(tax.finalIncomeTax).toBe(1361.5)
  })

  it('מחשב ביטוח לאומי ומס בריאות 2026 בשתי המדרגות ועד התקרה', () => {
    // ברוטו 12,000:
    // מדרגה 1 (7,703): ב"ל 1.04% = 80.11, בריאות 3.23% = 248.81, מעסיק 4.51% = 347.41
    // מדרגה 2 (4,297): ב"ל 7% = 300.79, בריאות 5.17% = 222.15, מעסיק 7.6% = 326.57
    const ni = calculateNationalInsurance2026(12000)
    expect(ni.employeeNI).toBe(380.9)
    expect(ni.employeeHealth).toBe(470.96)
    expect(ni.employeeTotal).toBe(851.86)
    expect(ni.employerNI).toBe(673.98)

    // מעל התקרה (51,910) המס לא גדל
    const niCap = calculateNationalInsurance2026(PAYROLL_CONSTANTS_2026.nationalInsurance.maxCeiling)
    const niOver = calculateNationalInsurance2026(80000)
    expect(niOver).toEqual(niCap)
  })

  it('מפענח קובץ תבנית Excel ומייצר קובץ לרואה חשבון', () => {
    const template = generateTimesheetTemplateBuffer()
    const parsed = parseTimesheetBuffer(template, 5)
    expect(parsed.detectedMode).toBe('shifts')
    expect(parsed.employees.length).toBe(2)

    const summary = buildPayrollSummaryFromRows(parsed.employees, DEFAULT_PAYROLL_SETTINGS)
    expect(summary.length).toBe(2)
    expect(summary[0].result.totals.grossSalary).toBeGreaterThan(0)

    const accountantBuf = generateAccountantExcelBuffer(
      summary,
      DEFAULT_PAYROLL_SETTINGS,
      parsed.employees.flatMap((e) => e.shifts),
      'נובמבר 2026',
    )
    expect(accountantBuf.byteLength).toBeGreaterThan(1000)
  })
})
