import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { GoogleGenerativeAI } from '@google/generative-ai'
import fs from 'node:fs'
import path from 'node:path'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { prisma } from '@/lib/prisma'
import {
  buildForm101SectionsSummary,
  calculateReserveCombatPoints2026,
  createEmptyForm101Data,
  evaluateForm101,
  extractHintFromForm101FileName,
  FORM_101_PAGE_SECTIONS,
  FORM_101_TAX_YEAR,
  normalizeIsraeliIdNumber,
  type Form101Data,
} from '@/lib/form-101'
import { extractForm101FromPdfBuffer } from '@/lib/form-101-pdf-extractor'

export const runtime = 'nodejs'

const ADMIN_EMAIL = 'office@hr22group.com'
const MAX_FILE_BYTES = 15 * 1024 * 1024

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
])

function normalizeBoolean(v: unknown, fallback = false): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (s === 'true' || s === 'כן' || s === 'yes' || s === '1') return true
    if (s === 'false' || s === 'לא' || s === 'no' || s === '0') return false
  }
  return fallback
}

export function sanitizeExtractedForm101(raw: any): Form101Data {
  const base = createEmptyForm101Data()
  if (!raw || typeof raw !== 'object') return base

  const genderRaw = String(raw.gender || '').toLowerCase()
  const gender: Form101Data['gender'] =
    genderRaw === 'female' || genderRaw === 'נקבה'
      ? 'female'
      : genderRaw === 'other'
        ? 'other'
        : 'male'

  const maritalRaw = String(raw.maritalStatus || '').toLowerCase()
  const maritalStatus: Form101Data['maritalStatus'] =
    maritalRaw === 'married' || maritalRaw === 'נשוי' || maritalRaw === 'נשואה'
      ? 'married'
      : maritalRaw === 'divorced' || maritalRaw === 'גרוש' || maritalRaw === 'גרושה'
        ? 'divorced'
        : maritalRaw === 'widowed' || maritalRaw === 'אלמן' || maritalRaw === 'אלמנה'
          ? 'widowed'
          : maritalRaw === 'separated' || maritalRaw === 'פרוד' || maritalRaw === 'פרודה'
            ? 'separated'
            : 'single'

  const children = Array.isArray(raw.children)
    ? raw.children
        .filter((c: any) => c && typeof c === 'object' && (c.name || c.birthDate || c.idNumber))
        .map((c: any) => ({
          name: String(c.name || '').trim(),
          idNumber: c.idNumber ? normalizeIsraeliIdNumber(String(c.idNumber)) : '',
          birthDate: c.birthDate ? String(c.birthDate).trim() : '',
          inCustody: normalizeBoolean(c.inCustody, true),
          receivesChildAllowance: normalizeBoolean(c.receivesChildAllowance, false),
          deferBirthYearPoint: normalizeBoolean(c.deferBirthYearPoint, false),
          isDisabled: normalizeBoolean(c.isDisabled, false),
        }))
    : []

  const s8 = raw.section8 && typeof raw.section8 === 'object' ? raw.section8 : {}
  const s9 = raw.section9 && typeof raw.section9 === 'object' ? raw.section9 : {}

  const soldierRaw = String(s8.dischargedSoldier || 'none')
  const dischargedSoldier: Form101Data['section8']['dischargedSoldier'] =
    soldierRaw === 'full' || soldierRaw === 'partial' ? soldierRaw : 'none'

  const degreeRaw = String(s8.academicDegree || 'none')
  const academicDegree: Form101Data['section8']['academicDegree'] =
    degreeRaw === 'bachelor' || degreeRaw === 'master' || degreeRaw === 'teaching_or_tech'
      ? degreeRaw
      : 'none'

  const immRaw = String(s8.immigrantMonthsBracket || 'none')
  const immigrantMonthsBracket: Form101Data['section8']['immigrantMonthsBracket'] =
    immRaw === '1_18' ||
    immRaw === '19_30' ||
    immRaw === '31_42' ||
    immRaw === '1_12_new' ||
    immRaw === '43_54'
      ? immRaw
      : 'none'

  const reserveCombatDays = Math.max(0, Math.floor(Number(s8.reserveCombatDays) || 0))
  const reserveCombatPoints =
    reserveCombatDays > 0
      ? calculateReserveCombatPoints2026(reserveCombatDays)
      : Math.min(4, Math.max(0, Number(s8.reserveCombatPoints) || 0))

  const idCleaned = normalizeIsraeliIdNumber(String(raw.idNumber || ''))
  const street = raw.street ? String(raw.street).trim() : ''
  const houseNumber = raw.houseNumber ? String(raw.houseNumber).trim() : ''
  const city = raw.city ? String(raw.city).trim() : ''
  const fallbackAddress = [
    [street, houseNumber].filter(Boolean).join(' ').trim(),
    city,
  ]
    .filter(Boolean)
    .join(', ')

  const result: Form101Data = {
    taxYear: Number(raw.taxYear) || FORM_101_TAX_YEAR,
    employerName: raw.employerName ? String(raw.employerName).trim() : '',
    employerDeductionsFile: raw.employerDeductionsFile ? String(raw.employerDeductionsFile).trim() : '',
    employerAddress: raw.employerAddress ? String(raw.employerAddress).trim() : '',
    employerPhone: raw.employerPhone ? String(raw.employerPhone).trim() : '',
    firstName: String(raw.firstName || '').trim(),
    lastName: String(raw.lastName || '').trim(),
    idNumber: idCleaned,
    passportNumber: raw.passportNumber ? String(raw.passportNumber).trim() : '',
    birthDate: raw.birthDate ? String(raw.birthDate).trim() : '',
    gender,
    maritalStatus,
    isIsraeliResident: normalizeBoolean(raw.isIsraeliResident, true),
    isKibbutzMember: normalizeBoolean(raw.isKibbutzMember, false),
    kibbutzIncomeTransferred: normalizeBoolean(raw.kibbutzIncomeTransferred, false),
    street,
    houseNumber,
    address: raw.address ? String(raw.address).trim() : fallbackAddress,
    city,
    postalCode: raw.postalCode ? String(raw.postalCode).trim() : '',
    phone: raw.phone ? String(raw.phone).trim() : '',
    secondaryPhone: raw.secondaryPhone ? String(raw.secondaryPhone).trim() : '',
    email: raw.email ? String(raw.email).trim() : '',
    healthFundMember: normalizeBoolean(raw.healthFundMember, Boolean(raw.healthFund)),
    healthFund: raw.healthFund ? String(raw.healthFund).trim() : '',
    children,
    incomeType: raw.incomeType || 'monthly',
    startDate: raw.startDate ? String(raw.startDate).trim() : '',
    hasOtherIncome: normalizeBoolean(raw.hasOtherIncome, false),
    otherIncomeTypes: Array.isArray(raw.otherIncomeTypes)
      ? raw.otherIncomeTypes.map((x: any) => String(x)).filter(Boolean)
      : undefined,
    requestsCreditPointsHere: normalizeBoolean(raw.requestsCreditPointsHere, true),
    noOtherStudyFund: normalizeBoolean(raw.noOtherStudyFund, false),
    noOtherPension: normalizeBoolean(raw.noOtherPension, false),
    hasTaxCoordination: normalizeBoolean(raw.hasTaxCoordination, false),
    spouseName: raw.spouseName ? String(raw.spouseName).trim() : '',
    spouseFirstName: raw.spouseFirstName ? String(raw.spouseFirstName).trim() : '',
    spouseLastName: raw.spouseLastName ? String(raw.spouseLastName).trim() : '',
    spouseIdNumber: raw.spouseIdNumber ? normalizeIsraeliIdNumber(String(raw.spouseIdNumber)) : '',
    spousePassportNumber: raw.spousePassportNumber ? String(raw.spousePassportNumber).trim() : '',
    spouseBirthDate: raw.spouseBirthDate ? String(raw.spouseBirthDate).trim() : '',
    spouseImmigrationDate: raw.spouseImmigrationDate ? String(raw.spouseImmigrationDate).trim() : '',
    spouseHasIncome: normalizeBoolean(raw.spouseHasIncome, false),
    spouseIncomeType:
      raw.spouseIncomeType === 'work_pension_business' || raw.spouseIncomeType === 'other'
        ? raw.spouseIncomeType
        : '',
    section8: {
      exemptBlindOrDisabled100: normalizeBoolean(s8.exemptBlindOrDisabled100, false),
      monthlyDisabilityAllowance: normalizeBoolean(s8.monthlyDisabilityAllowance, false),
      qualifyingLocality: normalizeBoolean(s8.qualifyingLocality, false),
      localityName: s8.localityName ? String(s8.localityName).trim() : '',
      localitySinceDate: s8.localitySinceDate ? String(s8.localitySinceDate).trim() : '',
      localityDiscountPercent: Number(s8.localityDiscountPercent) || 0,
      newImmigrant: normalizeBoolean(s8.newImmigrant, false),
      immigrantMonthsBracket,
      immigrationDate: s8.immigrationDate ? String(s8.immigrationDate).trim() : '',
      spouseWithoutIncomeEligible: normalizeBoolean(s8.spouseWithoutIncomeEligible, false),
      singleParent: normalizeBoolean(s8.singleParent, false),
      claimsChildrenSec7:
        s8.claimsChildrenSec7 !== undefined ? normalizeBoolean(s8.claimsChildrenSec7, false) : undefined,
      claimsChildrenSec8:
        s8.claimsChildrenSec8 !== undefined ? normalizeBoolean(s8.claimsChildrenSec8, false) : undefined,
      soleParentNoOtherParent: normalizeBoolean(s8.soleParentNoOtherParent, false),
      childrenNotInCustodySupport: normalizeBoolean(s8.childrenNotInCustodySupport, false),
      disabledChildrenCount: Math.max(0, Math.floor(Number(s8.disabledChildrenCount) || 0)),
      payingAlimony: normalizeBoolean(s8.payingAlimony, false),
      teenager16to18: normalizeBoolean(s8.teenager16to18, false),
      dischargedSoldier,
      militaryServiceStartDate: s8.militaryServiceStartDate
        ? String(s8.militaryServiceStartDate).trim()
        : '',
      militaryDischargeDate: s8.militaryDischargeDate ? String(s8.militaryDischargeDate).trim() : '',
      militaryServiceMonths: Math.max(0, Math.floor(Number(s8.militaryServiceMonths) || 0)) || undefined,
      academicDegree,
      reserveCombatDays,
      reserveCombatPoints,
      disabledFamilyMemberSupport: normalizeBoolean(s8.disabledFamilyMemberSupport, false),
    },
    section9: {
      noIncomePriorToStart: normalizeBoolean(s9.noIncomePriorToStart, false),
      additionalIncomesCoordination: normalizeBoolean(s9.additionalIncomesCoordination, false),
      taxAssessorApprovalAttached: normalizeBoolean(s9.taxAssessorApprovalAttached, false),
    },
    signedByEmployee: normalizeBoolean(raw.signedByEmployee, false),
    signatureDate: raw.signatureDate ? String(raw.signatureDate).trim() : '',
    attachedDocuments: Array.isArray(raw.attachedDocuments)
      ? raw.attachedDocuments.map((d: any) => String(d).trim()).filter(Boolean)
      : undefined,
    timesheets: raw.timesheets && typeof raw.timesheets === 'object' ? raw.timesheets : undefined,
    notes: raw.notes ? String(raw.notes).trim() : '',
  }

  result.parsedSections = buildForm101SectionsSummary(result)
  return result
}

function resolveGeminiApiKey(): string {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY
  try {
    const p = path.join(process.cwd(), 'runtime-env.json')
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'))
      if (parsed?.GEMINI_API_KEY) return String(parsed.GEMINI_API_KEY)
    }
  } catch {
    // ignore
  }
  return ''
}

function buildSectionSchemaGuideForPrompt(): string {
  return FORM_101_PAGE_SECTIONS.map(
    (s) => `- חלק ${s.code} (עמוד ${s.page} — ${s.title}): ${s.legalPurpose}`,
  ).join('\n')
}

async function upsertEmployeeCardFrom101(
  form101Data: Form101Data,
  fileName: string,
  defaults?: { hourlyRate?: number; workSite?: string },
) {
  const hint = extractHintFromForm101FileName(fileName)
  const firstName = form101Data.firstName || hint.firstName || 'עובד'
  const lastName = form101Data.lastName || hint.lastName || ''
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || 'עובד חדש'
  const idNumber = normalizeIsraeliIdNumber(form101Data.idNumber || hint.idNumber || '') || null

  const normalizedForm: Form101Data = {
    ...form101Data,
    firstName,
    lastName,
    idNumber: idNumber || '',
  }

  // בדיקה אם קיים כבר כרטיס עובד לפי ת.ז (כדי לשמר תעריף שעתי, פרטי בנק ודוחות שעות קיימים!)
  const existing = idNumber
    ? await prisma.employeeCard.findUnique({ where: { idNumber } })
    : null

  const existingForm = (existing?.form101Data as unknown as Form101Data | null) || null
  if (existingForm?.timesheets && !normalizedForm.timesheets) {
    normalizedForm.timesheets = existingForm.timesheets
  }
  normalizedForm.parsedSections = buildForm101SectionsSummary(normalizedForm)

  const evaluation = evaluateForm101(normalizedForm)

  let linkedCandidateId: string | null = existing?.linkedCandidateId || null
  let linkedUserId: string | null = existing?.linkedUserId || null
  const emailVal = normalizedForm.email || null
  const phoneVal = normalizedForm.phone || null

  if (!linkedCandidateId && (emailVal || phoneVal)) {
    const candidate = await prisma.candidate.findFirst({
      where: {
        OR: [
          ...(emailVal ? [{ email: emailVal }] : []),
          ...(phoneVal ? [{ phone: phoneVal }] : []),
        ],
      },
      select: { id: true },
    })
    if (candidate) linkedCandidateId = candidate.id
  }

  if (!linkedUserId && emailVal) {
    const user = await prisma.user.findFirst({
      where: { email: emailVal },
      select: { id: true },
    })
    if (user) linkedUserId = user.id
  }

  const dataPayload = {
    firstName: normalizedForm.firstName,
    lastName: normalizedForm.lastName,
    fullName,
    idNumber,
    phone: phoneVal,
    email: emailVal,
    birthDate: normalizedForm.birthDate || null,
    gender: normalizedForm.gender || 'male',
    maritalStatus: normalizedForm.maritalStatus || 'single',
    address: normalizedForm.address || null,
    city: normalizedForm.city || null,
    healthFund: normalizedForm.healthFund || null,
    isIsraeliResident: Boolean(normalizedForm.isIsraeliResident),
    onboardingStatus: existing?.onboardingStatus || 'ONBOARDING',
    startDate: normalizedForm.startDate || existing?.startDate || null,
    jobTitle: existing?.jobTitle || null,
    department: existing?.department || null,
    workSite: existing?.workSite || defaults?.workSite || 'נמל אשדוד',
    hourlyRate: existing?.hourlyRate || (defaults?.hourlyRate && defaults.hourlyRate > 0 ? defaults.hourlyRate : 48),
    nightBonusMode: existing?.nightBonusMode || 'amount',
    nightBonusValue: existing?.nightBonusValue ?? 2,
    bankName: existing?.bankName || null,
    bankBranch: existing?.bankBranch || null,
    bankAccount: existing?.bankAccount || null,
    onboardingNotes: existing?.onboardingNotes || null,
    form101Year: normalizedForm.taxYear || FORM_101_TAX_YEAR,
    form101Status: evaluation.completenessStatus,
    form101FileName: fileName,
    form101Data: normalizedForm as any,
    creditPoints: evaluation.totalCreditPoints,
    creditPointsBreakdown: evaluation.breakdown as any,
    missingFields: evaluation.missingFields as any,
    linkedCandidateId,
    linkedUserId,
  }

  const employee = existing
    ? await prisma.employeeCard.update({
        where: { id: existing.id },
        data: dataPayload,
      })
    : await prisma.employeeCard.create({
        data: dataPayload,
      })

  return {
    employee,
    updatedExisting: Boolean(existing),
    form101Data: normalizedForm,
    evaluation,
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const isAdmin = session.user.email === ADMIN_EMAIL || session.user.role === 'ADMIN'
    if (!isAdmin) {
      return NextResponse.json({ error: 'אין הרשאה - מותר רק לאדמין' }, { status: 403 })
    }

    const formData = await request.formData()
    const file = formData.get('file')
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'לא נבחר קובץ טופס 101' }, { status: 400 })
    }

    const autoCreateCard = String(formData.get('autoCreateCard') ?? 'true') !== 'false'
    const defaultHourlyRate = Number(formData.get('hourlyRate')) || 48
    const defaultWorkSite = String(formData.get('workSite') || 'נמל אשדוד').trim()

    const lowerName = file.name.toLowerCase()
    const inferredMime =
      file.type && ALLOWED_MIME_TYPES.has(file.type)
        ? file.type
        : lowerName.endsWith('.pdf')
          ? 'application/pdf'
          : lowerName.endsWith('.png')
            ? 'image/png'
            : lowerName.endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg'

    if (!ALLOWED_MIME_TYPES.has(inferredMime)) {
      return NextResponse.json(
        { error: 'סוג קובץ לא נתמך. יש להעלות PDF או תמונה (JPG / PNG / WebP).' },
        { status: 400 },
      )
    }

    if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'גודל הקובץ חייב להיות עד 15MB' }, { status: 400 })
    }

    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)

    // שכבה 1: פענוח מרחבי מדויק לפי קואורדינטות הסעיפים (א׳–י׳), סימוני V וקטוריים ונספחים
    const spatial =
      inferredMime === 'application/pdf'
        ? await extractForm101FromPdfBuffer(buffer, file.name)
        : null

    let aiParsed: Partial<Form101Data> | null = null
    let aiFailureNote = ''

    // מפעילים Gemini רק אם הקובץ הוא תמונה/סריקה או שאינו טופס 101 דיגיטלי מלא עם זיהוי גבוה
    const needsAiVision =
      !spatial || !spatial.isOfficialDigital101 || spatial.confidence !== 'high'

    if (needsAiVision) {
      const apiKey = resolveGeminiApiKey()
      if (apiKey) {
        const genAI = new GoogleGenerativeAI(apiKey)
        const prompt = `אתה מומחה בכיר לחשבות שכר ומיסוי ישראלי. קרא בקפידה את טופס 101 של רשות המסים (כרטיס עובד ובקשה להקלה ולתיאום מס — מהדורת 11.2025 או קודמת) וכל מסמך נלווה המצורף בקובץ (ת.ז וספח, תעודת עולה, תעודת שחרור מצה"ל, אישור מילואים כלוחם, אישור תושבות ביישוב מזכה).

סכמת הדף של טופס 101 הרשמי לפי חוקי מדינת ישראל:
${buildSectionSchemaGuideForPrompt()}

כללי חילוץ מחייבים (ללא ניחושים — אם שדה ריק השאר ""):
1. הבדל בקפדנות בין חלק א׳ (פרטי המעסיק וטלפון המעסיק), חלק ב׳ (פרטי העובד/ת), וחלק ו׳ (פרטי בן/בת הזוג ותאריך לידתו/ה).
2. קרא את כל סימוני ה-V / X בתיבות ובמעגלים בעמוד 1 (מין, מצב משפחתי, תושב ישראל, קופת חולים, סוג הכנסה בחלק ד׳, הכנסות אחרות בחלק ה׳, הכנסת בן זוג בחלק ו׳) ובעמוד 2 בחלק ח׳ (סעיפים 1 עד 16):
   - ח(3) יישוב מזכה: שם היישוב ותאריך תחילת תושבות.
   - ח(4) עולה חדש: סמן newImmigrant=true ומלא immigrationDate אם סומן או צורפה תעודת עולה (גם אם עלה לפני 42/54 חודשים ושירת בצה"ל — שירות חובה מקפיא את מניין החודשים לפי סעיף 35(ד)!).
   - ח(7) מול ח(8): סמן claimsChildrenSec7=true אם סומן סעיף 7 (מקבל קצבת ילדים / אם), או claimsChildrenSec8=true אם סומן סעיף 8 (הורה שני / אב נשוי).
   - ח(14) חייל משוחרר / שירות לאומי: מלא militaryServiceStartDate, militaryDischargeDate ו-dischargedSoldier ("full" ל-22/23+ חודשים, "partial" ל-12–22 חודשים).
   - ח(16) שירות מילואים כלוחם (סעיף 39ב החדש לשנת 2026): חלץ את מספר ימי המילואים בשנה הקודמת לתוך section8.reserveCombatDays.
3. החזר JSON תקני בלבד (ללא markdown) במבנה הזה:
{
  "taxYear": 2026,
  "employerName": "",
  "employerDeductionsFile": "",
  "employerAddress": "",
  "employerPhone": "",
  "firstName": "",
  "lastName": "",
  "idNumber": "",
  "passportNumber": "",
  "birthDate": "YYYY-MM-DD או ריק",
  "gender": "male | female | other",
  "maritalStatus": "single | married | divorced | widowed | separated",
  "isIsraeliResident": true,
  "isKibbutzMember": false,
  "address": "",
  "city": "",
  "postalCode": "",
  "phone": "",
  "email": "",
  "healthFund": "",
  "children": [
    {
      "name": "",
      "idNumber": "",
      "birthDate": "YYYY-MM-DD",
      "inCustody": true,
      "receivesChildAllowance": false,
      "deferBirthYearPoint": false,
      "isDisabled": false
    }
  ],
  "incomeType": "monthly | additional | part_time | daily_hourly | pension | scholarship",
  "startDate": "YYYY-MM-DD או ריק",
  "hasOtherIncome": false,
  "requestsCreditPointsHere": true,
  "hasTaxCoordination": false,
  "spouseName": "",
  "spouseIdNumber": "",
  "spouseBirthDate": "",
  "spouseHasIncome": false,
  "section8": {
    "exemptBlindOrDisabled100": false,
    "qualifyingLocality": false,
    "localityName": "",
    "localitySinceDate": "",
    "newImmigrant": false,
    "immigrationDate": "YYYY-MM-DD או ריק",
    "spouseWithoutIncomeEligible": false,
    "singleParent": false,
    "claimsChildrenSec7": false,
    "claimsChildrenSec8": false,
    "soleParentNoOtherParent": false,
    "childrenNotInCustodySupport": false,
    "disabledChildrenCount": 0,
    "payingAlimony": false,
    "teenager16to18": false,
    "dischargedSoldier": "none | full | partial",
    "militaryServiceStartDate": "YYYY-MM-DD או ריק",
    "militaryDischargeDate": "YYYY-MM-DD או ריק",
    "academicDegree": "none | bachelor | master | teaching_or_tech",
    "reserveCombatDays": 0,
    "reserveCombatPoints": 0,
    "disabledFamilyMemberSupport": false
  },
  "section9": {
    "noIncomePriorToStart": false,
    "additionalIncomesCoordination": false,
    "taxAssessorApprovalAttached": false
  },
  "signedByEmployee": false,
  "signatureDate": "YYYY-MM-DD או ריק",
  "attachedDocuments": []
}
${spatial?.extractedText ? `\nטקסט שחולץ מהקובץ לעזר:\n${spatial.extractedText.slice(0, 12000)}` : ''}`

        const modelsToTry = Array.from(
          new Set([
            process.env.GEMINI_MODEL || 'gemini-2.5-flash',
            'gemini-flash-latest',
            'gemini-2.5-pro',
          ]),
        )

        for (const modelName of modelsToTry) {
          try {
            const model = genAI.getGenerativeModel({ model: modelName })
            const result = await Promise.race([
              model.generateContent([
                {
                  inlineData: {
                    mimeType: inferredMime,
                    data: buffer.toString('base64'),
                  },
                },
                prompt,
              ]),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('Gemini timeout')), 30000),
              ),
            ])
            const rawText = result.response.text()
            const jsonMatch = rawText.match(/\{[\s\S]*\}/)
            if (jsonMatch) {
              aiParsed = JSON.parse(jsonMatch[0])
              break
            }
          } catch (err: any) {
            aiFailureNote = err?.message || 'Gemini call failed'
            console.warn(`Form 101 Gemini (${modelName}) failed:`, aiFailureNote)
          }
        }
      } else {
        aiFailureNote = 'GEMINI_API_KEY לא מוגדר'
      }
    }

    const fileHint = extractHintFromForm101FileName(file.name)
    const hasAnyData =
      Boolean(spatial?.isOfficialDigital101) ||
      Boolean(spatial?.extractedText) ||
      Boolean(aiParsed) ||
      Boolean(fileHint.firstName || fileHint.idNumber)

    if (!hasAnyData) {
      return NextResponse.json(
        {
          error: `לא ניתן היה לפענח את טופס 101 (${aiFailureNote || 'קובץ סרוק ללא טקסט'}). ודאו שהקובץ קריא.`,
        },
        { status: 422 },
      )
    }

    // אם זהו טופס 101 דיגיטלי רשמי עם קואורדינטות, הקואורדינטות גוברות על ניחושי AI
    const spatialData = spatial?.data || {}
    const mergedRaw = spatial?.isOfficialDigital101
      ? {
          ...(aiParsed || {}),
          ...spatialData,
          section8: {
            ...(aiParsed?.section8 || {}),
            ...(spatialData.section8 || {}),
          },
          section9: {
            ...(aiParsed?.section9 || {}),
            ...(spatialData.section9 || {}),
          },
        }
      : {
          ...fileHint,
          ...spatialData,
          ...(aiParsed || {}),
          firstName: aiParsed?.firstName || spatialData.firstName || fileHint.firstName || '',
          lastName: aiParsed?.lastName || spatialData.lastName || fileHint.lastName || '',
          idNumber: aiParsed?.idNumber || spatialData.idNumber || fileHint.idNumber || '',
          email: aiParsed?.email || spatialData.email || '',
          phone: aiParsed?.phone || spatialData.phone || '',
          birthDate: aiParsed?.birthDate || spatialData.birthDate || '',
          startDate: aiParsed?.startDate || spatialData.startDate || '',
          healthFund: aiParsed?.healthFund || spatialData.healthFund || '',
          employerDeductionsFile:
            aiParsed?.employerDeductionsFile || spatialData.employerDeductionsFile || '',
        }

    const form101Data = sanitizeExtractedForm101(mergedRaw)
    const evaluation = evaluateForm101(form101Data)

    if (autoCreateCard) {
      const saved = await upsertEmployeeCardFrom101(form101Data, file.name, {
        hourlyRate: defaultHourlyRate,
        workSite: defaultWorkSite,
      })
      return NextResponse.json({
        fileName: file.name,
        form101Data: saved.form101Data,
        evaluation: saved.evaluation,
        sectionsSummary: saved.form101Data.parsedSections,
        employee: saved.employee,
        updatedExisting: saved.updatedExisting,
        extractionMode: spatial?.isOfficialDigital101 ? 'spatial_schema' : aiParsed ? 'ai_vision' : 'text_fallback',
      })
    }

    return NextResponse.json({
      fileName: file.name,
      form101Data,
      evaluation,
      sectionsSummary: form101Data.parsedSections,
      extractionMode: spatial?.isOfficialDigital101 ? 'spatial_schema' : aiParsed ? 'ai_vision' : 'text_fallback',
    })
  } catch (error: any) {
    console.error('Form 101 parse failed:', error)
    return NextResponse.json(
      { error: error?.message || 'שגיאה בקריאת טופס 101. ודאו שהקובץ קריא ונסו שוב.' },
      { status: 500 },
    )
  }
}
