import { describe, it, expect } from 'vitest'
import {
  calculateEmployeePayroll,
  calculateIncomeTax2026,
  calculateNationalInsurance2026,
  classifyShiftHours,
  DEFAULT_PAYROLL_SETTINGS,
  PAYROLL_CONSTANTS_2026,
  solveHourlyRateForTarget,
} from '@/lib/israeli-payroll'
import {
  generateAccountantExcelBuffer,
  generateTimesheetTemplateBuffer,
  parseTimesheetBuffer,
  buildPayrollSummaryFromRows,
} from '@/lib/payroll-timesheet-parser'
import { parseAttendancePdfText } from '@/lib/payroll-pdf-parser'
import { createEmptyForm101Data, evaluateForm101, extractForm101FromPdfText } from '@/lib/form-101'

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
      'whole_shift_law',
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

  it('תומך בתוספת לילה בסכום קבוע, בונוס באחוזים, שעות לחשבונית וחישוב הפוך לפי סכום יעד', () => {
    const hours = {
      dayRegularHours: 100,
      dayOvertime125Hours: 8, // 8 * 1.25 = 10 שעות משוקללות
      dayOvertime150Hours: 2, // 2 * 1.50 = 3 שעות משוקללות
      nightRegularHours: 10,
      nightOvertime125Hours: 0,
      nightOvertime150Hours: 0,
      shabbatHours: 0,
    }
    const res = calculateEmployeePayroll(hours, {
      ...DEFAULT_PAYROLL_SETTINGS,
      hourlyRate: 50,
      nightBonusMode: 'amount',
      nightBonusFixedAmount: 10, // +10 ש"ח לשעת לילה = 1.2x
      bonusMode: 'percent',
      bonusPercent: 10,
      includeIncomeTax: false,
      includeNationalInsurance: false,
      includePension: false,
    })

    // שעות פיזיות = 120, שעות משוקללות לחשבונית = 100 + 10 + 3 + 10*1.2 = 125
    expect(res.invoice.actualWorkedHours).toBe(120)
    expect(res.invoice.weightedInvoiceHours).toBe(125)
    expect(res.earnings.nightBonusPay).toBe(100)
    // שכר שעות = 125 * 50 = 6250, בונוס 10% = 625, סה"כ ברוטו = 6875
    expect(res.totals.grossSalary).toBe(6875)
    expect(res.invoice.invoiceTotalWithVat).toBe(8112.5)

    // חישוב הפוך לפי נטו רצוי של 10,000 ש"ח
    const solvedRate = solveHourlyRateForTarget('net', 10000, hours, DEFAULT_PAYROLL_SETTINGS)
    const verify = calculateEmployeePayroll(hours, {
      ...DEFAULT_PAYROLL_SETTINGS,
      hourlyRate: solvedRate,
    })
    expect(Math.abs(verify.totals.netSalary - 10000)).toBeLessThan(2)
  })

  it('מפצל משמרת חצי-יום חצי-לילה במדויק (לפני 22:00 יום, 22:00-06:00 לילה) ומחשב פרופיל נמל +2 ₪', () => {
    // 18:00 - 06:00 (12 שעות): 5 ימים בשבוע -> תקן 8.6 שעות
    // 18:00 - 22:00 (4 שעות) יום רגיל 100%
    // 22:00 - 02:36 (4.6 שעות) לילה רגיל 100%
    // 02:36 - 04:36 (2 שעות) לילה 125%
    // 04:36 - 06:00 (1.4 שעות) לילה 150%
    const shift = classifyShiftHours(
      { date: '2026-11-02', startTime: '18:00', endTime: '06:00', breakMinutes: 0 },
      5,
      'split_22_06',
    )
    expect(shift.breakdown.dayRegularHours).toBe(4)
    expect(shift.breakdown.nightRegularHours).toBe(4.6)
    expect(shift.breakdown.nightOvertime125Hours).toBe(2)
    expect(shift.breakdown.nightOvertime150Hours).toBe(1.4)

    // פרופיל נמל: תעריף 48 ₪ + 2 ₪ לילה = 50 ₪ רגיל לילה, 62.5 ₪ 125% לילה, 75 ₪ 150% לילה
    const pay = calculateEmployeePayroll(shift.breakdown, {
      ...DEFAULT_PAYROLL_SETTINGS,
      hourlyRate: 48,
      nightBonusMode: 'amount',
      nightBonusFixedAmount: 2,
      applyNightBonusToOvertime: true,
      includeIncomeTax: false,
      includeNationalInsurance: false,
      includePension: false,
    })
    // 4*48 + 4.6*50 + 2*62.5 + 1.4*75 = 192 + 230 + 125 + 105 = 652
    expect(pay.totals.grossSalary).toBe(652)
  })

  it('מפענח טקסט דוח נוכחות PDF של נמל אשדוד כולל כיוון RTL של כניסה/יציאה', () => {
    const sample = `
אהרון אביאל
שם עובד:
2497
מס' עובד:
01/12/26  14:46:58
א17:4505:4412:0108:0002:0008:00א, ב
01/1101:45
ש07/11
יום שבת
ה05:5517:5012:0507:0002:0007:00ג, ב
12/1103:05
`
    const parsed = parseAttendancePdfText(sample, 5, 'split_22_06')
    expect(parsed.employees.length).toBe(1)
    expect(parsed.employees[0].employeeName).toBe('אהרון אביאל')
    expect(parsed.employees[0].employeeIdNumber).toBe('2497')
    expect(parsed.employees[0].shifts.length).toBe(2)
    // שורה 1: 05:44 -> 17:45 (12:01 שעות יום)
    expect(parsed.employees[0].shifts[0].startTime).toBe('05:44')
    expect(parsed.employees[0].shifts[0].endTime).toBe('17:45')
    // שורה 2: 17:50 -> 05:55 (משמרת חצי יום חצי לילה)
    expect(parsed.employees[0].shifts[1].startTime).toBe('17:50')
    expect(parsed.employees[0].shifts[1].endTime).toBe('05:55')
  })

  it('מציג תעריפי 125% (50×1.25=62.5) ו-150% (50×1.5=75) במדויק', () => {
    const res = calculateEmployeePayroll(
      {
        dayRegularHours: 10,
        dayOvertime125Hours: 2,
        dayOvertime150Hours: 1,
        nightRegularHours: 0,
        nightOvertime125Hours: 0,
        nightOvertime150Hours: 0,
        shabbatHours: 0,
      },
      {
        ...DEFAULT_PAYROLL_SETTINGS,
        hourlyRate: 50,
        includeIncomeTax: false,
        includeNationalInsurance: false,
        includePension: false,
      },
    )
    expect(res.rates.day125Rate).toBe(62.5)
    expect(res.rates.day150Rate).toBe(75)
    expect(res.earnings.dayOvertime125Pay).toBe(125)
    expect(res.earnings.dayOvertime150Pay).toBe(75)
  })

  it('מחשב נקודות זיכוי מטופס 101 לפי מדריכי רשות המסים 2026', () => {
    const form = createEmptyForm101Data()
    form.firstName = 'דנה'
    form.lastName = 'לוי'
    form.idNumber = '123456789'
    form.gender = 'female' // 2.25 + 0.5 = 2.75
    form.birthDate = '1992-05-10'
    form.phone = '0501234567'
    form.address = 'הרצל 10 אשדוד'
    form.section8.singleParent = true // +1.0
    form.section8.academicDegree = 'bachelor' // +1.0
    form.children = [
      { name: 'ילד א', birthDate: '2024-03-01', inCustody: true, receivesChildAllowance: true }, // גיל 2 -> 4.5
      { name: 'ילד ב', birthDate: '2018-06-01', inCustody: true, receivesChildAllowance: true }, // גיל 8 -> 2.0
    ]

    const ev = evaluateForm101(form)
    // 2.25 + 0.5 + 1.0 + 1.0 + 4.5 + 2.0 = 11.25
    expect(ev.totalCreditPoints).toBe(11.25)
    expect(ev.completenessStatus).toBe('COMPLETE')
    expect(ev.missingFields.length).toBe(0)
  })

  it('מחלץ ת.ז, אימייל, טלפון, תאריך לידה וקופת חולים מטקסט של טופס 101', () => {
    const sample101Text = `
שנת המס
2026
9 5 1 7 4 8 2 9 2
2 1 2 9 5 0 6 6 1
0546181970
mish5025977@gmail.com
1 4 0 7 2 0 0 2
0 1 0 1 2 0 2 6
כללית
`
    const extracted = extractForm101FromPdfText(sample101Text)
    expect(extracted.taxYear).toBe(2026)
    expect(extracted.idNumber).toBe('212950661')
    expect(extracted.employerDeductionsFile).toBe('951748292')
    expect(extracted.phone).toBe('0546181970')
    expect(extracted.email).toBe('mish5025977@gmail.com')
    expect(extracted.birthDate).toBe('2002-07-14')
    expect(extracted.startDate).toBe('2026-01-01')
    expect(extracted.healthFund).toBe('כללית')
  })
})
