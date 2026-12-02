/**
 * עזרי פנייה יזומה ללקוחות חדשים (חברות משאבי אנוש) - וואטסאפ ומייל.
 * שונה מ-recontact-whatsapp.ts: שם מיועד למועמדים קיימים, כאן מדובר בלידים חדשים
 * (מספרי טלפון / מיילים של חברות) שמעולם לא פנו אלינו.
 */
import { normalizeMobileForWhatsApp, maskPhone } from './recontact-whatsapp'

export { normalizeMobileForWhatsApp, maskPhone }

export const CLIENT_OUTREACH_MAX_RECIPIENTS = 50
export const CLIENT_OUTREACH_TEST_PHONE = '0505229520'

const EMAIL_REGEX = /^[\w.-]+@[\w.-]+\.\w+$/

export function isValidEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return EMAIL_REGEX.test(email.trim())
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split('@')
  if (!domain) return '****'
  const visible = user.slice(0, 2)
  return `${visible}***@${domain}`
}

/**
 * מספר ה-WhatsApp השני (ייעודי לפניות עסקיות ללקוחות), נפרד מהמספר שמשרת מועמדים.
 * יש להגדיר TWILIO_CLIENT_WHATSAPP_FROM ב-env לאחר רישום sender שני ב-Twilio.
 */
export function getClientWhatsAppFrom(envFrom?: string | null): string | null {
  const raw = (envFrom || '').trim()
  if (!raw) return null
  return raw.startsWith('whatsapp:') ? raw : `whatsapp:${raw}`
}

/**
 * Twilio Content Template SID מאושר ע"י Meta לפתיחת שיחה עם מספר שמעולם לא כתב אלינו.
 * ללא זה, אפשר לשלוח רק טקסט חופשי (למצב בדיקה / לשיחות שכבר נפתחו ב-24 השעות האחרונות).
 */
export function getClientOutreachContentSid(envSid?: string | null): string | null {
  const raw = (envSid || '').trim()
  return raw || null
}

const OUTREACH_COMPANY_NAME = '22JOBS'
const OUTREACH_SYSTEM_PITCH =
  'מערכת ה-CRM שלנו חכמה ומבוססת AI - מסננת ומתאימה מועמדים אוטומטית, וחוסכת לכם זמן ומשאבי גיוס יקרים.'

export function buildClientOutreachWhatsAppMessage(companyName?: string | null): string {
  const greeting = companyName?.trim() ? `שלום ${companyName.trim()} 👋` : 'שלום 👋'
  return [
    greeting,
    `כאן צוות ${OUTREACH_COMPANY_NAME} — חברת גיוס והשמה הפועלת בכל פלטפורמות הפרסום הקיימות, עם צוותי גיוס ברמה הגבוהה ביותר.`,
    '',
    'נשמח להכיר ולבחון שיתוף פעולה מול מחלקת משאבי האנוש אצלכם — אנחנו מביאים מועמדים איכותיים ומסוננים, ואתם מכירים את הצרכים בפנים.',
    '',
    OUTREACH_SYSTEM_PITCH,
    '',
    'אם זה מעניין, פשוט תחזירו הודעה ונתאם שיחה קצרה 🤝',
  ].join('\n')
}

export function buildClientOutreachEmailSubject(companyName?: string | null): string {
  return companyName?.trim()
    ? `22JOBS | שיתוף פעולה בגיוס עובדים - ${companyName.trim()}`
    : '22JOBS | שיתוף פעולה בגיוס והשמת עובדים עבורכם'
}

export function buildClientOutreachEmailBody(companyName?: string | null): string {
  const greeting = companyName?.trim() ? `שלום לצוות ${companyName.trim()},` : 'שלום,'
  return [
    greeting,
    '',
    `כאן דור מצוות ${OUTREACH_COMPANY_NAME} — חברת גיוס והשמה הפועלת בכל פלטפורמות הפרסום הקיימות, עם צוותי גיוס ברמה הגבוהה ביותר.`,
    'נשמח להכיר ולבחון שיתוף פעולה מול מחלקת משאבי האנוש אצלכם - אנחנו מביאים מועמדים איכותיים ומסוננים, ואתם מכירים את הצרכים בפנים.',
    '',
    OUTREACH_SYSTEM_PITCH,
    '',
    'אם זה מעניין, נשמח לתאם שיחה קצרה.',
    '',
    'בברכה,',
    `צוות ${OUTREACH_COMPANY_NAME}`,
    '',
    'מנהל קשרי לקוחות - 0505229520',
    'משרדים - 08-610-22-22',
    'סניף ראשי - הבנאים 3 אשדוד',
  ].join('\n')
}

export interface ParsedOutreachTarget {
  name: string | null
  value: string
  raw: string
}

/**
 * מפרסר רשימה מודבקת: שורה לכל יעד, בפורמט "שם, טלפון/מייל" או רק "טלפון/מייל".
 * תומך גם בפסיק וגם בטאב כמפריד (נוח להדבקה מ-Excel).
 */
export function parsePastedTargets(raw: string): ParsedOutreachTarget[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\t|,/).map((p) => p.trim()).filter(Boolean)
      if (parts.length >= 2) {
        return { name: parts[0], value: parts[1], raw: line }
      }
      return { name: null, value: parts[0] || line, raw: line }
    })
}
