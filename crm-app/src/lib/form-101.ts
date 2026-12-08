/**
 * מנוע טופס 101 (כרטיס עובד) וחישוב נקודות זיכוי לפי מדריכי רשות המסים בישראל לשנת 2026
 */

export const FORM_101_TAX_YEAR = 2026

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

  firstName: string
  lastName: string
  idNumber: string
  birthDate?: string
  gender: 'male' | 'female' | 'other'
  maritalStatus: 'single' | 'married' | 'divorced' | 'widowed' | 'separated'
  isIsraeliResident: boolean
  isKibbutzMember?: boolean
  address?: string
  city?: string
  postalCode?: string
  phone?: string
  email?: string
  healthFund?: string

  children: Form101Child[]

  incomeType?: 'monthly' | 'additional' | 'part_time' | 'daily_hourly' | 'pension' | 'scholarship'
  startDate?: string

  hasOtherIncome: boolean
  requestsCreditPointsHere: boolean
  hasTaxCoordination?: boolean

  spouseName?: string
  spouseIdNumber?: string
  spouseBirthDate?: string
  spouseHasIncome?: boolean

  section8: {
    exemptBlindOrDisabled100: boolean
    qualifyingLocality: boolean
    localityName?: string
    localityDiscountPercent?: number
    newImmigrant: boolean
    immigrantMonthsBracket?: 'none' | '1_18' | '19_30' | '31_42'
    immigrationDate?: string // YYYY-MM-DD
    spouseWithoutIncomeEligible: boolean
    singleParent: boolean
    soleParentNoOtherParent?: boolean
    payingAlimony: boolean
    teenager16to18?: boolean
    dischargedSoldier: 'none' | 'full' | 'partial'
    militaryDischargeDate?: string // YYYY-MM-DD (זכאות 36 חודש מהחודש שאחרי השחרור)
    academicDegree: 'none' | 'bachelor' | 'master' | 'teaching_or_tech'
    reserveCombatPoints: number
    disabledFamilyMemberSupport: boolean
  }

  signedByEmployee?: boolean
  signatureDate?: string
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

function parseYearFromDate(dateStr?: string): number | null {
  if (!dateStr) return null
  const iso = /^(\d{4})-\d{2}-\d{2}$/.exec(dateStr.trim())
  if (iso) return Number(iso[1])
  const dmy = /^\d{1,2}[./-]\d{1,2}[./-](\d{4})$/.exec(dateStr.trim())
  if (dmy) return Number(dmy[1])
  return null
}

/**
 * מחשב נקודות זיכוי לילד בודד בשנת המס 2026 לפי גיל הילד בסוף שנת המס
 */
export function calculateChildCreditPoints2026(
  child: Form101Child,
  taxYear = FORM_101_TAX_YEAR,
  soleParentNoOtherParent = false,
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

  let pts = 0
  let ruleDesc = ''

  if (ageInTaxYear === 0) {
    pts = child.deferBirthYearPoint ? 1.5 : 2.5
    ruleDesc = child.deferBirthYearPoint
      ? 'שנת לידה עם דחיית נקודה לשנה הבאה (טופס 116ד)'
      : 'שנת לידה'
  } else if (ageInTaxYear === 1 || ageInTaxYear === 2) {
    pts = 4.5
    ruleDesc = `גיל ${ageInTaxYear}`
  } else if (ageInTaxYear === 3) {
    pts = 3.5
    ruleDesc = 'גיל 3'
  } else if (ageInTaxYear === 4 || ageInTaxYear === 5) {
    pts = 2.5
    ruleDesc = `גיל ${ageInTaxYear}`
  } else if (ageInTaxYear >= 6 && ageInTaxYear <= 17) {
    const primary = child.inCustody || child.receivesChildAllowance
    pts = primary ? 2 : 1
    if (soleParentNoOtherParent && primary) pts += 1
    ruleDesc = primary
      ? `גיל ${ageInTaxYear} (בחזקת ההורה / קצבת ילדים)`
      : `גיל ${ageInTaxYear} (הורה שני)`
  } else if (ageInTaxYear === 18) {
    const primary = child.inCustody || child.receivesChildAllowance
    pts = primary ? 0.5 : 0
    ruleDesc = primary ? 'גיל 18 (חצי נקודה להורה מקבל קצבה)' : 'גיל 18'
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
 * הערכה מלאה של טופס 101: חישוב כל נקודות הזיכוי, אזהרות ושדות חסרים להשלמה מאוחרת
 */
export function evaluateForm101(data: Form101Data): Form101EvaluationResult {
  const taxYear = data.taxYear || FORM_101_TAX_YEAR
  const breakdown: CreditPointBreakdownItem[] = []
  const warnings: string[] = []
  const missingFields: string[] = []

  if (!data.firstName?.trim()) missingFields.push('שם פרטי')
  if (!data.lastName?.trim()) missingFields.push('שם משפחה')
  if (!data.idNumber?.trim()) missingFields.push('מספר תעודת זהות / דרכון')
  if (!data.birthDate?.trim()) missingFields.push('תאריך לידה')
  if (!data.phone?.trim()) missingFields.push('טלפון')
  if (!data.address?.trim()) missingFields.push('כתובת מגורים')
  if (!data.startDate?.trim()) missingFields.push('תאריך תחילת עבודה')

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

  if (data.hasOtherIncome && !data.requestsCreditPointsHere && !data.hasTaxCoordination) {
    warnings.push(
      'העובד דיווח על הכנסה נוספת ואינו מבקש נקודות זיכוי אצל מעסיק זה וללא תיאום מס — לפי החוק יש לנכות מס מרבי (47%) עד להצגת אישור תיאום מס.',
    )
    return {
      totalCreditPoints: 0,
      monthlyTaxCreditValueNis: 0,
      annualTaxCreditValueNis: 0,
      breakdown: [
        {
          code: 'NO_POINTS_SECOND_JOB',
          title: 'מעסיק משני ללא תיאום מס',
          legalRef: 'תקנות ניכוי ממשכורת',
          points: 0,
          monthlyValueNis: 0,
          explanation: 'נקודות הזיכוי מנוצלות אצל מעסיק אחר או נדרש אישור תיאום מס.',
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
      'סעיפים 34 ו-36',
      2.25,
      '2.00 נקודות תושבות + 0.25 נקודות נסיעה לעבודה',
    )
  } else {
    warnings.push('העובד מסומן כלא-תושב ישראל — נקודות תושבות (2.25) לא נכללו.')
  }

  if (data.gender === 'female') {
    addItem('WOMAN', 'תוספת לאישה', 'סעיף 36א/36', 0.5, 'תושבת ישראל זכאית ל-0.50 נקודת זיכוי נוספת')
  }

  const workerBirthYear = parseYearFromDate(data.birthDate)
  const workerAge = workerBirthYear !== null ? taxYear - workerBirthYear : null
  if (data.section8.teenager16to18 || (workerAge !== null && workerAge >= 16 && workerAge <= 18)) {
    addItem('TEEN', 'נער עובד (גיל 16–18)', 'סעיף 40ב', 1, 'נער/ה שמלאו לו/ה 16 וטרם מלאו 19')
  }

  if (data.section8.singleParent) {
    addItem(
      'SINGLE_PARENT',
      'הורה יחיד / עצמאי',
      'סעיף 36א',
      1,
      'נקודה נוספת להורה יחיד המגדל את ילדיו לבדו (ללא תלות במספר הילדים)',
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
      )
      totalChildPts += res.points
      childDetails.push(`${res.detail}: ${res.points}`)
    }
    if (totalChildPts > 0) {
      addItem(
        'CHILDREN',
        `נקודות זיכוי בגין ילדים (${data.children.length})`,
        'סעיפים 40 ו-45',
        totalChildPts,
        childDetails.join(' | '),
      )
    }
  }

  if (data.section8.payingAlimony) {
    addItem(
      'ALIMONY',
      'תשלום מזונות',
      'סעיפים 40א/40ב',
      1,
      'השתתפות בכלכלת ילדים שאינם בחזקתו או מזונות לבן זוג לשעבר לאחר נישואין מחדש',
    )
  }

  if (data.section8.spouseWithoutIncomeEligible) {
    addItem(
      'SPOUSE_NO_INCOME',
      'בן/בת זוג ללא הכנסה (זכאי)',
      'סעיף 37',
      1,
      'בן זוג בגיל פרישה / עיוור / נכה ללא הכנסות',
    )
  }

  if (data.section8.newImmigrant) {
    const map: Record<string, number> = {
      '1_18': 3,
      '19_30': 2,
      '31_42': 1,
      none: 0,
    }
    const pts = map[data.section8.immigrantMonthsBracket || '1_18'] ?? 0
    addItem(
      'IMMIGRANT',
      'עולה חדש / תושב חוזר מוטב',
      'סעיף 35',
      pts,
      `מדרגת חודשי זכאות בארץ (${data.section8.immigrantMonthsBracket || '1_18'})`,
    )
  }

  if (data.section8.dischargedSoldier === 'full') {
    addItem(
      'SOLDIER_FULL',
      'חייל משוחרר / שירות לאומי (שירות מלא)',
      'סעיף 39א',
      2,
      'שירות חובה/לאומי מלא (במשך 36 חודשים מהחודש שאחרי השחרור)',
    )
  } else if (data.section8.dischargedSoldier === 'partial') {
    addItem(
      'SOLDIER_PARTIAL',
      'חייל משוחרר / שירות לאומי (שירות חלקי)',
      'סעיף 39א',
      1,
      'שירות חובה/לאומי של 12–22 חודשים',
    )
  }

  if (data.section8.academicDegree === 'bachelor' || data.section8.academicDegree === 'teaching_or_tech') {
    addItem(
      'DEGREE_1',
      data.section8.academicDegree === 'bachelor' ? 'סיום תואר ראשון' : 'תעודת הוראה / הנדסאי',
      'סעיפים 40ג/40ד',
      1,
      'זיכוי בשנה שלאחר סיום הלימודים (יש לצרף אישור זכאות לתואר/תעודה)',
    )
  } else if (data.section8.academicDegree === 'master') {
    addItem('DEGREE_2', 'סיום תואר שני', 'סעיף 40ג', 0.5, '0.5 נקודה בשנה שלאחר סיום תואר שני')
  }

  if (data.section8.reserveCombatPoints > 0) {
    const pts = Math.min(4, Math.max(0, data.section8.reserveCombatPoints))
    addItem('RESERVE_COMBAT', 'שירות מילואים כלוחם', 'הוראת שעה מילואים', pts, 'זיכוי לפי ימי מילואים כלוחם')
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
    warnings.push('העובד סימן פטור ממס לנכה 100% / עיוור (סעיף 9(5)) — יש לוודא אישור פקיד שומה מצורף.')
  }
  if (data.section8.qualifyingLocality) {
    warnings.push(
      `העובד סימן תושבות ביישוב מזכה (${data.section8.localityName || 'לא צוין שם יישוב'}) — ההטבה היא אחוזית (סעיף 11) ולא בנקודות זיכוי; יש לצרף אישור תושבות.`,
    )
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
      soleParentNoOtherParent: false,
      payingAlimony: false,
      teenager16to18: false,
      dischargedSoldier: 'none',
      academicDegree: 'none',
      reserveCombatPoints: 0,
      disabledFamilyMemberSupport: false,
    },
    signedByEmployee: false,
  }
}

function normalizeSpacedDigits(raw: string): string {
  return raw.replace(/\s+/g, '')
}

function ddmmyyyyToIso(ddmmyyyy: string): string {
  const clean = normalizeSpacedDigits(ddmmyyyy)
  const m = /^(\d{2})[./-]?(\d{2})[./-]?(\d{4})$/.exec(clean)
  if (!m) return ''
  return `${m[3]}-${m[2]}-${m[1]}`
}

/**
 * חילוץ דטרמיניסטי של שדות מטקסט של טופס 101 (PDF רשות המסים)
 * משמש גם כבסיס מדויק לתעודת זהות, טלפון, אימייל ותאריכים, וגם כגיבוי אם Gemini לא זמין.
 */
export function extractForm101FromPdfText(text: string): Partial<Form101Data> {
  if (!text || text.trim().length < 30) return {}

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const result: Partial<Form101Data> = {}

  // שנת מס
  const yearMatch = text.match(/\b(202[4-9])\b/)
  if (yearMatch) result.taxYear = Number(yearMatch[1])

  // אימייל
  const emailMatch = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
  if (emailMatch) result.email = emailMatch[0]

  // טלפון ישראלי
  const phones = text.match(/\b05\d[\d-]{7,8}\b/g) || []
  if (phones.length > 0) {
    // בטופס 101 לרוב הטלפון של העובד מופיע אחרי המייל או עם קידומת נייד
    result.phone = phones[0].replace(/-/g, '')
  }

  // מספרי זהות בני 9 ספרות (עם או בלי רווחים בין הספרות, כפי ש-pdf-parse מפיק בטופס 101)
  const spacedIds: string[] = []
  for (const line of lines) {
    const compact = line.replace(/\s+/g, '')
    if (/^\d{9}$/.test(compact)) {
      spacedIds.push(compact)
    }
  }
  // תיק ניכויים מתחיל לרוב ב-9 (9 ספרות) — לא ת.ז עובד
  const personalIds = spacedIds.filter((id) => !id.startsWith('9'))
  if (personalIds.length > 0) {
    result.idNumber = personalIds[0]
  }
  const deductions = spacedIds.find((id) => id.startsWith('9'))
  if (deductions) result.employerDeductionsFile = deductions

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
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(compact)
      if (m) dateCandidates.push(`${m[3]}-${m[2]}-${m[1]}`)
    }
  }

  const birthCand = dateCandidates.find((d) => {
    const y = Number(d.slice(0, 4))
    return y >= 1945 && y <= 2010
  })
  if (birthCand) result.birthDate = birthCand

  const startCand = dateCandidates.find((d) => d.startsWith('2026-'))
  if (startCand) result.startDate = startCand

  return result
}
