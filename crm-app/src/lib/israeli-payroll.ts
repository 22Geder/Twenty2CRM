/**
 * מנוע חישוב שכר ישראלי לפי חוקי העבודה, מס הכנסה וביטוח לאומי לשנת 2026
 *
 * מקורות רשמיים (2026):
 * - שכר מינימום (החל מ-01.04.2026): 6,443.85 ש"ח לחודש | 35.40 ש"ח לשעה (לפי 182 שעות חודשיות)
 * - חוק שעות עבודה ומנוחה (תשי"א-1951):
 *   - משמרת יום: 8 שעות רגילות (6 ימים) / 8.6 שעות (5 ימים); 2 נוספות ראשונות ב-125%, מהשלישית ב-150%.
 *   - משמרת לילה (לפחות שעתיים בין 22:00 ל-06:00): תקן 7 שעות רגילות; 2 נוספות ראשונות ב-125%, מהשלישית ב-150%.
 *   - ערב שבת/חג (יום שישי): תקן 7 שעות רגילות.
 *   - שבת/חג (מנוחה שבועית): 150% מהשעה הראשונה.
 * - מדרגות מס הכנסה 2026 (הכנסה מיגיעה אישית, חודשי):
 *   10% עד 7,010 | 14% עד 10,060 | 20% עד 19,000 | 31% עד 25,100 | 35% עד 46,690 | 47% עד 60,130 | 50% מעל 60,130
 * - שווי נקודת זיכוי 2026: 242 ש"ח לחודש (2,904 ש"ח לשנה)
 * - זיכוי מס פנסיה (סעיף 45א, 2026): 35% מהפקדת העובד עד תקרת הפקדה של min(7% משכר מזכה, 679 ש"ח/חודש)
 * - ביטוח לאומי ומס בריאות 2026 (עובד שכיר 18–גיל פרישה):
 *   - מדרגה מופחתת (עד 7,703 ש"ח): עובד 1.04% ב"ל + 3.23% בריאות (4.27%), מעסיק 4.51%
 *   - מדרגה מלאה (7,703–51,910 ש"ח): עובד 7.00% ב"ל + 5.17% בריאות (12.17%), מעסיק 7.60%
 *   - מעל 51,910 ש"ח: פטור.
 */

export const PAYROLL_CONSTANTS_2026 = {
  year: 2026,
  standardMonthlyHours: 182,
  minimumWage: {
    monthly: 6443.85,
    hourly182: 35.4,
    hourly186: 34.64,
    daily5Days: 297.4,
    daily6Days: 257.75,
  },
  creditPointMonthlyValue: 242,
  incomeTaxBrackets: [
    { upTo: 7010, rate: 0.1 },
    { upTo: 10060, rate: 0.14 },
    { upTo: 19000, rate: 0.2 },
    { upTo: 25100, rate: 0.31 },
    { upTo: 46690, rate: 0.35 },
    { upTo: 60130, rate: 0.47 },
    { upTo: Infinity, rate: 0.5 }, // כולל 3% מס יסף מעל 721,560 ש"ח שנתי
  ] as const,
  pensionTaxCredit: {
    rate: 0.35,
    maxSalaryPercent: 0.07,
    maxMonthlyDeposit: 679, // 8,148 ש"ח לשנה
  },
  nationalInsurance: {
    reducedCeiling: 7703,
    maxCeiling: 51910,
    employee: {
      reducedNI: 0.0104,
      reducedHealth: 0.0323,
      fullNI: 0.07,
      fullHealth: 0.0517,
    },
    employer: {
      reducedNI: 0.0451,
      fullNI: 0.076,
    },
  },
  defaultRates: {
    pensionEmployee: 0.06,
    pensionEmployer: 0.065,
    severanceEmployer: 0.06,
    studyFundEmployee: 0.025,
    studyFundEmployer: 0.075,
  },
} as const

export type WorkWeekDays = 5 | 6
export type SplitDayNightMode = 'split_22_06' | 'whole_shift_law'

export interface PayrollHoursInput {
  /** שעות יום רגילות (100%) */
  dayRegularHours: number
  /** שעות נוספות יום 125% */
  dayOvertime125Hours: number
  /** שעות נוספות יום 150% */
  dayOvertime150Hours: number
  /** שעות לילה רגילות (100% + תוספת לילה) */
  nightRegularHours: number
  /** שעות נוספות לילה 125% */
  nightOvertime125Hours: number
  /** שעות נוספות לילה 150% */
  nightOvertime150Hours: number
  /** שעות שבת / חג (150%) */
  shabbatHours: number
}

export interface PayrollSettingsInput {
  /** תעריף שעתי בסיסי בש"ח */
  hourlyRate: number
  /** סוג תוספת לילה: אחוזים או סכום קבוע לשעה */
  nightBonusMode?: 'percent' | 'amount'
  /** אחוז תוספת לילה (0 = ללא תוספת, 20 = 20% תוספת) */
  nightBonusPercent: number
  /** סכום קבוע תוספת לשעת לילה בש"ח (כש-nightBonusMode === 'amount') */
  nightBonusFixedAmount?: number
  /** האם תוספת הלילה נכללת גם בתעריף הבסיס לשעות נוספות לילה (125%/150%) */
  applyNightBonusToOvertime: boolean
  /** נקודות זיכוי (ברירת מחדל 2.25 לגבר / 2.75 לאישה) */
  creditPoints: number
  /** נסיעות חודשיות בש"ח */
  travelAllowance: number
  /** סוג בונוס/תוספת: סכום קבוע בש"ח או אחוז משכר השעות */
  bonusMode?: 'amount' | 'percent'
  /** בונוס / תוספות חד-פעמיות בש"ח */
  bonusAmount: number
  /** אחוז תוספת/בונוס על שכר השעות (כש-bonusMode === 'percent') */
  bonusPercent?: number
  /** האם להפריש פנסיה חובה */
  includePension: boolean
  /** אחוז הפרשת עובד לפנסיה (למשל 6) */
  pensionEmployeePercent: number
  /** אחוז הפרשת מעסיק תגמולים (למשל 6.5) */
  pensionEmployerPercent: number
  /** אחוז הפרשת מעסיק פיצויים (6 או 8.33) */
  severanceEmployerPercent: number
  /** האם לכלול קרן השתלמות */
  includeStudyFund: boolean
  /** אחוז עובד לקרן השתלמות (למשל 2.5) */
  studyFundEmployeePercent: number
  /** אחוז מעסיק לקרן השתלמות (למשל 7.5) */
  studyFundEmployerPercent: number
  /** האם לחשב ביטוח לאומי ומס בריאות (עובד שכיר תושב ישראל 18-פרישה) */
  includeNationalInsurance: boolean
  /** האם לחשב מס הכנסה */
  includeIncomeTax: boolean
}

export interface TaxBracketBreakdown {
  from: number
  to: number | null
  rate: number
  taxableInBracket: number
  taxAmount: number
}

export interface InvoiceSummary {
  /** שעות כרונולוגיות בפועל (סך כל השעות הפיזיות) */
  actualWorkedHours: number
  /** שעות משוקללות לחשבונית (שווה-ערך לשעות 100% כולל 125%, 150% ותוספות) */
  weightedInvoiceHours: number
  /** תעריף שעתי אפקטיבי לחשבונית */
  invoiceHourlyRate: number
  /** סכום חשבונית לפני מע"מ */
  invoiceSubtotalBeforeVat: number
  /** מע"מ 18% */
  vatAmount: number
  /** סכום כולל מע"מ */
  invoiceTotalWithVat: number
}

export interface PayrollCalculationResult {
  hours: PayrollHoursInput & { totalHours: number }
  rates: {
    dayRegularRate: number
    day125Rate: number
    day150Rate: number
    nightRegularRate: number
    night125Rate: number
    night150Rate: number
    shabbatRate: number
  }
  invoice: InvoiceSummary
  earnings: {
    dayRegularPay: number
    dayOvertime125Pay: number
    dayOvertime150Pay: number
    nightRegularBasePay: number
    nightBonusPay: number
    nightRegularTotalPay: number
    nightOvertime125Pay: number
    nightOvertime150Pay: number
    shabbatPay: number
    travelAllowance: number
    bonusAmount: number
    pensionableBase: number
    grossSalary: number
  }
  incomeTax: {
    grossTaxBeforeCredits: number
    creditPointsValue: number
    pensionCreditValue: number
    finalIncomeTax: number
    marginalRate: number
    effectiveRate: number
    brackets: TaxBracketBreakdown[]
  }
  nationalInsurance: {
    employeeNI: number
    employeeHealth: number
    employeeTotal: number
    employerNI: number
  }
  pensionAndFunds: {
    employeePension: number
    employerPension: number
    employerSeverance: number
    employeeStudyFund: number
    employerStudyFund: number
  }
  totals: {
    grossSalary: number
    totalEmployeeDeductions: number
    netSalary: number
    totalEmployerContributions: number
    totalEmployerCost: number
  }
  warnings: string[]
}

export interface ShiftInput {
  date: string // YYYY-MM-DD
  startTime: string // HH:MM
  endTime: string // HH:MM
  breakMinutes?: number
  isShabbatOrHoliday?: boolean
  employeeName?: string
  note?: string
}

export interface ClassifiedShift extends ShiftInput {
  netHours: number
  isNightShift: boolean
  nightOverlapHours: number
  regularThreshold: number
  breakdown: PayrollHoursInput
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function clampNonNegative(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0
}

function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

/**
 * מחשב כמה דקות מתוך הטווח [startMin, endMin] חופפות לחלון הלילה (22:00 - 06:00).
 * תומך במשמרות שחוצות חצות (endMin יכול להיות גדול מ-1440).
 */
export function calculateNightOverlapMinutes(startMin: number, endMin: number): number {
  if (endMin <= startMin) return 0
  // חלונות לילה אפשריים לאורך 48 שעות: [0..360], [1320..1800], [2760..3240]
  const nightWindows: [number, number][] = [
    [0, 6 * 60],
    [22 * 60, 30 * 60],
    [46 * 60, 54 * 60],
  ]
  let overlap = 0
  for (const [wStart, wEnd] of nightWindows) {
    const s = Math.max(startMin, wStart)
    const e = Math.min(endMin, wEnd)
    if (e > s) overlap += e - s
  }
  return overlap
}

function isNightMinute(minuteOfDay: number): boolean {
  const m = ((minuteOfDay % 1440) + 1440) % 1440
  return m >= 22 * 60 || m < 6 * 60
}

/**
 * מפרק משמרת בודדת לפי חוק שעות עבודה ומנוחה בישראל או פיצול מדויק יום/לילה:
 * - במצב 'split_22_06': כל דקה בין 22:00 ל-06:00 נרשמת כשעת לילה, ושאר הדקות כשעת יום,
 *   תוך שמירה על מדרגות השעות במשמרת (עד תקן = 100%, שעתיים ראשונות = 125%, היתר = 150%).
 * - במצב 'whole_shift_law': משמרת שבה >= 120 דקות בין 22:00 ל-06:00 היא משמרת לילה (תקן 7 שעות).
 * - שבת / חג: 150% מהשעה הראשונה.
 * - יום שישי (ערב שבת): תקן 7 שעות רגילות.
 */
export function classifyShiftHours(
  shift: ShiftInput,
  workWeekDays: WorkWeekDays = 5,
  splitMode: SplitDayNightMode = 'split_22_06',
): ClassifiedShift {
  const startMinRaw = parseTimeToMinutes(shift.startTime)
  const endMinRaw = parseTimeToMinutes(shift.endTime)
  const breakMins = clampNonNegative(shift.breakMinutes ?? 0)

  const emptyBreakdown: PayrollHoursInput = {
    dayRegularHours: 0,
    dayOvertime125Hours: 0,
    dayOvertime150Hours: 0,
    nightRegularHours: 0,
    nightOvertime125Hours: 0,
    nightOvertime150Hours: 0,
    shabbatHours: 0,
  }

  if (startMinRaw === null || endMinRaw === null) {
    return {
      ...shift,
      netHours: 0,
      isNightShift: false,
      nightOverlapHours: 0,
      regularThreshold: workWeekDays === 5 ? 8.6 : 8,
      breakdown: emptyBreakdown,
    }
  }

  const endMin = endMinRaw <= startMinRaw ? endMinRaw + 24 * 60 : endMinRaw
  const grossMinutes = endMin - startMinRaw
  const netMinutes = Math.max(0, grossMinutes - breakMins)
  const netHours = round2(netMinutes / 60)

  const nightOverlapMinutes = calculateNightOverlapMinutes(startMinRaw, endMin)
  const nightOverlapHours = round2(nightOverlapMinutes / 60)
  // סעיף 2 לחוק: משמרת שלפחות שעתיים ממנה הן בין 22:00 ל-06:00
  const isNightShift = nightOverlapMinutes >= 120

  let dayOfWeek = -1
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(shift.date.trim())
  if (dateMatch) {
    const d = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]))
    if (!Number.isNaN(d.getTime())) dayOfWeek = d.getDay()
  }

  const isShabbat = Boolean(shift.isShabbatOrHoliday) || dayOfWeek === 6
  if (isShabbat) {
    return {
      ...shift,
      netHours,
      isNightShift,
      nightOverlapHours,
      regularThreshold: 0,
      breakdown: {
        ...emptyBreakdown,
        shabbatHours: netHours,
      },
    }
  }

  const isFriday = dayOfWeek === 5

  if (splitMode === 'split_22_06') {
    // במצב פיצול מדויק: אם רוב המשמרת בלילה או שיש >= 2 שעות לילה ומתחילים בלילה — תקן 7, אחרת תקן יום רגיל (8/8.6 או 7 בשישי)
    const startsInNight = isNightMinute(startMinRaw)
    const regularThreshold =
      isFriday || (startsInNight && isNightShift)
        ? 7
        : workWeekDays === 5
          ? 8.6
          : 8
    const regularMinLimit = Math.round(regularThreshold * 60)
    const ot125MinLimit = regularMinLimit + 120

    let dayRegM = 0
    let day125M = 0
    let day150M = 0
    let nightRegM = 0
    let night125M = 0
    let night150M = 0

    // מדלגים על דקות ההפסקה מתחילת המשמרת / מסופה באופן פרופורציונלי ע"י עצירה ב-netMinutes
    for (let offset = 0; offset < netMinutes; offset++) {
      const minuteOfDay = startMinRaw + offset
      const night = isNightMinute(minuteOfDay)
      if (offset < regularMinLimit) {
        if (night) nightRegM++
        else dayRegM++
      } else if (offset < ot125MinLimit) {
        if (night) night125M++
        else day125M++
      } else {
        if (night) night150M++
        else day150M++
      }
    }

    return {
      ...shift,
      netHours,
      isNightShift,
      nightOverlapHours,
      regularThreshold,
      breakdown: {
        dayRegularHours: round2(dayRegM / 60),
        dayOvertime125Hours: round2(day125M / 60),
        dayOvertime150Hours: round2(day150M / 60),
        nightRegularHours: round2(nightRegM / 60),
        nightOvertime125Hours: round2(night125M / 60),
        nightOvertime150Hours: round2(night150M / 60),
        shabbatHours: 0,
      },
    }
  }

  const regularThreshold = isNightShift || isFriday ? 7 : workWeekDays === 5 ? 8.6 : 8

  const regular = round2(Math.min(netHours, regularThreshold))
  const extra = Math.max(0, netHours - regularThreshold)
  const ot125 = round2(Math.min(extra, 2))
  const ot150 = round2(Math.max(0, extra - 2))

  if (isNightShift) {
    return {
      ...shift,
      netHours,
      isNightShift: true,
      nightOverlapHours,
      regularThreshold,
      breakdown: {
        ...emptyBreakdown,
        nightRegularHours: regular,
        nightOvertime125Hours: ot125,
        nightOvertime150Hours: ot150,
      },
    }
  }

  return {
    ...shift,
    netHours,
    isNightShift: false,
    nightOverlapHours,
    regularThreshold,
    breakdown: {
      ...emptyBreakdown,
      dayRegularHours: regular,
      dayOvertime125Hours: ot125,
      dayOvertime150Hours: ot150,
    },
  }
}

export function sumShiftBreakdowns(shifts: ClassifiedShift[]): PayrollHoursInput {
  return shifts.reduce<PayrollHoursInput>(
    (acc, s) => ({
      dayRegularHours: round2(acc.dayRegularHours + s.breakdown.dayRegularHours),
      dayOvertime125Hours: round2(acc.dayOvertime125Hours + s.breakdown.dayOvertime125Hours),
      dayOvertime150Hours: round2(acc.dayOvertime150Hours + s.breakdown.dayOvertime150Hours),
      nightRegularHours: round2(acc.nightRegularHours + s.breakdown.nightRegularHours),
      nightOvertime125Hours: round2(acc.nightOvertime125Hours + s.breakdown.nightOvertime125Hours),
      nightOvertime150Hours: round2(acc.nightOvertime150Hours + s.breakdown.nightOvertime150Hours),
      shabbatHours: round2(acc.shabbatHours + s.breakdown.shabbatHours),
    }),
    {
      dayRegularHours: 0,
      dayOvertime125Hours: 0,
      dayOvertime150Hours: 0,
      nightRegularHours: 0,
      nightOvertime125Hours: 0,
      nightOvertime150Hours: 0,
      shabbatHours: 0,
    },
  )
}

/**
 * חישוב מס הכנסה חודשי פרוגרסיבי לפי מדרגות 2026
 */
export function calculateIncomeTax2026(
  grossTaxableSalary: number,
  creditPoints: number,
  employeePensionDeposit: number,
): {
  grossTaxBeforeCredits: number
  creditPointsValue: number
  pensionCreditValue: number
  finalIncomeTax: number
  marginalRate: number
  brackets: TaxBracketBreakdown[]
} {
  const taxable = clampNonNegative(grossTaxableSalary)
  const brackets: TaxBracketBreakdown[] = []
  let prevLimit = 0
  let grossTax = 0
  let marginalRate = 0.1

  for (const b of PAYROLL_CONSTANTS_2026.incomeTaxBrackets) {
    if (taxable <= prevLimit) break
    const upper = b.upTo === Infinity ? taxable : Math.min(taxable, b.upTo)
    const slice = Math.max(0, upper - prevLimit)
    const taxAmount = round2(slice * b.rate)
    grossTax += taxAmount
    marginalRate = b.rate
    brackets.push({
      from: prevLimit,
      to: b.upTo === Infinity ? null : b.upTo,
      rate: b.rate,
      taxableInBracket: round2(slice),
      taxAmount,
    })
    prevLimit = b.upTo
  }

  const creditPointsValue = round2(
    clampNonNegative(creditPoints) * PAYROLL_CONSTANTS_2026.creditPointMonthlyValue,
  )

  const eligiblePensionDeposit = Math.min(
    clampNonNegative(employeePensionDeposit),
    taxable * PAYROLL_CONSTANTS_2026.pensionTaxCredit.maxSalaryPercent,
    PAYROLL_CONSTANTS_2026.pensionTaxCredit.maxMonthlyDeposit,
  )
  const pensionCreditValue = round2(
    eligiblePensionDeposit * PAYROLL_CONSTANTS_2026.pensionTaxCredit.rate,
  )

  const grossTaxRounded = round2(grossTax)
  const finalIncomeTax = round2(
    Math.max(0, grossTaxRounded - creditPointsValue - pensionCreditValue),
  )

  return {
    grossTaxBeforeCredits: grossTaxRounded,
    creditPointsValue,
    pensionCreditValue,
    finalIncomeTax,
    marginalRate,
    brackets,
  }
}

/**
 * חישוב ביטוח לאומי ומס בריאות 2026 (עובד + מעסיק)
 */
export function calculateNationalInsurance2026(grossSalary: number): {
  employeeNI: number
  employeeHealth: number
  employeeTotal: number
  employerNI: number
} {
  const capped = Math.min(
    clampNonNegative(grossSalary),
    PAYROLL_CONSTANTS_2026.nationalInsurance.maxCeiling,
  )
  const tier1 = Math.min(capped, PAYROLL_CONSTANTS_2026.nationalInsurance.reducedCeiling)
  const tier2 = Math.max(0, capped - PAYROLL_CONSTANTS_2026.nationalInsurance.reducedCeiling)

  const { employee, employer } = PAYROLL_CONSTANTS_2026.nationalInsurance
  const employeeNI = round2(tier1 * employee.reducedNI + tier2 * employee.fullNI)
  const employeeHealth = round2(tier1 * employee.reducedHealth + tier2 * employee.fullHealth)
  const employeeTotal = round2(employeeNI + employeeHealth)
  const employerNI = round2(tier1 * employer.reducedNI + tier2 * employer.fullNI)

  return {
    employeeNI,
    employeeHealth,
    employeeTotal,
    employerNI,
  }
}

/**
 * חישוב שכר מלא לפי נתוני שעות והגדרות
 */
export function calculateEmployeePayroll(
  hoursInput: PayrollHoursInput,
  settings: PayrollSettingsInput,
): PayrollCalculationResult {
  const dayRegularHours = clampNonNegative(hoursInput.dayRegularHours)
  const dayOvertime125Hours = clampNonNegative(hoursInput.dayOvertime125Hours)
  const dayOvertime150Hours = clampNonNegative(hoursInput.dayOvertime150Hours)
  const nightRegularHours = clampNonNegative(hoursInput.nightRegularHours)
  const nightOvertime125Hours = clampNonNegative(hoursInput.nightOvertime125Hours)
  const nightOvertime150Hours = clampNonNegative(hoursInput.nightOvertime150Hours)
  const shabbatHours = clampNonNegative(hoursInput.shabbatHours)

  const totalHours = round2(
    dayRegularHours +
      dayOvertime125Hours +
      dayOvertime150Hours +
      nightRegularHours +
      nightOvertime125Hours +
      nightOvertime150Hours +
      shabbatHours,
  )

  const hourlyRate = clampNonNegative(settings.hourlyRate)
  const nightBonusMode = settings.nightBonusMode ?? 'percent'
  const nightBonusPercentVal = clampNonNegative(settings.nightBonusPercent)
  const nightBonusFixedVal = clampNonNegative(settings.nightBonusFixedAmount ?? 0)
  const nightBonusPerHour =
    nightBonusMode === 'amount'
      ? nightBonusFixedVal
      : hourlyRate * (nightBonusPercentVal / 100)

  const nightEffectiveRate = hourlyRate + nightBonusPerHour
  const nightOvertimeBaseRate = settings.applyNightBonusToOvertime
    ? nightEffectiveRate
    : hourlyRate

  const dayRegularPay = round2(dayRegularHours * hourlyRate)
  const dayOvertime125Pay = round2(dayOvertime125Hours * hourlyRate * 1.25)
  const dayOvertime150Pay = round2(dayOvertime150Hours * hourlyRate * 1.5)

  const nightRegularBasePay = round2(nightRegularHours * hourlyRate)
  const nightBonusPay = round2(nightRegularHours * nightBonusPerHour)
  const nightRegularTotalPay = round2(nightRegularBasePay + nightBonusPay)
  const nightOvertime125Pay = round2(nightOvertime125Hours * nightOvertimeBaseRate * 1.25)
  const nightOvertime150Pay = round2(nightOvertime150Hours * nightOvertimeBaseRate * 1.5)
  const shabbatPay = round2(shabbatHours * hourlyRate * 1.5)

  const hoursWorkPay = round2(
    dayRegularPay +
      dayOvertime125Pay +
      dayOvertime150Pay +
      nightRegularTotalPay +
      nightOvertime125Pay +
      nightOvertime150Pay +
      shabbatPay,
  )

  const travelAllowance = round2(clampNonNegative(settings.travelAllowance))
  const bonusMode = settings.bonusMode ?? 'amount'
  const bonusAmount =
    bonusMode === 'percent'
      ? round2(hoursWorkPay * (clampNonNegative(settings.bonusPercent ?? 0) / 100))
      : round2(clampNonNegative(settings.bonusAmount))

  // בסיס פנסיוני תקני: שעות עבודה רגילות (יום + לילה בסיס + תוספת לילה)
  const pensionableBase = round2(dayRegularPay + nightRegularTotalPay)

  const grossSalary = round2(hoursWorkPay + travelAllowance + bonusAmount)

  const employeePension = settings.includePension
    ? round2(pensionableBase * (clampNonNegative(settings.pensionEmployeePercent) / 100))
    : 0
  const employerPension = settings.includePension
    ? round2(pensionableBase * (clampNonNegative(settings.pensionEmployerPercent) / 100))
    : 0
  const employerSeverance = settings.includePension
    ? round2(pensionableBase * (clampNonNegative(settings.severanceEmployerPercent) / 100))
    : 0

  const employeeStudyFund = settings.includeStudyFund
    ? round2(pensionableBase * (clampNonNegative(settings.studyFundEmployeePercent) / 100))
    : 0
  const employerStudyFund = settings.includeStudyFund
    ? round2(pensionableBase * (clampNonNegative(settings.studyFundEmployerPercent) / 100))
    : 0

  const incomeTax = settings.includeIncomeTax
    ? calculateIncomeTax2026(grossSalary, settings.creditPoints, employeePension)
    : {
        grossTaxBeforeCredits: 0,
        creditPointsValue: 0,
        pensionCreditValue: 0,
        finalIncomeTax: 0,
        marginalRate: 0,
        brackets: [],
      }

  const effectiveRate =
    grossSalary > 0 ? round2((incomeTax.finalIncomeTax / grossSalary) * 100) : 0

  const nationalInsurance = settings.includeNationalInsurance
    ? calculateNationalInsurance2026(grossSalary)
    : { employeeNI: 0, employeeHealth: 0, employeeTotal: 0, employerNI: 0 }

  const totalEmployeeDeductions = round2(
    incomeTax.finalIncomeTax +
      nationalInsurance.employeeTotal +
      employeePension +
      employeeStudyFund,
  )
  const netSalary = round2(Math.max(0, grossSalary - totalEmployeeDeductions))

  const totalEmployerContributions = round2(
    nationalInsurance.employerNI + employerPension + employerSeverance + employerStudyFund,
  )
  const totalEmployerCost = round2(grossSalary + totalEmployerContributions)

  const warnings: string[] = []
  if (hourlyRate > 0 && hourlyRate < PAYROLL_CONSTANTS_2026.minimumWage.hourly182) {
    warnings.push(
      `התעריף השעתי (${hourlyRate.toFixed(2)} ש"ח) נמוך משכר המינימום החוקי לשנת 2026 (${PAYROLL_CONSTANTS_2026.minimumWage.hourly182.toFixed(2)} ש"ח לשעה).`,
    )
  }

  // חישוב שעות לחשבונית (שעות משוקללות לפי מקדמי 100% / 125% / 150% ותוספות)
  const nightRegularRatio = hourlyRate > 0 ? nightEffectiveRate / hourlyRate : 1
  const nightOvertimeRatio = hourlyRate > 0 ? nightOvertimeBaseRate / hourlyRate : 1
  const weightedInvoiceHours = round2(
    dayRegularHours +
      dayOvertime125Hours * 1.25 +
      dayOvertime150Hours * 1.5 +
      nightRegularHours * nightRegularRatio +
      nightOvertime125Hours * 1.25 * nightOvertimeRatio +
      nightOvertime150Hours * 1.5 * nightOvertimeRatio +
      shabbatHours * 1.5,
  )
  const invoiceSubtotalBeforeVat = grossSalary
  const vatAmount = round2(invoiceSubtotalBeforeVat * 0.18)
  const invoiceTotalWithVat = round2(invoiceSubtotalBeforeVat + vatAmount)

  return {
    hours: {
      dayRegularHours,
      dayOvertime125Hours,
      dayOvertime150Hours,
      nightRegularHours,
      nightOvertime125Hours,
      nightOvertime150Hours,
      shabbatHours,
      totalHours,
    },
    rates: {
      dayRegularRate: round2(hourlyRate),
      day125Rate: round2(hourlyRate * 1.25),
      day150Rate: round2(hourlyRate * 1.5),
      nightRegularRate: round2(nightEffectiveRate),
      night125Rate: round2(nightOvertimeBaseRate * 1.25),
      night150Rate: round2(nightOvertimeBaseRate * 1.5),
      shabbatRate: round2(hourlyRate * 1.5),
    },
    invoice: {
      actualWorkedHours: totalHours,
      weightedInvoiceHours,
      invoiceHourlyRate: hourlyRate,
      invoiceSubtotalBeforeVat,
      vatAmount,
      invoiceTotalWithVat,
    },
    earnings: {
      dayRegularPay,
      dayOvertime125Pay,
      dayOvertime150Pay,
      nightRegularBasePay,
      nightBonusPay,
      nightRegularTotalPay,
      nightOvertime125Pay,
      nightOvertime150Pay,
      shabbatPay,
      travelAllowance,
      bonusAmount,
      pensionableBase,
      grossSalary,
    },
    incomeTax: {
      ...incomeTax,
      effectiveRate,
    },
    nationalInsurance,
    pensionAndFunds: {
      employeePension,
      employerPension,
      employerSeverance,
      employeeStudyFund,
      employerStudyFund,
    },
    totals: {
      grossSalary,
      totalEmployeeDeductions,
      netSalary,
      totalEmployerContributions,
      totalEmployerCost,
    },
    warnings,
  }
}

export const DEFAULT_PAYROLL_SETTINGS: PayrollSettingsInput = {
  hourlyRate: 45,
  nightBonusMode: 'percent',
  nightBonusPercent: 0,
  nightBonusFixedAmount: 0,
  applyNightBonusToOvertime: false,
  creditPoints: 2.25,
  travelAllowance: 0,
  bonusMode: 'amount',
  bonusAmount: 0,
  bonusPercent: 0,
  includePension: true,
  pensionEmployeePercent: 6,
  pensionEmployerPercent: 6.5,
  severanceEmployerPercent: 6,
  includeStudyFund: false,
  studyFundEmployeePercent: 2.5,
  studyFundEmployerPercent: 7.5,
  includeNationalInsurance: true,
  includeIncomeTax: true,
}

/**
 * חישוב הפוך (דו-כיווני): בהינתן סכום יעד (ברוטו, נטו או חשבונית כולל מע"מ) והשעות הנתונות,
 * מוצא את התעריף השעתי המתאים כדי שכל התלוש יתעדכן במקביל.
 */
export function solveHourlyRateForTarget(
  targetType: 'gross' | 'net' | 'invoiceWithVat',
  targetAmount: number,
  hours: PayrollHoursInput,
  settings: PayrollSettingsInput,
): number {
  const target = clampNonNegative(targetAmount)
  if (target <= 0) return 0

  const normalizedTarget = targetType === 'invoiceWithVat' ? target / 1.18 : target
  const testHours =
    hours.dayRegularHours +
    hours.dayOvertime125Hours +
    hours.dayOvertime150Hours +
    hours.nightRegularHours +
    hours.nightOvertime125Hours +
    hours.nightOvertime150Hours +
    hours.shabbatHours
  if (testHours <= 0) return 0

  const measure = (rate: number): number => {
    const res = calculateEmployeePayroll(hours, { ...settings, hourlyRate: rate })
    return targetType === 'net' ? res.totals.netSalary : res.totals.grossSalary
  }

  let low = 0
  let high = Math.max(100, normalizedTarget)
  while (measure(high) < normalizedTarget && high < 50000) {
    high *= 2
  }

  for (let i = 0; i < 45; i++) {
    const mid = (low + high) / 2
    if (measure(mid) < normalizedTarget) {
      low = mid
    } else {
      high = mid
    }
  }

  return round2((low + high) / 2)
}
