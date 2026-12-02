import * as XLSX from 'xlsx'
import {
  calculateEmployeePayroll,
  classifyShiftHours,
  PAYROLL_CONSTANTS_2026,
  sumShiftBreakdowns,
  type ClassifiedShift,
  type PayrollCalculationResult,
  type PayrollHoursInput,
  type PayrollSettingsInput,
  type ShiftInput,
  type SplitDayNightMode,
  type WorkWeekDays,
} from '@/lib/israeli-payroll'

export interface ParsedEmployeeTimesheet {
  id: string
  employeeName: string
  employeeIdNumber: string
  hourlyRateOverride?: number
  creditPointsOverride?: number
  travelAllowanceOverride?: number
  bonusAmountOverride?: number
  shifts: ClassifiedShift[]
  hours: PayrollHoursInput
  sourceMode: 'shifts' | 'summary'
}

export interface TimesheetParseResult {
  employees: ParsedEmployeeTimesheet[]
  warnings: string[]
  detectedMode: 'shifts' | 'summary'
  rowCount: number
}

export interface AccountantEmployeeRow {
  employeeName: string
  employeeIdNumber: string
  hourlyRate: number
  creditPoints: number
  result: PayrollCalculationResult
  shiftsCount: number
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '') // ניקוד
    .replace(/["'`״׳\-_/\\()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseNumberCell(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const raw = String(value ?? '')
    .replace(/[₪,\s]/g, '')
    .trim()
  if (!raw) return 0
  const n = Number(raw)
  return Number.isFinite(n) ? n : 0
}

function formatExcelDateCell(value: unknown): string | null {
  if (typeof value === 'number' && value > 20000 && value < 90000) {
    const parsed = XLSX.SSF.parse_date_code(value)
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`
    }
  }
  const str = String(value ?? '').trim()
  if (!str) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(str)
  if (dmy) {
    const day = Number(dmy[1])
    const month = Number(dmy[2])
    let year = Number(dmy[3])
    if (year < 100) year += 2000
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }
  return null
}

function formatExcelTimeCell(value: unknown): string | null {
  if (typeof value === 'number' && value >= 0 && value < 2) {
    const totalMinutes = Math.round((value % 1) * 24 * 60)
    const h = Math.floor(totalMinutes / 60) % 24
    const m = totalMinutes % 60
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }
  const str = String(value ?? '').trim()
  if (!str) return null
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(str)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const cand of candidates) {
    const idx = headers.findIndex((h) => h === cand)
    if (idx !== -1) return idx
  }
  for (const cand of candidates) {
    const idx = headers.findIndex((h) => h.includes(cand))
    if (idx !== -1) return idx
  }
  return -1
}

function isShabbatValue(value: unknown): boolean {
  const s = String(value ?? '').trim().toLowerCase()
  return (
    s === '1' ||
    s === 'כן' ||
    s === 'yes' ||
    s === 'true' ||
    s.includes('שבת') ||
    s.includes('חג')
  )
}

/**
 * פענוח קובץ Excel/CSV של דוח שעות
 */
export function parseTimesheetBuffer(
  buffer: ArrayBuffer | Uint8Array,
  workWeekDays: WorkWeekDays = 5,
  splitMode: SplitDayNightMode = 'split_22_06',
): TimesheetParseResult {
  const wb = XLSX.read(buffer, { type: 'array' })
  const firstSheetName = wb.SheetNames[0]
  if (!firstSheetName) {
    return { employees: [], warnings: ['הקובץ ריק ולא נמצאו גיליונות.'], detectedMode: 'shifts', rowCount: 0 }
  }

  const sheet = wb.Sheets[firstSheetName]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' })
  if (rows.length < 2) {
    return { employees: [], warnings: ['לא נמצאו שורות נתונים בקובץ.'], detectedMode: 'shifts', rowCount: 0 }
  }

  // מחפשים את שורת הכותרת הראשונה שמכילה לפחות 2 עמודות לא ריקות
  let headerRowIndex = 0
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const nonEmpty = rows[i].filter((cell) => String(cell ?? '').trim() !== '').length
    if (nonEmpty >= 2) {
      headerRowIndex = i
      break
    }
  }

  const headers = rows[headerRowIndex].map(normalizeHeader)
  const dataRows = rows
    .slice(headerRowIndex + 1)
    .filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''))

  const colName = findColumnIndex(headers, ['שם עובד', 'שם מלא', 'עובד', 'employee name', 'employee', 'name', 'שם'])
  const colId = findColumnIndex(headers, ['ת ז', 'תעודת זהות', 'מספר זהות', 'מזהה עובד', 'id', 'tz'])
  const colDate = findColumnIndex(headers, ['תאריך', 'date', 'יום'])
  const colIn = findColumnIndex(headers, ['כניסה', 'שעת כניסה', 'התחלה', 'clock in', 'start time', 'start', 'in'])
  const colOut = findColumnIndex(headers, ['יציאה', 'שעת יציאה', 'סיום', 'clock out', 'end time', 'end', 'out'])
  const colBreak = findColumnIndex(headers, ['הפסקה', 'דקות הפסקה', 'break', 'break minutes'])
  const colShabbatFlag = findColumnIndex(headers, ['שבת', 'חג', 'מנוחה שבועית', 'סוג יום', 'shabbat', 'holiday'])
  const colNote = findColumnIndex(headers, ['הערה', 'הערות', 'note', 'notes'])

  const colRate = findColumnIndex(headers, ['תעריף לשעה', 'תעריף שעתי', 'שכר לשעה', 'תעריף', 'hourly rate', 'rate'])
  const colCredit = findColumnIndex(headers, ['נקודות זיכוי', 'נק זיכוי', 'זיכוי', 'credit points'])
  const colTravel = findColumnIndex(headers, ['נסיעות', 'דמי נסיעות', 'travel'])
  const colBonus = findColumnIndex(headers, ['בונוס', 'תוספות', 'bonus'])

  const colDayReg = findColumnIndex(headers, ['שעות יום רגילות', 'שעות יום', 'שעות רגילות', 'רגילות 100', 'day regular', 'regular hours'])
  const colDay125 = findColumnIndex(headers, ['נוספות יום 125', 'יום 125', 'שעות נוספות 125', 'נוספות 125', '125%', '125'])
  const colDay150 = findColumnIndex(headers, ['נוספות יום 150', 'יום 150', 'שעות נוספות 150', 'נוספות 150', '150%', '150'])
  const colNightReg = findColumnIndex(headers, ['שעות לילה רגילות', 'שעות לילה', 'לילה רגילות', 'לילה 100', 'night regular', 'night hours'])
  const colNight125 = findColumnIndex(headers, ['נוספות לילה 125', 'לילה 125', 'night 125'])
  const colNight150 = findColumnIndex(headers, ['נוספות לילה 150', 'לילה 150', 'night 150'])
  const colShabbatHours = findColumnIndex(headers, ['שעות שבת', 'שבת חג', 'שבת 150', 'shabbat hours'])

  const isShiftMode = colIn !== -1 && colOut !== -1
  const warnings: string[] = []

  if (!isShiftMode && colDayReg === -1 && colNightReg === -1 && colShabbatHours === -1) {
    return {
      employees: [],
      warnings: [
        'לא זוהו עמודות של כניסה/יציאה או עמודות שעות (יום/לילה/נוספות). הורידו את קובץ התבנית לדוגמה כדי לראות את המבנה הנתמך.',
      ],
      detectedMode: 'shifts',
      rowCount: dataRows.length,
    }
  }

  const byEmployee = new Map<string, ParsedEmployeeTimesheet>()

  const getOrCreate = (name: string, idNumber: string, mode: 'shifts' | 'summary'): ParsedEmployeeTimesheet => {
    const key = `${name}__${idNumber}`
    let existing = byEmployee.get(key)
    if (!existing) {
      existing = {
        id: key,
        employeeName: name,
        employeeIdNumber: idNumber,
        shifts: [],
        hours: {
          dayRegularHours: 0,
          dayOvertime125Hours: 0,
          dayOvertime150Hours: 0,
          nightRegularHours: 0,
          nightOvertime125Hours: 0,
          nightOvertime150Hours: 0,
          shabbatHours: 0,
        },
        sourceMode: mode,
      }
      byEmployee.set(key, existing)
    }
    return existing
  }

  if (isShiftMode) {
    dataRows.forEach((row, idx) => {
      const empName =
        colName !== -1 && String(row[colName] ?? '').trim()
          ? String(row[colName]).trim()
          : 'עובד כללי'
      const empId = colId !== -1 ? String(row[colId] ?? '').trim() : ''
      const dateStr =
        (colDate !== -1 ? formatExcelDateCell(row[colDate]) : null) ||
        new Date().toISOString().slice(0, 10)
      const startTime = formatExcelTimeCell(row[colIn])
      const endTime = formatExcelTimeCell(row[colOut])

      if (!startTime || !endTime) {
        warnings.push(`שורה ${headerRowIndex + idx + 2}: שעת כניסה או יציאה חסרה/לא תקינה — דולגה.`)
        return
      }

      const breakMinutes = colBreak !== -1 ? parseNumberCell(row[colBreak]) : 0
      const isShabbatOrHoliday = colShabbatFlag !== -1 ? isShabbatValue(row[colShabbatFlag]) : false
      const note = colNote !== -1 ? String(row[colNote] ?? '').trim() : undefined

      const shiftInput: ShiftInput = {
        date: dateStr,
        startTime,
        endTime,
        breakMinutes,
        isShabbatOrHoliday,
        employeeName: empName,
        note,
      }

      const classified = classifyShiftHours(shiftInput, workWeekDays, splitMode)
      const emp = getOrCreate(empName, empId, 'shifts')
      emp.shifts.push(classified)

      if (colRate !== -1) {
        const rateVal = parseNumberCell(row[colRate])
        if (rateVal > 0) emp.hourlyRateOverride = rateVal
      }
      if (colCredit !== -1) {
        const cp = parseNumberCell(row[colCredit])
        if (cp > 0) emp.creditPointsOverride = cp
      }
      if (colTravel !== -1) {
        const tr = parseNumberCell(row[colTravel])
        if (tr > 0) emp.travelAllowanceOverride = tr
      }
      if (colBonus !== -1) {
        const bn = parseNumberCell(row[colBonus])
        if (bn > 0) emp.bonusAmountOverride = bn
      }
    })

    for (const emp of byEmployee.values()) {
      emp.hours = sumShiftBreakdowns(emp.shifts)
    }

    return {
      employees: Array.from(byEmployee.values()),
      warnings,
      detectedMode: 'shifts',
      rowCount: dataRows.length,
    }
  }

  // מצב סיכום שעות
  dataRows.forEach((row) => {
    const empName =
      colName !== -1 && String(row[colName] ?? '').trim()
        ? String(row[colName]).trim()
        : 'עובד כללי'
    const empId = colId !== -1 ? String(row[colId] ?? '').trim() : ''
    const emp = getOrCreate(empName, empId, 'summary')

    emp.hours = {
      dayRegularHours: roundSum(emp.hours.dayRegularHours, colDayReg !== -1 ? parseNumberCell(row[colDayReg]) : 0),
      dayOvertime125Hours: roundSum(emp.hours.dayOvertime125Hours, colDay125 !== -1 ? parseNumberCell(row[colDay125]) : 0),
      dayOvertime150Hours: roundSum(emp.hours.dayOvertime150Hours, colDay150 !== -1 ? parseNumberCell(row[colDay150]) : 0),
      nightRegularHours: roundSum(emp.hours.nightRegularHours, colNightReg !== -1 ? parseNumberCell(row[colNightReg]) : 0),
      nightOvertime125Hours: roundSum(emp.hours.nightOvertime125Hours, colNight125 !== -1 ? parseNumberCell(row[colNight125]) : 0),
      nightOvertime150Hours: roundSum(emp.hours.nightOvertime150Hours, colNight150 !== -1 ? parseNumberCell(row[colNight150]) : 0),
      shabbatHours: roundSum(emp.hours.shabbatHours, colShabbatHours !== -1 ? parseNumberCell(row[colShabbatHours]) : 0),
    }

    if (colRate !== -1) {
      const rateVal = parseNumberCell(row[colRate])
      if (rateVal > 0) emp.hourlyRateOverride = rateVal
    }
    if (colCredit !== -1) {
      const cp = parseNumberCell(row[colCredit])
      if (cp > 0) emp.creditPointsOverride = cp
    }
    if (colTravel !== -1) {
      const tr = parseNumberCell(row[colTravel])
      if (tr > 0) emp.travelAllowanceOverride = tr
    }
    if (colBonus !== -1) {
      const bn = parseNumberCell(row[colBonus])
      if (bn > 0) emp.bonusAmountOverride = bn
    }
  })

  return {
    employees: Array.from(byEmployee.values()),
    warnings,
    detectedMode: 'summary',
    rowCount: dataRows.length,
  }
}

function roundSum(a: number, b: number): number {
  return Math.round((a + b + Number.EPSILON) * 100) / 100
}

/**
 * יצירת קובץ תבנית Excel לדוגמה שהמשתמש יכול למלא ולהעלות
 */
export function generateTimesheetTemplateBuffer(): Uint8Array {
  const wb = XLSX.utils.book_new()
  const shiftRows = [
    ['שם עובד', 'תעודת זהות', 'תאריך', 'כניסה', 'יציאה', 'הפסקה', 'שבת', 'תעריף לשעה', 'נקודות זיכוי', 'נסיעות', 'הערה'],
    ['דנה כהן', '123456789', '2026-11-01', '08:00', '17:30', 30, 'לא', 55, 2.75, 250, 'משמרת יום + שעה נוספת'],
    ['דנה כהן', '123456789', '2026-11-02', '22:00', '07:00', 30, 'לא', 55, 2.75, 250, 'משמרת לילה (תקן 7 שעות + 1.5 ש׳ 125%)'],
    ['יוסי לוי', '987654321', '2026-11-01', '09:00', '20:30', 30, 'לא', 48, 2.25, 200, 'יום ארוך 125% + 150%'],
    ['יוסי לוי', '987654321', '2026-11-07', '10:00', '16:00', 0, 'כן', 48, 2.25, 200, 'משמרת שבת 150%'],
  ]
  const ws1 = XLSX.utils.aoa_to_sheet(shiftRows)
  ws1['!views'] = [{ rightToLeft: true }]
  XLSX.utils.book_append_sheet(wb, ws1, 'דיווח משמרות')

  const summaryRows = [
    ['שם עובד', 'תעודת זהות', 'תעריף לשעה', 'נקודות זיכוי', 'שעות יום רגילות', 'נוספות יום 125', 'נוספות יום 150', 'שעות לילה רגילות', 'נוספות לילה 125', 'נוספות לילה 150', 'שעות שבת', 'נסיעות', 'בונוס'],
    ['מיכל אברהם', '555666777', 60, 2.75, 140, 10, 4, 21, 3, 1, 0, 300, 500],
  ]
  const ws2 = XLSX.utils.aoa_to_sheet(summaryRows)
  ws2['!views'] = [{ rightToLeft: true }]
  XLSX.utils.book_append_sheet(wb, ws2, 'סיכום חודשי לדוגמה')

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  return new Uint8Array(out)
}

/**
 * בניית קובץ Excel מוכן לרואה חשבון עם 3 גיליונות
 */
export function generateAccountantExcelBuffer(
  rows: AccountantEmployeeRow[],
  settings: PayrollSettingsInput,
  shifts: ClassifiedShift[] = [],
  reportMonthLabel = '',
): Uint8Array {
  const wb = XLSX.utils.book_new()

  const header = [
    'שם עובד',
    'ת.ז / מזהה',
    'תעריף שעתי (₪)',
    'נק׳ זיכוי',
    'שעות יום 100%',
    'שעות לילה 100%',
    'תוספת לילה (₪)',
    'נוספות יום 125%',
    'נוספות יום 150%',
    'נוספות לילה 125%',
    'נוספות לילה 150%',
    'שעות שבת 150%',
    'סה"כ שעות',
    'נסיעות (₪)',
    'בונוס (₪)',
    'שכר בסיס פנסיוני (₪)',
    'שכר ברוטו (₪)',
    'מס הכנסה (₪)',
    'ביטוח לאומי עובד (₪)',
    'מס בריאות עובד (₪)',
    'פנסיה עובד (₪)',
    'קרן השתלמות עובד (₪)',
    'סה"כ ניכויים (₪)',
    'שכר נטו לתשלום (₪)',
    'פנסיה מעסיק (₪)',
    'פיצויים מעסיק (₪)',
    'ביטוח לאומי מעסיק (₪)',
    'קרן השתלמות מעסיק (₪)',
    'סה"כ עלות מעסיק (₪)',
  ]

  const body = rows.map((row) => {
    const r = row.result
    return [
      row.employeeName,
      row.employeeIdNumber || '-',
      row.hourlyRate,
      row.creditPoints,
      r.hours.dayRegularHours,
      r.hours.nightRegularHours,
      r.earnings.nightBonusPay,
      r.hours.dayOvertime125Hours,
      r.hours.dayOvertime150Hours,
      r.hours.nightOvertime125Hours,
      r.hours.nightOvertime150Hours,
      r.hours.shabbatHours,
      r.hours.totalHours,
      r.earnings.travelAllowance,
      r.earnings.bonusAmount,
      r.earnings.pensionableBase,
      r.totals.grossSalary,
      r.incomeTax.finalIncomeTax,
      r.nationalInsurance.employeeNI,
      r.nationalInsurance.employeeHealth,
      r.pensionAndFunds.employeePension,
      r.pensionAndFunds.employeeStudyFund,
      r.totals.totalEmployeeDeductions,
      r.totals.netSalary,
      r.pensionAndFunds.employerPension,
      r.pensionAndFunds.employerSeverance,
      r.nationalInsurance.employerNI,
      r.pensionAndFunds.employerStudyFund,
      r.totals.totalEmployerCost,
    ]
  })

  const sumCol = (colIdx: number) =>
    Math.round(
      (body.reduce((acc, row) => acc + (Number(row[colIdx]) || 0), 0) + Number.EPSILON) * 100,
    ) / 100

  const totalsRow = [
    `סה"כ (${rows.length} עובדים)`,
    '',
    '',
    '',
    sumCol(4),
    sumCol(5),
    sumCol(6),
    sumCol(7),
    sumCol(8),
    sumCol(9),
    sumCol(10),
    sumCol(11),
    sumCol(12),
    sumCol(13),
    sumCol(14),
    sumCol(15),
    sumCol(16),
    sumCol(17),
    sumCol(18),
    sumCol(19),
    sumCol(20),
    sumCol(21),
    sumCol(22),
    sumCol(23),
    sumCol(24),
    sumCol(25),
    sumCol(26),
    sumCol(27),
    sumCol(28),
  ]

  const titleRow = [`דוח שכר לרואה חשבון — ${reportMonthLabel || 'חישוב 2026'} — TWENTY2CRM`]
  const wsSummary = XLSX.utils.aoa_to_sheet([titleRow, [], header, ...body, totalsRow])
  wsSummary['!views'] = [{ rightToLeft: true }]
  XLSX.utils.book_append_sheet(wb, wsSummary, 'דוח שכר לרואה חשבון')

  if (shifts.length > 0) {
    const shiftHeader = [
      'שם עובד',
      'תאריך',
      'כניסה',
      'יציאה',
      'הפסקה (דק׳)',
      'שעות נטו',
      'משמרת לילה?',
      'תקן רגילות',
      'יום 100%',
      'יום 125%',
      'יום 150%',
      'לילה 100%',
      'לילה 125%',
      'לילה 150%',
      'שבת 150%',
      'הערה',
    ]
    const shiftBody = shifts.map((s) => [
      s.employeeName || 'עובד כללי',
      s.date,
      s.startTime,
      s.endTime,
      s.breakMinutes ?? 0,
      s.netHours,
      s.isNightShift ? 'כן (לילה)' : 'לא (יום)',
      s.regularThreshold,
      s.breakdown.dayRegularHours,
      s.breakdown.dayOvertime125Hours,
      s.breakdown.dayOvertime150Hours,
      s.breakdown.nightRegularHours,
      s.breakdown.nightOvertime125Hours,
      s.breakdown.nightOvertime150Hours,
      s.breakdown.shabbatHours,
      s.note || '',
    ])
    const wsShifts = XLSX.utils.aoa_to_sheet([shiftHeader, ...shiftBody])
    wsShifts['!views'] = [{ rightToLeft: true }]
    XLSX.utils.book_append_sheet(wb, wsShifts, 'פירוט משמרות יומי')
  }

  const rulesSheetRows = [
    ['פרמטר / חוק', 'ערך בחישוב'],
    ['שנת מס', PAYROLL_CONSTANTS_2026.year],
    ['שכר מינימום שעתי (182 ש׳)', `${PAYROLL_CONSTANTS_2026.minimumWage.hourly182} ₪`],
    ['שווי נקודת זיכוי 2026', `${PAYROLL_CONSTANTS_2026.creditPointMonthlyValue} ₪ / חודש`],
    ['תוספת לילה (%)', `${settings.nightBonusPercent}%`],
    ['תוספת לילה חלה על נוספות לילה', settings.applyNightBonusToOvertime ? 'כן' : 'לא'],
    ['פנסיה חובה — עובד / מעסיק / פיצויים', settings.includePension ? `${settings.pensionEmployeePercent}% / ${settings.pensionEmployerPercent}% / ${settings.severanceEmployerPercent}%` : 'ללא'],
    ['קרן השתלמות — עובד / מעסיק', settings.includeStudyFund ? `${settings.studyFundEmployeePercent}% / ${settings.studyFundEmployerPercent}%` : 'ללא'],
    ['תקרת מדרגה מופחתת ב"ל 2026', `${PAYROLL_CONSTANTS_2026.nationalInsurance.reducedCeiling} ₪ (עובד 4.27% / מעסיק 4.51%)`],
    ['תקרת הכנסה חייבת ב"ל 2026', `${PAYROLL_CONSTANTS_2026.nationalInsurance.maxCeiling} ₪ (עובד 12.17% / מעסיק 7.60%)`],
  ]
  const wsRules = XLSX.utils.aoa_to_sheet(rulesSheetRows)
  wsRules['!views'] = [{ rightToLeft: true }]
  XLSX.utils.book_append_sheet(wb, wsRules, 'חוקי חישוב 2026')

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  return new Uint8Array(out)
}

export function generateAccountantCsvString(rows: AccountantEmployeeRow[]): string {
  const headers = [
    'שם עובד',
    'מזהה',
    'תעריף שעתי',
    'נקודות זיכוי',
    'שעות יום 100%',
    'שעות לילה 100%',
    'תוספת לילה',
    'נוספות יום 125%',
    'נוספות יום 150%',
    'נוספות לילה 125%',
    'נוספות לילה 150%',
    'שעות שבת 150%',
    'סהכ שעות',
    'שכר ברוטו',
    'מס הכנסה',
    'ביטוח לאומי עובד',
    'מס בריאות עובד',
    'פנסיה עובד',
    'השתלמות עובד',
    'סהכ ניכויים',
    'נטו לתשלום',
    'פנסיה מעסיק',
    'פיצויים מעסיק',
    'ביטוח לאומי מעסיק',
    'השתלמות מעסיק',
    'עלות מעסיק כוללת',
  ]
  const escapeCsv = (v: string | number) => {
    const s = String(v ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [
    headers.map(escapeCsv).join(','),
    ...rows.map((row) => {
      const r = row.result
      return [
        row.employeeName,
        row.employeeIdNumber || '',
        row.hourlyRate,
        row.creditPoints,
        r.hours.dayRegularHours,
        r.hours.nightRegularHours,
        r.earnings.nightBonusPay,
        r.hours.dayOvertime125Hours,
        r.hours.dayOvertime150Hours,
        r.hours.nightOvertime125Hours,
        r.hours.nightOvertime150Hours,
        r.hours.shabbatHours,
        r.hours.totalHours,
        r.totals.grossSalary,
        r.incomeTax.finalIncomeTax,
        r.nationalInsurance.employeeNI,
        r.nationalInsurance.employeeHealth,
        r.pensionAndFunds.employeePension,
        r.pensionAndFunds.employeeStudyFund,
        r.totals.totalEmployeeDeductions,
        r.totals.netSalary,
        r.pensionAndFunds.employerPension,
        r.pensionAndFunds.employerSeverance,
        r.nationalInsurance.employerNI,
        r.pensionAndFunds.employerStudyFund,
        r.totals.totalEmployerCost,
      ]
        .map(escapeCsv)
        .join(',')
    }),
  ]
  return '\uFEFF' + lines.join('\r\n')
}

export function buildPayrollSummaryFromRows(
  employees: ParsedEmployeeTimesheet[],
  baseSettings: PayrollSettingsInput,
): AccountantEmployeeRow[] {
  return employees.map((emp) => {
    const hourlyRate = emp.hourlyRateOverride ?? baseSettings.hourlyRate
    const creditPoints = emp.creditPointsOverride ?? baseSettings.creditPoints
    const travelAllowance = emp.travelAllowanceOverride ?? baseSettings.travelAllowance
    const bonusAmount = emp.bonusAmountOverride ?? baseSettings.bonusAmount
    const result = calculateEmployeePayroll(emp.hours, {
      ...baseSettings,
      hourlyRate,
      creditPoints,
      travelAllowance,
      bonusAmount,
    })
    return {
      employeeName: emp.employeeName,
      employeeIdNumber: emp.employeeIdNumber,
      hourlyRate,
      creditPoints,
      result,
      shiftsCount: emp.shifts.length,
    }
  })
}
