import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { GoogleGenerativeAI } from '@google/generative-ai'
import fs from 'node:fs'
import path from 'node:path'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import {
  createEmptyForm101Data,
  evaluateForm101,
  extractForm101FromPdfText,
  FORM_101_TAX_YEAR,
  type Form101Data,
} from '@/lib/form-101'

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

function sanitizeExtractedForm101(raw: any): Form101Data {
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
        .filter((c: any) => c && typeof c === 'object')
        .map((c: any) => ({
          name: String(c.name || '').trim(),
          idNumber: c.idNumber ? String(c.idNumber).trim() : '',
          birthDate: c.birthDate ? String(c.birthDate).trim() : '',
          inCustody: normalizeBoolean(c.inCustody, true),
          receivesChildAllowance: normalizeBoolean(c.receivesChildAllowance, true),
          deferBirthYearPoint: normalizeBoolean(c.deferBirthYearPoint, false),
          isDisabled: normalizeBoolean(c.isDisabled, false),
        }))
    : []

  const s8 = raw.section8 && typeof raw.section8 === 'object' ? raw.section8 : {}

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
    immRaw === '1_18' || immRaw === '19_30' || immRaw === '31_42' ? immRaw : 'none'

  return {
    taxYear: Number(raw.taxYear) || FORM_101_TAX_YEAR,
    employerName: raw.employerName ? String(raw.employerName).trim() : '',
    employerDeductionsFile: raw.employerDeductionsFile ? String(raw.employerDeductionsFile).trim() : '',
    employerAddress: raw.employerAddress ? String(raw.employerAddress).trim() : '',
    firstName: String(raw.firstName || '').trim(),
    lastName: String(raw.lastName || '').trim(),
    idNumber: String(raw.idNumber || '').replace(/\D/g, '').slice(0, 12) || String(raw.idNumber || '').trim(),
    birthDate: raw.birthDate ? String(raw.birthDate).trim() : '',
    gender,
    maritalStatus,
    isIsraeliResident: normalizeBoolean(raw.isIsraeliResident, true),
    isKibbutzMember: normalizeBoolean(raw.isKibbutzMember, false),
    address: raw.address ? String(raw.address).trim() : '',
    city: raw.city ? String(raw.city).trim() : '',
    postalCode: raw.postalCode ? String(raw.postalCode).trim() : '',
    phone: raw.phone ? String(raw.phone).trim() : '',
    email: raw.email ? String(raw.email).trim() : '',
    healthFund: raw.healthFund ? String(raw.healthFund).trim() : '',
    children,
    incomeType: raw.incomeType || 'monthly',
    startDate: raw.startDate ? String(raw.startDate).trim() : '',
    hasOtherIncome: normalizeBoolean(raw.hasOtherIncome, false),
    requestsCreditPointsHere: normalizeBoolean(raw.requestsCreditPointsHere, true),
    hasTaxCoordination: normalizeBoolean(raw.hasTaxCoordination, false),
    spouseName: raw.spouseName ? String(raw.spouseName).trim() : '',
    spouseIdNumber: raw.spouseIdNumber ? String(raw.spouseIdNumber).trim() : '',
    spouseBirthDate: raw.spouseBirthDate ? String(raw.spouseBirthDate).trim() : '',
    spouseHasIncome: normalizeBoolean(raw.spouseHasIncome, false),
    section8: {
      exemptBlindOrDisabled100: normalizeBoolean(s8.exemptBlindOrDisabled100, false),
      qualifyingLocality: normalizeBoolean(s8.qualifyingLocality, false),
      localityName: s8.localityName ? String(s8.localityName).trim() : '',
      localityDiscountPercent: Number(s8.localityDiscountPercent) || 0,
      newImmigrant: normalizeBoolean(s8.newImmigrant, false),
      immigrantMonthsBracket,
      immigrationDate: s8.immigrationDate ? String(s8.immigrationDate).trim() : '',
      spouseWithoutIncomeEligible: normalizeBoolean(s8.spouseWithoutIncomeEligible, false),
      singleParent: normalizeBoolean(s8.singleParent, false),
      soleParentNoOtherParent: normalizeBoolean(s8.soleParentNoOtherParent, false),
      payingAlimony: normalizeBoolean(s8.payingAlimony, false),
      teenager16to18: normalizeBoolean(s8.teenager16to18, false),
      dischargedSoldier,
      militaryDischargeDate: s8.militaryDischargeDate ? String(s8.militaryDischargeDate).trim() : '',
      academicDegree,
      reserveCombatPoints: Math.min(4, Math.max(0, Number(s8.reserveCombatPoints) || 0)),
      disabledFamilyMemberSupport: normalizeBoolean(s8.disabledFamilyMemberSupport, false),
    },
    signedByEmployee: normalizeBoolean(raw.signedByEmployee, false),
    signatureDate: raw.signatureDate ? String(raw.signatureDate).trim() : '',
    notes: raw.notes ? String(raw.notes).trim() : '',
  }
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

async function extractPdfTextSafe(buffer: Buffer): Promise<string> {
  try {
    // שימוש ב-pdf-parse/lib/pdf-parse מונע קריאה לקובץ הבדיקה של הספרייה בפרודקשן
    let pdfParse: any
    try {
      pdfParse = require('pdf-parse/lib/pdf-parse')
    } catch {
      pdfParse = require('pdf-parse')
    }
    const parsedPdf = await Promise.race([
      pdfParse(buffer) as Promise<{ text?: string }>,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('pdf-parse timeout')), 15000)),
    ])
    return String(parsedPdf?.text || '').trim()
  } catch {
    return ''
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

    const extractedText =
      inferredMime === 'application/pdf' ? await extractPdfTextSafe(buffer) : ''
    const deterministic = extractedText ? extractForm101FromPdfText(extractedText) : {}

    const apiKey = resolveGeminiApiKey()
    let aiParsed: Partial<Form101Data> | null = null
    let aiFailureNote = ''

    if (apiKey) {
      const genAI = new GoogleGenerativeAI(apiKey)
      const prompt = `אתה מומחה חשבות שכר ומיסוי ישראלי. קרא את טופס 101 (כרטיס עובד) וכל מסמך נלווה המצורף בקובץ (למשל תעודת עולה, תעודת שחרור מצה"ל, ת.ז וכו') וחלץ את כל הנתונים האמיתיים (ללא ניחוש; אם שדה חסר השאר ריק "").

שים לב במיוחד:
1. הבחן בין פרטי העובד/ת בחלק ב' לבין פרטי בן/בת הזוג בחלק ו'.
2. בדוק תיבות סימון (V / X / סימון) בחלק ד', חלק ה' (הכנסות נוספות) וחלק ח' (בקשה לפטור או זיכוי ממס).
3. אם מצורפת תעודת שחרור מצה"ל / שירות לאומי או תאריך שחרור, מלא את section8.dischargedSoldier ("full" לשירות מלא 22/23+ חודש, "partial" ל-12-22 חודש) ואת section8.militaryDischargeDate.
4. אם מופיע תאריך עלייה, מלא את section8.immigrationDate, ובדוק האם ב-2026 העובד עדיין בתוך 42 חודשים מתאריך העלייה (רק אם כן סמן newImmigrant=true והמדרגה המתאימה).

החזר JSON תקני בלבד (ללא markdown) במבנה הזה:
{
  "taxYear": 2026,
  "employerName": "",
  "employerDeductionsFile": "",
  "employerAddress": "",
  "firstName": "",
  "lastName": "",
  "idNumber": "",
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
      "receivesChildAllowance": true,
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
    "localityDiscountPercent": 0,
    "newImmigrant": false,
    "immigrantMonthsBracket": "none | 1_18 | 19_30 | 31_42",
    "immigrationDate": "YYYY-MM-DD או ריק",
    "spouseWithoutIncomeEligible": false,
    "singleParent": false,
    "soleParentNoOtherParent": false,
    "payingAlimony": false,
    "teenager16to18": false,
    "dischargedSoldier": "none | full | partial",
    "militaryDischargeDate": "YYYY-MM-DD או ריק",
    "academicDegree": "none | bachelor | master | teaching_or_tech",
    "reserveCombatPoints": 0,
    "disabledFamilyMemberSupport": false
  },
  "signedByEmployee": false,
  "signatureDate": "",
  "notes": ""
}
${extractedText ? `\nטקסט שחולץ מה-PDF לעזר:\n${extractedText.slice(0, 12000)}` : ''}`

      const modelsToTry = Array.from(
        new Set([process.env.GEMINI_MODEL || 'gemini-2.5-flash', 'gemini-2.0-flash']),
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

    if (!aiParsed && !extractedText) {
      return NextResponse.json(
        {
          error: `לא ניתן היה לפענח את טופס 101 (${aiFailureNote || 'קובץ סרוק ללא טקסט'}). ודאו שהקובץ קריא ושמפתח GEMINI_API_KEY תקין.`,
        },
        { status: 422 },
      )
    }

    // מיזוג חילוץ AI עם העוגנים הדטרמיניסטיים מתוך טקסט ה-PDF
    const mergedRaw = {
      ...deterministic,
      ...(aiParsed || {}),
      idNumber: aiParsed?.idNumber || deterministic.idNumber || '',
      email: aiParsed?.email || deterministic.email || '',
      phone: aiParsed?.phone || deterministic.phone || '',
      birthDate: aiParsed?.birthDate || deterministic.birthDate || '',
      startDate: aiParsed?.startDate || deterministic.startDate || '',
      healthFund: aiParsed?.healthFund || deterministic.healthFund || '',
      employerDeductionsFile:
        aiParsed?.employerDeductionsFile || deterministic.employerDeductionsFile || '',
    }

    const form101Data = sanitizeExtractedForm101(mergedRaw)
    const evaluation = evaluateForm101(form101Data)

    return NextResponse.json({
      fileName: file.name,
      form101Data,
      evaluation,
      usedFallbackOnly: !aiParsed,
      warning: !aiParsed
        ? 'הקובץ פוענח במצב חילוץ טקסט בסיסי (ללא סריקת סימוני V חזותית) — בדקו והשלימו סעיפים במידת הצורך.'
        : undefined,
    })
  } catch (error: any) {
    console.error('Form 101 parse failed:', error)
    return NextResponse.json(
      { error: error?.message || 'שגיאה בקריאת טופס 101. ודאו שהקובץ קריא ונסו שוב.' },
      { status: 500 },
    )
  }
}
