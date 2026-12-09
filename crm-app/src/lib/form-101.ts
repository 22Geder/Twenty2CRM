/**
 * מנוע טופס 101 (כרטיס עובד ובקשה להקלה ולתיאום מס על ידי המעסיק)
 * לפי תקנות מס הכנסה (ניכוי ממשכורת ומשכר עבודה), התשנ"ג-1993 ופקודת מס הכנסה לשנת המס 2026 (מהדורת ר"י 11.2025)
 */

import type { ClassifiedShift, PayrollHoursInput, SplitDayNightMode, WorkWeekDays } from '@/lib/israeli-payroll'

export const FORM_101_TAX_YEAR = 2026

/**
 * מילון הסקציות הרשמי של טופס 101 (עמודים 1–2 + נספחים)
 */
export interface Form101SectionDefinition {
  id: string
  code: string
  page: 1 | 2 | 3
  title: string
  legalPurpose: string
}

export const FORM_101_PAGE_SECTIONS: readonly Form101SectionDefinition[] = [
  {
    id: 'section_a',
    code: 'א',
    page: 1,
    title: 'פרטי המעסיק',
    legalPurpose: 'שם המעסיק, כתובת, טלפון ומספר תיק ניכויים ברשות המסים (9 ספרות המתחילות ב-9)',
  },
  {
    id: 'section_b',
    code: 'ב',
    page: 1,
    title: 'פרטי העובד/ת',
    legalPurpose: 'ת.ז/דרכון, שם משפחה ופרטי, תאריך לידה ועלייה, כתובת ומיקוד, מין, מצב משפחתי, תושבות, קיבוץ וקופת חולים',
  },
  {
    id: 'section_c',
    code: 'ג',
    page: 1,
    title: 'פרטים על ילדיי שטרם מלאו להם 19 שנה',
    legalPurpose: 'שמות הילדים, מספרי זהות, תאריכי לידה, סימון חזקה (טור 1) וסימון קבלת קצבת ילדים מביטוח לאומי (טור 2)',
  },
  {
    id: 'section_d',
    code: 'ד',
    page: 1,
    title: 'פרטים על הכנסותיי ממעסיק זה',
    legalPurpose: 'סוג השכר (משכורת חודש / משרה נוספת / חלקית / שכר עבודה יומי / קצבה / מלגה) ותאריך תחילת עבודה בשנת המס',
  },
  {
    id: 'section_e',
    code: 'ה',
    page: 1,
    title: 'פרטים על הכנסות אחרות',
    legalPurpose: 'הצהרה על העדר/קיום הכנסות נוספות ובקשת נקודות זיכוי ומדרגות מס אצל מעסיק זה או אצל מעסיק אחר',
  },
  {
    id: 'section_f',
    code: 'ו',
    page: 1,
    title: 'פרטים על בן/בת הזוג',
    legalPurpose: 'ת.ז/דרכון, שם, תאריך לידה ועלייה של בן/בת הזוג והצהרה אם יש לבן/בת הזוג הכנסה מעבודה/קצבה/עסק',
  },
  {
    id: 'section_g',
    code: 'ז',
    page: 1,
    title: 'שינויים במהלך השנה',
    legalPurpose: 'דיווח על שינוי בפרטים אישיים או בבקשות להקלה במס תוך שבוע ימים ממועד השינוי',
  },
  {
    id: 'section_h',
    code: 'ח',
    page: 2,
    title: 'בקשה לפטור או זיכוי ממס (סעיפים 1–16)',
    legalPurpose: 'תושב ישראל (1), נכה 100%/עיוור (2), יישוב מזכה (3), עולה חדש (4), בן זוג ללא הכנסה (5), חד-הורי (6), ילדים בחזקה/לא בחזקה (7–10), ילד נטול יכולת (11), מזונות (12), גיל 16–18 (13), חייל משוחרר/שירות לאומי (14), תואר/תעודה (15), מילואים כלוחם (16)',
  },
  {
    id: 'section_i',
    code: 'ט',
    page: 2,
    title: 'בקשה לתיאום מס על ידי המעסיק',
    legalPurpose: 'הצהרה על העדר הכנסה מתחילת השנה עד תחילת העבודה (1), פירוט הכנסות נוספות (2), או אישור תיאום מס מפקיד שומה (3)',
  },
  {
    id: 'section_j',
    code: 'י',
    page: 2,
    title: 'הצהרה וחתימת המבקש/ת',
    legalPurpose: 'אישור נכונות הפרטים, תאריך החתימה וחתימת העובד/ת המחייבת לפי פקודת מס הכנסה',
  },
  {
    id: 'attachments',
    code: 'נספחים',
    page: 3,
    title: 'אסמכתאות ונספחים מצורפים',
    legalPurpose: 'צילום ת.ז וספח, תעודת עולה, תעודת שחרור מצה"ל/שירות לאומי, אישור מילואים כלוחם, אישור תושבות ביישוב מזכה, אישור פקיד שומה',
  },
] as const

export interface Form101SectionSummary {
  code: string
  title: string
  status: 'filled' | 'empty' | 'attention'
  items: string[]
}

export interface EmployeeSavedTimesheet {
  month: string // YYYY-MM
  fileName: string
  uploadedAt: string
  matchedEmployeeName?: string
  matchedEmployeeNumber?: string
  workWeekDays: WorkWeekDays
  splitMode: SplitDayNightMode
  hours: PayrollHoursInput
  shifts: ClassifiedShift[]
}

export interface Form101Child {
  id?: string
  name: string
  idNumber?: string
  birthDate: string // YYYY-MM-DD
  inCustody: boolean
  receivesChildAllowance: boolean
  deferBirthYearPoint?: boolean
  isDisabled?: boolean
}

export interface Form101Data {
  taxYear: number
  employerName?: string
  employerDeductionsFile?: string
  employerAddress?: string
  employerPhone?: string

  firstName: string
  lastName: string
  idNumber: string
  passportNumber?: string
  birthDate?: string
  gender: 'male' | 'female' | 'other'
  maritalStatus: 'single' | 'married' | 'divorced' | 'widowed' | 'separated'
  isIsraeliResident: boolean
  isKibbutzMember?: boolean
  kibbutzIncomeTransferred?: boolean
  street?: string
  houseNumber?: string
  address?: string
  city?: string
  postalCode?: string
  phone?: string
  secondaryPhone?: string
  email?: string
  healthFundMember?: boolean
  healthFund?: string

  children: Form101Child[]

  incomeType?: 'monthly' | 'additional' | 'part_time' | 'daily_hourly' | 'pension' | 'scholarship'
  startDate?: string

  hasOtherIncome: boolean
  otherIncomeTypes?: string[]
  requestsCreditPointsHere: boolean
  noOtherStudyFund?: boolean
  noOtherPension?: boolean
  hasTaxCoordination?: boolean

  spouseName?: string
  spouseFirstName?: string
  spouseLastName?: string
  spouseIdNumber?: string
  spousePassportNumber?: string
  spouseBirthDate?: string
  spouseImmigrationDate?: string
  spouseHasIncome?: boolean
  spouseIncomeType?: 'work_pension_business' | 'other' | ''

  section8: {
    exemptBlindOrDisabled100: boolean
    monthlyDisabilityAllowance?: boolean
    qualifyingLocality: boolean
    localityName?: string
    localitySinceDate?: string
    localityDiscountPercent?: number
    newImmigrant: boolean
    immigrantMonthsBracket?: 'none' | '1_18' | '19_30' | '31_42' | '1_12_new' | '43_54'
    immigrationDate?: string // YYYY-MM-DD
    spouseWithoutIncomeEligible: boolean
    singleParent: boolean
    claimsChildrenSec7?: boolean
    claimsChildrenSec8?: boolean
    soleParentNoOtherParent?: boolean
    childrenNotInCustodySupport?: boolean
    disabledChildrenCount?: number
    payingAlimony: boolean
    teenager16to18?: boolean
    dischargedSoldier: 'none' | 'full' | 'partial'
    militaryServiceStartDate?: string // YYYY-MM-DD
    militaryDischargeDate?: string // YYYY-MM-DD (זכאות 36 חודש מהחודש שאחרי השחרור)
    militaryServiceMonths?: number
    academicDegree: 'none' | 'bachelor' | 'master' | 'teaching_or_tech'
    reserveCombatDays?: number // סעיף ח(16) - ימי מילואים כלוחם בשנת המס הקודמת (סעיף 39ב)
    reserveCombatPoints: number
    disabledFamilyMemberSupport: boolean
  }

  section9?: {
    noIncomePriorToStart?: boolean
    additionalIncomesCoordination?: boolean
    taxAssessorApprovalAttached?: boolean
  }

  signedByEmployee?: boolean
  signatureDate?: string
  attachedDocuments?: string[]
  parsedSections?: Form101SectionSummary[]
  timesheets?: Record<string, EmployeeSavedTimesheet>
  notes?: string
}

export interface CreditPointBreakdownItem {
  code: string
  title: string
  legalRef: string
  points: number
  monthlyValueNis: number
  explanation: string
}

export interface Form101EvaluationResult {
  totalCreditPoints: number
  monthlyTaxCreditValueNis: number
  annualTaxCreditValueNis: number
  breakdown: CreditPointBreakdownItem[]
  warnings: string[]
  missingFields: string[]
  completenessStatus: 'COMPLETE' | 'NEEDS_COMPLETION'
}

const POINT_MONTHLY_NIS = 242

function roundPoints(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * אימות ספרת ביקורת של תעודת זהות ישראלית (אלגוריתם Luhn) והשלמת 0 מוביל ל-8 ספרות
 */
export function isValidIsraeliId(raw: string): boolean {
  const digits = String(raw || '').replace(/\D/g, '')
  if (digits.length < 5 || digits.length > 9) return false
  const padded = digits.padStart(9, '0')
  let sum = 0
  for (let i = 0; i < 9; i++) {
    let step = Number(padded[i]) * ((i % 2) + 1)
    if (step > 9) step -= 9
    sum += step
  }
  return sum % 10 === 0
}

export function normalizeIsraeliIdNumber(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length >= 7 && digits.length <= 9 && isValidIsraeliId(digits)) {
    return digits.padStart(9, '0')
  }
  return digits.slice(0, 12)
}

export function parseIsoDateParts(dateStr?: string): { year: number; month: number; day: number } | null {
  if (!dateStr) return null
  const s = dateStr.trim()
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  if (iso) {
    const year = Number(iso[1])
    const month = Number(iso[2])
    const day = Number(iso[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return { year, month, day }
  }
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s)
  if (dmy) {
    const day = Number(dmy[1])
    const month = Number(dmy[2])
    const year = Number(dmy[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return { year, month, day }
  }
  return null
}

function parseYearFromDate(dateStr?: string): number | null {
  return parseIsoDateParts(dateStr)?.year ?? null
}

function monthIndex(year: number, month1to12: number): number {
  return year * 12 + (month1to12 - 1)
}

/**
 * חישוב נקודות זיכוי בגין שירות מילואים כלוחם (סעיף 39ב לפקודת מס הכנסה — הוראת שעה 2026–2027)
 * 30–39 ימים: 0.50 | 40–49 ימים: 0.75 | 50+ ימים: 1.00 + 0.25 לכל 5 ימים נוספים, עד תקרה של 4.00 נקודות
 */
export function calculateReserveCombatPoints2026(days: number): number {
  const d = Math.floor(Number(days) || 0)
  if (d < 30) return 0
  if (d <= 39) return 0.5
  if (d <= 49) return 0.75
  const extraSteps = Math.floor((d - 50) / 5)
  return Math.min(4, roundPoints(1 + extraSteps * 0.25))
}

/**
 * חישוב חודשי שירות וזכאות חייל משוחרר / שירות לאומי בשנת המס (סעיף 39א)
 * הזכאות היא למשך 36 חודשים החל מהחודש שלאחר חודש סיום השירות.
 */
export function evaluateDischargedSoldier2026(params: {
  dischargedSoldier: 'none' | 'full' | 'partial'
  gender: 'male' | 'female' | 'other'
  serviceStartDate?: string
  dischargeDate?: string
  explicitServiceMonths?: number
  taxYear?: number
}): { points: number; eligibleMonthsInYear: number; effectiveTier: 'none' | 'full' | 'partial'; detail: string } {
  const taxYear = params.taxYear || FORM_101_TAX_YEAR
  const start = parseIsoDateParts(params.serviceStartDate)
  const end = parseIsoDateParts(params.dischargeDate)

  let serviceMonths = params.explicitServiceMonths || 0
  if (!serviceMonths && start && end) {
    serviceMonths = Math.max(0, monthIndex(end.year, end.month) - monthIndex(start.year, start.month))
  }

  let effectiveTier = params.dischargedSoldier
  if (effectiveTier === 'none' && end && serviceMonths >= 12) {
    const fullMin = params.gender === 'female' ? 22 : 23
    effectiveTier = serviceMonths >= fullMin ? 'full' : 'partial'
  } else if (effectiveTier !== 'none' && serviceMonths >= 12) {
    const fullMin = params.gender === 'female' ? 22 : 23
    effectiveTier = serviceMonths >= fullMin ? 'full' : 'partial'
  }

  if (effectiveTier === 'none') {
    return { points: 0, eligibleMonthsInYear: 0, effectiveTier: 'none', detail: '' }
  }

  const annualFullPoints = effectiveTier === 'full' ? 2 : 1
  if (!end) {
    return {
      points: annualFullPoints,
      eligibleMonthsInYear: 12,
      effectiveTier,
      detail:
        effectiveTier === 'full'
          ? 'שירות חובה/לאומי מלא (עד 36 חודשים מהחודש שלאחר השחרור)'
          : 'שירות חובה/לאומי חלקי של 12–22 חודשים',
    }
  }

  // חלון 36 חודשים מתחיל בחודש שלאחר חודש השחרור
  const firstEligibleIdx = monthIndex(end.year, end.month) + 1
  const lastEligibleIdx = firstEligibleIdx + 35 // סה"כ 36 חודשים

  const yearStartIdx = monthIndex(taxYear, 1)
  const yearEndIdx = monthIndex(taxYear, 12)

  const overlapStart = Math.max(firstEligibleIdx, yearStartIdx)
  const overlapEnd = Math.min(lastEligibleIdx, yearEndIdx)
  const eligibleMonthsInYear = overlapEnd >= overlapStart ? overlapEnd - overlapStart + 1 : 0

  if (eligibleMonthsInYear <= 0) {
    return {
      points: 0,
      eligibleMonthsInYear: 0,
      effectiveTier,
      detail: `תאריך שחרור ${params.dischargeDate}: תקופת 36 חודשי הזכאות הסתיימה לפני שנת ${taxYear} (או טרם החלה)`,
    }
  }

  const monthlyFraction = annualFullPoints / 12
  const points = roundPoints(eligibleMonthsInYear * monthlyFraction)
  const durationLabel = serviceMonths > 0 ? ` (${serviceMonths} חודשי שירות)` : ''
  return {
    points,
    eligibleMonthsInYear,
    effectiveTier,
    detail: `שחרור ${end.day.toString().padStart(2, '0')}/${end.month.toString().padStart(2, '0')}/${end.year}${durationLabel} — ${eligibleMonthsInYear} חודשי זכאות בשנת ${taxYear}`,
  }
}

/**
 * חישוב נקודות זיכוי לעולה חדש בשנת המס (סעיף 35 לפקודת מס הכנסה)
 * - עלה לפני 01.01.2022: 42 חודשי זכאות (1–18: 1/4 נק׳/חודש, 19–30: 1/6 נק׳/חודש, 31–42: 1/12 נק׳/חודש)
 * - עלה מ-01.01.2022 ואילך: 54 חודשי זכאות (1–12: 1/12, 13–30: 1/4, 31–42: 1/6, 43–54: 1/12)
 * - הקפאת מניין חודשים בתקופת שירות חובה בצה"ל (סעיף 35(ד)): חודשי שירות סדיר לאחר העלייה אינם נספרים במניין התקופה!
 */
export function evaluateNewImmigrant2026(params: {
  newImmigrant: boolean
  immigrationDate?: string
  immigrantMonthsBracket?: string
  serviceStartDate?: string
  dischargeDate?: string
  taxYear?: number
}): { points: number; detail: string; expiredWarning?: string } {
  if (!params.newImmigrant) return { points: 0, detail: '' }
  const taxYear = params.taxYear || FORM_101_TAX_YEAR
  const imm = parseIsoDateParts(params.immigrationDate)

  if (!imm) {
    const map: Record<string, number> = {
      '1_12_new': 1,
      '1_18': 3,
      '19_30': 2,
      '31_42': 1,
      '43_54': 1,
      none: 0,
    }
    const bracket = params.immigrantMonthsBracket || '1_18'
    const pts = map[bracket] ?? 0
    return {
      points: pts,
      detail: `מדרגת חודשי זכאות בארץ (${bracket})`,
    }
  }

  const is54Track = imm.year >= 2022
  const maxMonths = is54Track ? 54 : 42
  const immStartIdx = monthIndex(imm.year, imm.month)

  const srvStart = parseIsoDateParts(params.serviceStartDate)
  const srvEnd = parseIsoDateParts(params.dischargeDate)
  const srvStartIdx = srvStart ? monthIndex(srvStart.year, srvStart.month) : null
  const srvEndIdx = srvEnd ? monthIndex(srvEnd.year, srvEnd.month) : null
  const hasMilitaryFreeze =
    srvStartIdx !== null && srvEndIdx !== null && srvEndIdx >= srvStartIdx && srvEndIdx >= immStartIdx

  const isFrozenMonth = (mIdx: number): boolean => {
    if (!hasMilitaryFreeze || srvStartIdx === null || srvEndIdx === null) return false
    return mIdx >= srvStartIdx && mIdx <= srvEndIdx
  }

  const rateForEntitlementMonth = (k1Based: number): number => {
    if (k1Based < 1 || k1Based > maxMonths) return 0
    if (is54Track) {
      if (k1Based <= 12) return 1 / 12
      if (k1Based <= 30) return 1 / 4
      if (k1Based <= 42) return 1 / 6
      return 1 / 12
    }
    if (k1Based <= 18) return 1 / 4
    if (k1Based <= 30) return 1 / 6
    return 1 / 12
  }

  const yearStartIdx = monthIndex(taxYear, 1)
  const yearEndIdx = monthIndex(taxYear, 12)

  // נמנה את חודש הזכאות הפעיל מהעלייה ועד סוף שנת המס
  let activeEntitlementMonth = 0
  let totalPointsInYear = 0
  let eligibleMonthsCount = 0
  let frozeForIdf = false

  for (let m = immStartIdx; m <= yearEndIdx; m++) {
    if (isFrozenMonth(m)) {
      frozeForIdf = true
      continue
    }
    activeEntitlementMonth += 1
    if (m >= yearStartIdx && m <= yearEndIdx && activeEntitlementMonth <= maxMonths) {
      totalPointsInYear += rateForEntitlementMonth(activeEntitlementMonth)
      eligibleMonthsCount += 1
    }
  }

  if (totalPointsInYear <= 0) {
    return {
      points: 0,
      detail: '',
      expiredWarning: `תאריך עלייה ${imm.day.toString().padStart(2, '0')}/${imm.month.toString().padStart(2, '0')}/${imm.year}: תקופת הזכאות כעולה חדש (${maxMonths} חודשים) הסתיימה לפני שנת ${taxYear}.`,
    }
  }

  const freezeNote = frozeForIdf ? ' (כולל הקפאת מניין חודשים בתקופת שירות חובה בצה"ל לפי סעיף 35(ד))' : ''
  return {
    points: roundPoints(totalPointsInYear),
    detail: `עלייה ${imm.day.toString().padStart(2, '0')}/${imm.month.toString().padStart(2, '0')}/${imm.year} · מסלול ${maxMonths} חודשים · ${eligibleMonthsCount} חודשי זכאות ב-${taxYear}${freezeNote}`,
  }
}

/**
 * מחשב נקודות זיכוי לילד בודד בשנת המס 2026 לפי גיל הילד בסוף שנת המס ומעמד ההורה (סעיף 40)
 * - גיל 0 (שנת לידה): 2.5 לאם ו-2.5 לאב (או 1.5 עם דחייה בטופס 116ד)
 * - גיל 1–2: 4.5 לאם ו-4.5 לאב
 * - גיל 3: 3.5 לאם ו-3.5 לאב
 * - גיל 4–5: 2.5 לאם ו-2.5 לאב
 * - גיל 6–17: 2.0 להורה מקבל קצבת ילדים (ח(7) / אם) | 1.0 להורה השני (ח(8) / אב נשוי)
 * - גיל 18: 0.5 להורה מקבל קצבת ילדים (ח(7) / אם) | 0 להורה השני (ח(8))
 */
export function calculateChildCreditPoints2026(
  child: Form101Child,
  taxYear = FORM_101_TAX_YEAR,
  soleParentNoOtherParent = false,
  parentContext?: {
    gender?: 'male' | 'female' | 'other'
    maritalStatus?: 'single' | 'married' | 'divorced' | 'widowed' | 'separated'
    claimsChildrenSec7?: boolean
    claimsChildrenSec8?: boolean
  },
): { points: number; detail: string } {
  const birthYear = parseYearFromDate(child.birthDate)
  if (birthYear === null) {
    return { points: 0, detail: `${child.name || 'ילד'}: תאריך לידה חסר — יש להשלים לחישוב נקודות` }
  }

  const ageInTaxYear = taxYear - birthYear
  if (ageInTaxYear < 0 || ageInTaxYear >= 19) {
    return {
      points: 0,
      detail: `${child.name || 'ילד'} (גיל ${ageInTaxYear}): מעל גיל 18 בשנת ${taxYear} — אין זיכוי`,
    }
  }

  // זיהוי האם ההורה זכאי למדרגת סעיף ח(7) (מקבל קצבת ילדים / אם) או סעיף ח(8) (אב נשוי / הורה שני)
  let isPrimaryAllowanceParent: boolean
  if (parentContext?.claimsChildrenSec8 && !parentContext?.claimsChildrenSec7) {
    isPrimaryAllowanceParent = false
  } else if (parentContext?.claimsChildrenSec7 && !parentContext?.claimsChildrenSec8) {
    isPrimaryAllowanceParent = true
  } else if (parentContext?.gender === 'male' && parentContext?.maritalStatus === 'married') {
    isPrimaryAllowanceParent = Boolean(child.receivesChildAllowance)
  } else if (parentContext?.gender === 'female') {
    isPrimaryAllowanceParent = child.inCustody || child.receivesChildAllowance
  } else {
    isPrimaryAllowanceParent = child.receivesChildAllowance || child.inCustody
  }

  let pts = 0
  let ruleDesc = ''

  if (ageInTaxYear === 0) {
    pts = child.deferBirthYearPoint ? 1.5 : 2.5
    if (soleParentNoOtherParent) pts += 2.5
    ruleDesc = child.deferBirthYearPoint
      ? 'שנת לידה עם דחיית נקודה לשנה הבאה (טופס 116ד)'
      : 'שנת לידה'
  } else if (ageInTaxYear === 1 || ageInTaxYear === 2) {
    pts = 4.5
    if (soleParentNoOtherParent) pts += 4.5
    ruleDesc = `גיל ${ageInTaxYear}`
  } else if (ageInTaxYear === 3) {
    pts = 3.5
    if (soleParentNoOtherParent) pts += 3.5
    ruleDesc = 'גיל 3'
  } else if (ageInTaxYear === 4 || ageInTaxYear === 5) {
    pts = 2.5
    if (soleParentNoOtherParent) pts += 2.5
    ruleDesc = `גיל ${ageInTaxYear}`
  } else if (ageInTaxYear >= 6 && ageInTaxYear <= 17) {
    pts = isPrimaryAllowanceParent ? 2 : 1
    if (soleParentNoOtherParent && isPrimaryAllowanceParent) pts += 1
    ruleDesc = isPrimaryAllowanceParent
      ? `גיל ${ageInTaxYear} (סעיף ח׳7 — קצבת ילדים / אם)`
      : `גיל ${ageInTaxYear} (סעיף ח׳8 — הורה שני / אב)`
  } else if (ageInTaxYear === 18) {
    pts = isPrimaryAllowanceParent ? 0.5 : 0
    ruleDesc = isPrimaryAllowanceParent ? 'גיל 18 (חצי נקודה להורה מקבל קצבה)' : 'גיל 18 (ללא נקודה להורה שני)'
  }

  if (child.isDisabled) {
    pts += 2
    ruleDesc += ' + 2.0 נטול יכולת (סעיף 45)'
  }

  return {
    points: roundPoints(pts),
    detail: `${child.name || 'ילד'} (${ruleDesc})`,
  }
}

/**
 * הערכה מלאה של טופס 101: חישוב כל נקודות הזיכוי לפי חוקי מדינת ישראל 2026, אזהרות ושדות חסרים
 */
export function evaluateForm101(data: Form101Data): Form101EvaluationResult {
  const taxYear = data.taxYear || FORM_101_TAX_YEAR
  const breakdown: CreditPointBreakdownItem[] = []
  const warnings: string[] = []
  const missingFields: string[] = []

  if (!data.firstName?.trim()) missingFields.push('שם פרטי (סעיף ב׳)')
  if (!data.lastName?.trim()) missingFields.push('שם משפחה (סעיף ב׳)')
  if (!data.idNumber?.trim() && !data.passportNumber?.trim()) missingFields.push('מספר תעודת זהות / דרכון (סעיף ב׳)')
  if (!data.birthDate?.trim()) missingFields.push('תאריך לידה (סעיף ב׳)')
  if (!data.phone?.trim() && !data.secondaryPhone?.trim()) missingFields.push('טלפון (סעיף ב׳)')
  if (!data.address?.trim() && !data.city?.trim()) missingFields.push('כתובת מגורים (סעיף ב׳)')
  if (!data.startDate?.trim()) missingFields.push('תאריך תחילת עבודה (סעיף ד׳)')

  if (data.idNumber?.trim() && !isValidIsraeliId(data.idNumber)) {
    warnings.push(`מספר הזהות (${data.idNumber}) אינו עובר בדיקת ספרת ביקורת תקנית — מומלץ לוודא מול צילום ת.ז.`)
  }

  const addItem = (
    code: string,
    title: string,
    legalRef: string,
    points: number,
    explanation: string,
  ) => {
    if (points <= 0) return
    const p = roundPoints(points)
    breakdown.push({
      code,
      title,
      legalRef,
      points: p,
      monthlyValueNis: Math.round(p * POINT_MONTHLY_NIS * 100) / 100,
      explanation,
    })
  }

  const hasCoordination =
    Boolean(data.hasTaxCoordination) ||
    Boolean(data.section9?.additionalIncomesCoordination) ||
    Boolean(data.section9?.taxAssessorApprovalAttached)

  if (data.hasOtherIncome && !data.requestsCreditPointsHere && !hasCoordination) {
    warnings.push(
      'העובד דיווח על הכנסה נוספת (סעיף ה׳) ואינו מבקש נקודות זיכוי אצל מעסיק זה וללא תיאום מס (סעיף ט׳) — לפי תקנות מס הכנסה יש לנכות מס מרבי (47%) עד להצגת אישור תיאום מס.',
    )
    return {
      totalCreditPoints: 0,
      monthlyTaxCreditValueNis: 0,
      annualTaxCreditValueNis: 0,
      breakdown: [
        {
          code: 'NO_POINTS_SECOND_JOB',
          title: 'מעסיק משני ללא תיאום מס',
          legalRef: 'תקנות ניכוי ממשכורת (סעיף ה׳)',
          points: 0,
          monthlyValueNis: 0,
          explanation: 'נקודות הזיכוי מנוצלות אצל מעסיק אחר או נדרש אישור תיאום מס מפקיד שומה.',
        },
      ],
      warnings,
      missingFields,
      completenessStatus: missingFields.length === 0 ? 'COMPLETE' : 'NEEDS_COMPLETION',
    }
  }

  if (data.isIsraeliResident) {
    addItem(
      'RESIDENT_BASE',
      'תושב ישראל (בסיס)',
      'סעיפים 34 ו-36 (ח׳1)',
      2.25,
      '2.00 נקודות תושבות + 0.25 נקודות נסיעה לעבודה',
    )
  } else {
    warnings.push('העובד מסומן כלא-תושב ישראל — נקודות תושבות (2.25) לא נכללו.')
  }

  if (data.gender === 'female' && data.isIsraeliResident) {
    addItem('WOMAN', 'תוספת לאישה', 'סעיף 36א', 0.5, 'תושבת ישראל זכאית ל-0.50 נקודת זיכוי נוספת')
  }

  const workerBirthYear = parseYearFromDate(data.birthDate)
  const workerAge = workerBirthYear !== null ? taxYear - workerBirthYear : null
  if (data.section8.teenager16to18 || (workerAge !== null && workerAge >= 16 && workerAge <= 18)) {
    addItem('TEEN', 'נער/ה עובד/ת (גיל 16–18)', 'סעיף 40ב (ח׳13)', 1, 'עובד/ת שמלאו לו/ה 16 וטרם מלאו 19 בשנת המס')
  }

  if (data.section8.singleParent) {
    addItem(
      'SINGLE_PARENT',
      'הורה במשפחה חד-הורית החי בנפרד',
      'סעיף 40(ב)(1) (ח׳6)',
      1,
      'נקודה נוספת להורה החי בנפרד ומגדל את ילדיו בחזקתו',
    )
  }

  if (Array.isArray(data.children) && data.children.length > 0) {
    let totalChildPts = 0
    const childDetails: string[] = []
    for (const child of data.children) {
      const res = calculateChildCreditPoints2026(
        child,
        taxYear,
        Boolean(data.section8.soleParentNoOtherParent),
        {
          gender: data.gender,
          maritalStatus: data.maritalStatus,
          claimsChildrenSec7: data.section8.claimsChildrenSec7,
          claimsChildrenSec8: data.section8.claimsChildrenSec8,
        },
      )
      totalChildPts += res.points
      childDetails.push(`${res.detail}: ${res.points}`)
    }
    if (totalChildPts > 0) {
      addItem(
        'CHILDREN',
        `נקודות זיכוי בגין ילדים (${data.children.length})`,
        'סעיף 40 (חלק ג׳ + ח׳7/ח׳8)',
        totalChildPts,
        childDetails.join(' | '),
      )
    }
    if (
      data.section8.claimsChildrenSec7 === false &&
      data.section8.claimsChildrenSec8 === false &&
      totalChildPts > 0
    ) {
      warnings.push(
        'שים לב: פורטו ילדים בחלק ג׳ בעמוד 1, אך העובד לא סימן V בסעיף ח(7) או ח(8) בעמוד 2 — הנקודות חושבו לפי מעמד ההורה, מומלץ להחתים השלמה בטופס.',
      )
    }
  }

  // סעיף ח(11) אם הוזן מספר ילדים עם מוגבלות שלא סומנו כבר בילד ספציפי
  const alreadyCountedDisabledChildren = (data.children || []).filter((c) => c.isDisabled).length
  const extraDisabledChildren = Math.max(
    0,
    (data.section8.disabledChildrenCount || 0) - alreadyCountedDisabledChildren,
  )
  if (extraDisabledChildren > 0) {
    addItem(
      'DISABLED_CHILDREN',
      `ילד נטול יכולת (${extraDisabledChildren})`,
      'סעיף 45 (ח׳11)',
      extraDisabledChildren * 2,
      '2.00 נקודות זיכוי לכל ילד עם מוגבלות מתחת לגיל 19 המקבל גמלת ילד נכה (בכפוף לאישור ב"ל)',
    )
  }

  if (data.section8.childrenNotInCustodySupport) {
    addItem(
      'CHILD_SUPPORT_NON_CUSTODY',
      'השתתפות בכלכלת ילדים שאינם בחזקת העובד',
      'סעיף 40(ב)(2) (ח׳10)',
      1,
      'נקודת זיכוי להורה המשתתף בכלכלת ילדיו שאינם בחזקתו',
    )
  }

  if (data.section8.payingAlimony) {
    addItem(
      'ALIMONY',
      'תשלום מזונות לבן/בת זוג לשעבר',
      'סעיף 40א (ח׳12)',
      1,
      'נקודת זיכוי למי שנישא בשנית ומשלם מזונות לבן/בת זוג לשעבר עפ"י פסק דין',
    )
  }

  if (data.section8.spouseWithoutIncomeEligible) {
    addItem(
      'SPOUSE_NO_INCOME',
      'בן/בת זוג ללא הכנסה (זכאי)',
      'סעיף 37 (ח׳5)',
      1,
      'בן/בת זוג ללא הכנסות שהגיע לגיל פרישה או שהוא עיוור/נכה לפי סעיף 9(5)',
    )
  }

  if (data.section8.newImmigrant) {
    const immEval = evaluateNewImmigrant2026({
      newImmigrant: data.section8.newImmigrant,
      immigrationDate: data.section8.immigrationDate,
      immigrantMonthsBracket: data.section8.immigrantMonthsBracket,
      serviceStartDate: data.section8.militaryServiceStartDate,
      dischargeDate: data.section8.militaryDischargeDate,
      taxYear,
    })
    if (immEval.points > 0) {
      addItem('IMMIGRANT', 'עולה חדש / תושב חוזר מוטב', 'סעיף 35 (ח׳4)', immEval.points, immEval.detail)
    } else if (immEval.expiredWarning) {
      warnings.push(immEval.expiredWarning)
    }
  }

  const soldierEval = evaluateDischargedSoldier2026({
    dischargedSoldier: data.section8.dischargedSoldier,
    gender: data.gender,
    serviceStartDate: data.section8.militaryServiceStartDate,
    dischargeDate: data.section8.militaryDischargeDate,
    explicitServiceMonths: data.section8.militaryServiceMonths,
    taxYear,
  })
  if (soldierEval.points > 0) {
    addItem(
      soldierEval.effectiveTier === 'full' ? 'SOLDIER_FULL' : 'SOLDIER_PARTIAL',
      soldierEval.effectiveTier === 'full'
        ? 'חייל/ת משוחרר/ת / שירות לאומי (שירות מלא)'
        : 'חייל/ת משוחרר/ת / שירות לאומי (שירות חלקי)',
      'סעיף 39א (ח׳14)',
      soldierEval.points,
      soldierEval.detail,
    )
  } else if (data.section8.dischargedSoldier !== 'none' && soldierEval.detail) {
    warnings.push(soldierEval.detail)
  }

  if (data.section8.academicDegree === 'bachelor' || data.section8.academicDegree === 'teaching_or_tech') {
    addItem(
      'DEGREE_1',
      data.section8.academicDegree === 'bachelor' ? 'סיום תואר ראשון' : 'תעודת הוראה / הנדסאי',
      'סעיפים 40ג/40ד (ח׳15)',
      1,
      'נקודת זיכוי בגין סיום לימודים (בכפוף לטופס 119 ואישור זכאות לתואר/תעודה)',
    )
  } else if (data.section8.academicDegree === 'master') {
    addItem('DEGREE_2', 'סיום תואר שני', 'סעיף 40ג (ח׳15)', 0.5, '0.5 נקודה בגין סיום תואר שני (טופס 119)')
  }

  const computedReservePts =
    data.section8.reserveCombatDays && data.section8.reserveCombatDays > 0
      ? calculateReserveCombatPoints2026(data.section8.reserveCombatDays)
      : data.section8.reserveCombatPoints
  if (computedReservePts > 0) {
    const pts = Math.min(4, Math.max(0, computedReservePts))
    const daysDetail = data.section8.reserveCombatDays
      ? `${data.section8.reserveCombatDays} ימי מילואים כלוחם בשנה הקודמת`
      : 'זיכוי לפי ימי מילואים כלוחם'
    addItem('RESERVE_COMBAT', 'שירות מילואים כלוחם', 'סעיף 39ב (ח׳16)', pts, daysDetail)
  }

  if (data.section8.disabledFamilyMemberSupport) {
    addItem(
      'DISABLED_RELATIVE',
      'בן זוג / הורה נטול יכולת',
      'סעיף 45',
      2,
      '2.00 נקודות זיכוי בכפוף לאישור רפואי / מוסד',
    )
  }

  if (data.section8.exemptBlindOrDisabled100) {
    warnings.push('העובד סימן פטור ממס לנכה 100% / עיוור לצמיתות (סעיף 9(5) — ח׳2) — יש לוודא אישור פקיד שומה / ביטוח לאומי מצורף.')
  }
  if (data.section8.qualifyingLocality) {
    warnings.push(
      `העובד סימן תושבות ביישוב מזכה (${data.section8.localityName || 'לא צוין שם יישוב'}${data.section8.localitySinceDate ? `, מתאריך ${data.section8.localitySinceDate}` : ''}) — ההטבה היא הנחת מס אחוזית לפי סעיף 11 (ולא נקודות זיכוי); יש לוודא טופס אישור תושבות בתוקף.`,
    )
  }
  if (data.maritalStatus === 'married' && !data.spouseName?.trim() && !data.spouseIdNumber?.trim()) {
    warnings.push('העובד/ת מסומן/ת כנשוי/אה אך פרטי בן/בת הזוג בחלק ו׳ חסרים.')
  }
  if (data.signedByEmployee === false) {
    warnings.push('טרם זוהתה חתימת עובד בחלק י׳ — ודאו שהטופס חתום כחוק.')
  }

  const totalCreditPoints = roundPoints(breakdown.reduce((sum, item) => sum + item.points, 0))
  const monthlyTaxCreditValueNis = Math.round(totalCreditPoints * POINT_MONTHLY_NIS * 100) / 100
  const annualTaxCreditValueNis = Math.round(monthlyTaxCreditValueNis * 12 * 100) / 100

  return {
    totalCreditPoints,
    monthlyTaxCreditValueNis,
    annualTaxCreditValueNis,
    breakdown,
    warnings,
    missingFields,
    completenessStatus: missingFields.length === 0 ? 'COMPLETE' : 'NEEDS_COMPLETION',
  }
}

/**
 * בונה סיכום קריא של כל סקציה בטופס 101 (א׳ עד י׳ + נספחים) להצגה בכרטיס העובד
 */
export function buildForm101SectionsSummary(data: Form101Data): Form101SectionSummary[] {
  const INCOME_LABELS: Record<string, string> = {
    monthly: 'משכורת חודש',
    additional: 'משכורת בעד משרה נוספת',
    part_time: 'משכורת חלקית',
    daily_hourly: 'שכר עבודה (עובד יומי/שעתי)',
    pension: 'קצבה',
    scholarship: 'מלגה',
  }
  const MARITAL_LABELS: Record<string, string> = {
    single: 'רווק/ה',
    married: 'נשוי/אה',
    divorced: 'גרוש/ה',
    widowed: 'אלמן/ה',
    separated: 'פרוד/ה',
  }
  const GENDER_LABELS: Record<string, string> = {
    male: 'זכר',
    female: 'נקבה',
    other: 'אחר',
  }

  const secA: string[] = []
  if (data.employerName) secA.push(`מעסיק: ${data.employerName}`)
  if (data.employerDeductionsFile) secA.push(`תיק ניכויים: ${data.employerDeductionsFile}`)
  if (data.employerAddress) secA.push(`כתובת: ${data.employerAddress}`)
  if (data.employerPhone) secA.push(`טלפון: ${data.employerPhone}`)

  const secB: string[] = []
  const fullName = [data.firstName, data.lastName].filter(Boolean).join(' ').trim()
  if (fullName) secB.push(`שם: ${fullName}`)
  if (data.idNumber) secB.push(`ת.ז: ${data.idNumber}`)
  if (data.passportNumber) secB.push(`דרכון: ${data.passportNumber}`)
  if (data.birthDate) secB.push(`תאריך לידה: ${data.birthDate}`)
  secB.push(`מין: ${GENDER_LABELS[data.gender] || data.gender} · מצב משפחתי: ${MARITAL_LABELS[data.maritalStatus] || data.maritalStatus}`)
  secB.push(data.isIsraeliResident ? 'תושב/ת ישראל: כן' : 'תושב/ת ישראל: לא')
  if (data.address || data.city) secB.push(`כתובת: ${[data.address, data.city].filter(Boolean).join(', ')}${data.postalCode ? ` (${data.postalCode})` : ''}`)
  if (data.phone) secB.push(`טלפון: ${data.phone}`)
  if (data.email) secB.push(`אימייל: ${data.email}`)
  if (data.healthFund) secB.push(`קופת חולים: ${data.healthFund}`)

  const secC: string[] = (data.children || []).map(
    (c) =>
      `${c.name || 'ילד/ה'}${c.idNumber ? ` (ת.ז ${c.idNumber})` : ''} · לידה: ${c.birthDate || 'חסר'}${c.inCustody ? ' · בחזקתי' : ''}${c.receivesChildAllowance ? ' · קצבת ב"ל' : ''}`,
  )

  const secD: string[] = []
  if (data.incomeType) secD.push(`סוג הכנסה: ${INCOME_LABELS[data.incomeType] || data.incomeType}`)
  if (data.startDate) secD.push(`תאריך תחילת עבודה: ${data.startDate}`)

  const secE: string[] = [
    data.hasOtherIncome ? 'יש הכנסות אחרות ממקום נוסף' : 'אין הכנסות אחרות (מעסיק יחיד)',
    data.requestsCreditPointsHere ? 'מבקש/ת נקודות זיכוי ומדרגות מס כאן' : 'מקבל/ת נקודות זיכוי במקום אחר',
  ]

  const secF: string[] = []
  if (data.spouseName || data.spouseIdNumber) {
    if (data.spouseName) secF.push(`שם בן/בת זוג: ${data.spouseName}`)
    if (data.spouseIdNumber) secF.push(`ת.ז: ${data.spouseIdNumber}`)
    if (data.spouseBirthDate) secF.push(`תאריך לידה: ${data.spouseBirthDate}`)
    secF.push(data.spouseHasIncome ? 'יש לבן/בת הזוג הכנסה' : 'אין לבן/בת הזוג הכנסה')
  }

  const secH: string[] = []
  if (data.isIsraeliResident) secH.push('ח(1): תושב/ת ישראל')
  if (data.section8.exemptBlindOrDisabled100) secH.push('ח(2): נכה 100% / עיוור/ת לצמיתות')
  if (data.section8.qualifyingLocality) {
    secH.push(`ח(3): תושב/ת יישוב מזכה${data.section8.localityName ? ` (${data.section8.localityName})` : ''}`)
  }
  if (data.section8.newImmigrant) {
    secH.push(`ח(4): עולה חדש/ה${data.section8.immigrationDate ? ` מתאריך ${data.section8.immigrationDate}` : ''}`)
  }
  if (data.section8.spouseWithoutIncomeEligible) secH.push('ח(5): בן/בת זוג ללא הכנסה זכאי')
  if (data.section8.singleParent) secH.push('ח(6): הורה במשפחה חד-הורית החי בנפרד')
  if (data.section8.claimsChildrenSec7) secH.push('ח(7): זיכוי בגין ילדים שבחזקתי (מקבל קצבת ילדים)')
  if (data.section8.claimsChildrenSec8) secH.push('ח(8): זיכוי בגין ילדים (הורה שני / אב)')
  if (data.section8.soleParentNoOtherParent) secH.push('ח(9): הורה יחיד (אין הורה שני)')
  if (data.section8.childrenNotInCustodySupport) secH.push('ח(10): השתתפות בכלכלת ילדים שאינם בחזקתי')
  if ((data.section8.disabledChildrenCount || 0) > 0) secH.push(`ח(11): ${data.section8.disabledChildrenCount} ילדים עם מוגבלות`)
  if (data.section8.payingAlimony) secH.push('ח(12): תשלום מזונות לבן/בת זוג לשעבר')
  if (data.section8.teenager16to18) secH.push('ח(13): עובד/ת בגיל 16–18')
  if (data.section8.dischargedSoldier !== 'none') {
    secH.push(
      `ח(14): חייל/ת משוחרר/ת / שירות לאומי (${data.section8.militaryServiceStartDate || '?'} – ${data.section8.militaryDischargeDate || '?'})`,
    )
  }
  if (data.section8.academicDegree !== 'none') secH.push(`ח(15): תואר אקדמי / תעודת מקצוע (${data.section8.academicDegree})`)
  if ((data.section8.reserveCombatDays || 0) > 0 || data.section8.reserveCombatPoints > 0) {
    secH.push(
      `ח(16): לוחם/ת מילואים${data.section8.reserveCombatDays ? ` (${data.section8.reserveCombatDays} ימים)` : ''}`,
    )
  }

  const secI: string[] = []
  if (data.section9?.noIncomePriorToStart) secI.push('ט(1): לא הייתה הכנסה מתחילת השנה עד תחילת העבודה')
  if (data.section9?.additionalIncomesCoordination) secI.push('ט(2): בקשת תיאום מס בגין הכנסות נוספות')
  if (data.section9?.taxAssessorApprovalAttached || data.hasTaxCoordination) {
    secI.push('ט(3): אישור תיאום מס מפקיד השומה')
  }

  const secJ: string[] = [
    data.signedByEmployee ? 'חתום על ידי העובד/ת' : 'לא זוהתה חתימה',
    ...(data.signatureDate ? [`תאריך חתימה: ${data.signatureDate}`] : []),
  ]

  const summary: Form101SectionSummary[] = [
    { code: 'א׳', title: 'פרטי המעסיק', status: secA.length > 0 ? 'filled' : 'empty', items: secA },
    {
      code: 'ב׳',
      title: 'פרטי העובד/ת',
      status: fullName && data.idNumber ? 'filled' : 'attention',
      items: secB,
    },
    { code: 'ג׳', title: 'ילדים עד גיל 19', status: secC.length > 0 ? 'filled' : 'empty', items: secC },
    {
      code: 'ד׳',
      title: 'הכנסה ממעסיק זה ותחילת עבודה',
      status: data.startDate ? 'filled' : 'attention',
      items: secD,
    },
    { code: 'ה׳', title: 'הכנסות אחרות', status: 'filled', items: secE },
    {
      code: 'ו׳',
      title: 'בן/בת הזוג',
      status: secF.length > 0 ? 'filled' : data.maritalStatus === 'married' ? 'attention' : 'empty',
      items: secF,
    },
    { code: 'ח׳', title: 'פטורים ונקודות זיכוי (1–16)', status: secH.length > 0 ? 'filled' : 'empty', items: secH },
    { code: 'ט׳', title: 'תיאום מס', status: secI.length > 0 ? 'filled' : 'empty', items: secI },
    {
      code: 'י׳',
      title: 'הצהרה וחתימה',
      status: data.signedByEmployee ? 'filled' : 'attention',
      items: secJ,
    },
  ]

  if (data.attachedDocuments && data.attachedDocuments.length > 0) {
    summary.push({
      code: 'נספחים',
      title: 'מסמכים ואישורים מצורפים',
      status: 'filled',
      items: data.attachedDocuments,
    })
  }

  return summary
}

export function createEmptyForm101Data(): Form101Data {
  return {
    taxYear: FORM_101_TAX_YEAR,
    firstName: '',
    lastName: '',
    idNumber: '',
    birthDate: '',
    gender: 'male',
    maritalStatus: 'single',
    isIsraeliResident: true,
    address: '',
    city: '',
    phone: '',
    email: '',
    healthFund: '',
    children: [],
    incomeType: 'monthly',
    startDate: new Date().toISOString().slice(0, 10),
    hasOtherIncome: false,
    requestsCreditPointsHere: true,
    hasTaxCoordination: false,
    section8: {
      exemptBlindOrDisabled100: false,
      qualifyingLocality: false,
      newImmigrant: false,
      immigrantMonthsBracket: 'none',
      spouseWithoutIncomeEligible: false,
      singleParent: false,
      claimsChildrenSec7: undefined,
      claimsChildrenSec8: undefined,
      soleParentNoOtherParent: false,
      childrenNotInCustodySupport: false,
      disabledChildrenCount: 0,
      payingAlimony: false,
      teenager16to18: false,
      dischargedSoldier: 'none',
      academicDegree: 'none',
      reserveCombatDays: 0,
      reserveCombatPoints: 0,
      disabledFamilyMemberSupport: false,
    },
    section9: {
      noIncomePriorToStart: false,
      additionalIncomesCoordination: false,
      taxAssessorApprovalAttached: false,
    },
    signedByEmployee: true,
  }
}

function normalizeSpacedDigits(raw: string): string {
  return raw.replace(/\s+/g, '')
}

export function ddmmyyyyToIso(ddmmyyyy: string): string {
  const clean = normalizeSpacedDigits(ddmmyyyy)
  const m = /^(\d{1,2})[./-]?(\d{1,2})[./-]?(\d{4})$/.exec(clean)
  if (!m) return ''
  const dd = Number(m[1])
  const mm = Number(m[2])
  const yyyy = Number(m[3])
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 1920 || yyyy > 2100) return ''
  return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
}

/**
 * חילוץ שם ות.ז מתוך שם הקובץ (לדוגמה: "טופס 101 - מישל פורמן - 212950661.pdf") כגיבוי בטוח
 */
export function extractHintFromForm101FileName(fileName?: string): {
  firstName?: string
  lastName?: string
  idNumber?: string
} {
  if (!fileName) return {}
  const base = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/\(\d+\)/g, ' ')
    .replace(/טופס\s*101/gi, ' ')
    .replace(/form\s*101/gi, ' ')
    .trim()

  const out: { firstName?: string; lastName?: string; idNumber?: string } = {}
  const idMatch = base.match(/\b(\d{7,9})\b/)
  if (idMatch) {
    out.idNumber = normalizeIsraeliIdNumber(idMatch[1])
  }

  const hebParts = base
    .replace(/\d+/g, ' ')
    .replace(/[-_–—|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => /^[\u0590-\u05FF"'׳״]+$/.test(w))

  if (hebParts.length >= 2) {
    out.firstName = hebParts[0]
    out.lastName = hebParts.slice(1).join(' ')
  } else if (hebParts.length === 1) {
    out.firstName = hebParts[0]
  }
  return out
}

/**
 * חילוץ דטרמיניסטי של שדות מטקסט שטוח של טופס 101 (כשל-PDF אין קואורדינטות מלאות או בטקסט גולמי)
 */
export function extractForm101FromPdfText(text: string, fileName?: string): Partial<Form101Data> {
  const hint = extractHintFromForm101FileName(fileName)
  if (!text || text.trim().length < 20) return { ...hint }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const result: Partial<Form101Data> = { ...hint }

  // שנת מס
  const yearMatch = text.match(/\b(202[4-9])\b/)
  if (yearMatch) result.taxYear = Number(yearMatch[1])

  // אימייל
  const emailMatch = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
  if (emailMatch) result.email = emailMatch[0]

  // טלפונים ישראליים — מסננים את טלפון המעסיק אם יש יותר ממספר אחד
  const phones = (text.match(/\b05\d[\d-]{7,8}\b/g) || []).map((p) => p.replace(/-/g, ''))
  if (phones.length > 0) {
    result.phone = phones[0]
  }

  // מספרי זהות בני 8-9 ספרות (ללא תאריכי DDMMYYYY בני 8 ספרות)
  const idCandidates: string[] = []
  for (const line of lines) {
    const compact = line.replace(/\s+/g, '')
    if (/^\d{9}$/.test(compact)) {
      idCandidates.push(compact)
    } else if (/^\d{8}$/.test(compact) && !ddmmyyyyToIso(compact) && isValidIsraeliId(compact)) {
      idCandidates.push(compact)
    }
  }
  const deductions = idCandidates.find((id) => id.length === 9 && id.startsWith('9'))
  if (deductions) result.employerDeductionsFile = deductions

  const personalIds = idCandidates.filter((id) => !(id.length === 9 && id.startsWith('9')))
  if (personalIds.length > 0) {
    // בטופס 101 שטוח של רשות המסים ת.ז העובד מופיעה גם בראש עמוד 2 — לכן אם מספר חוזר פעמיים זהו בוודאות העובד!
    const counts = new Map<string, number>()
    for (const id of personalIds) {
      const norm = normalizeIsraeliIdNumber(id)
      counts.set(norm, (counts.get(norm) || 0) + 1)
    }
    const repeated = [...counts.entries()].find(([, cnt]) => cnt >= 2)?.[0]
    result.idNumber = repeated || normalizeIsraeliIdNumber(personalIds[personalIds.length - 1])
  }

  // קופת חולים
  const hmo = ['כללית', 'מכבי', 'מאוחדת', 'לאומית'].find((k) => text.includes(k))
  if (hmo) result.healthFund = hmo

  // תאריכים (עם או בלי רווחים)
  const dateCandidates: string[] = []
  for (const line of lines) {
    const compact = line.replace(/\s+/g, '')
    if (/^\d{8}$/.test(compact)) {
      const iso = ddmmyyyyToIso(compact)
      if (iso) dateCandidates.push(iso)
    } else {
      const m = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(compact)
      if (m) dateCandidates.push(`${m[3]}-${m[2]}-${m[1]}`)
    }
  }

  // תאריך לידת העובד מופיע בסוף רשימת השדות בעמוד 1 (אחרי תאריך בן הזוג אם קיים)
  const birthCands = dateCandidates.filter((d) => {
    const y = Number(d.slice(0, 4))
    return y >= 1945 && y <= 2010
  })
  if (birthCands.length > 0) {
    result.birthDate = birthCands[birthCands.length - 1]
  }

  const startCand = dateCandidates.find((d) => d.startsWith(`${result.taxYear || FORM_101_TAX_YEAR}-`))
  if (startCand) result.startDate = startCand

  return result
}

function normalizePersonTokens(name: string): string[] {
  return String(name || '')
    .replace(/["'`״׳\-_,./()]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2)
}

/**
 * התאמת עובד מתוך דוח שעות מרובה-עובדים (או בודד) לכרטיס עובד קיים:
 * תומך בהתאמה לפי ת.ז ובשם הפוך ("פורמן מישל" <-> "מישל פורמן")
 */
export function findBestMatchingTimesheetIndex<
  T extends { employeeName: string; employeeIdNumber?: string },
>(
  candidates: T[],
  card: { firstName?: string; lastName?: string; fullName?: string; idNumber?: string | null },
): number {
  if (candidates.length === 0) return -1
  if (candidates.length === 1) return 0

  const cardId = normalizeIsraeliIdNumber(String(card.idNumber || ''))
  if (cardId) {
    const byId = candidates.findIndex((c) => {
      const cid = normalizeIsraeliIdNumber(String(c.employeeIdNumber || ''))
      return cid && cid === cardId
    })
    if (byId !== -1) return byId
  }

  const cardTokens = normalizePersonTokens(
    card.fullName || [card.firstName, card.lastName].filter(Boolean).join(' '),
  )
  if (cardTokens.length === 0) return 0

  let bestIdx = 0
  let bestScore = -1

  candidates.forEach((cand, idx) => {
    const candTokens = normalizePersonTokens(cand.employeeName)
    if (candTokens.length === 0) return
    let overlap = 0
    for (const tok of cardTokens) {
      if (candTokens.includes(tok)) overlap += 2
      else if (candTokens.some((ct) => ct.includes(tok) || tok.includes(ct))) overlap += 1
    }
    if (overlap === cardTokens.length * 2 && candTokens.length === cardTokens.length) {
      overlap += 3 // התאמה מלאה בכל חלקי השם בכל סדר
    }
    if (overlap > bestScore) {
      bestScore = overlap
      bestIdx = idx
    }
  })

  return bestIdx
}
