/**
 * עזרי פנייה יזומה ללקוחות חדשים (חברות משאבי אנוש) - וואטסאפ ומייל.
 * שונה מ-recontact-whatsapp.ts: שם מיועד למועמדים קיימים, כאן מדובר בלידים חדשים
 * (מספרי טלפון / מיילים של חברות) שמעולם לא פנו אלינו.
 */
import { normalizeMobileForWhatsApp, maskPhone } from './recontact-whatsapp'
import { buildUnsubscribeUrl } from './client-outreach-unsubscribe'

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * בונה מייל HTML נקי ורשמי עם לוגו 22JOBS וחתימה עסקית מסודרת (ללא תבניות ספאם).
 * תומך גם בגרסת הטקסט הרגילה במקביל, כדי לשפר עבירות ב-Gmail/Outlook.
 */
export function buildClientOutreachEmailHtml(
  text: string,
  options?: { baseUrl?: string; senderEmail?: string; recipientEmail?: string }
): string {
  const baseUrl = (options?.baseUrl || process.env.NEXTAUTH_URL || 'https://twenty2crm-production.up.railway.app').replace(
    /\/+$/,
    ''
  )
  const senderEmail = options?.senderEmail || 'office@hr22group.com'
  const logoUrl = `${baseUrl}/logo-22jobs-clean.png`
  const unsubscribeUrl = options?.recipientEmail ? buildUnsubscribeUrl(options.recipientEmail, baseUrl) : null

  // אם הטקסט כבר כולל את בלוק החתימה הסטנדרטי בסוף, מסירים אותו מגוף ההודעה כדי
  // שלא יופיע פעמיים מעל כרטיס החתימה המעוצב.
  const bodyWithoutSig = text
    .replace(/\n*בברכה,\s*\nצוות 22JOBS[\s\S]*?סניף ראשי - הבנאים 3 אשדוד\s*$/u, '')
    .trim()

  const paragraphs = bodyWithoutSig
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 14px 0;color:#1e293b;font-size:15px;line-height:1.7;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`
    )
    .join('')

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" dir="rtl" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:22px 28px 16px 28px;border-bottom:1px solid #f1f5f9;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="right" valign="middle">
                    <img src="${escapeHtml(logoUrl)}" alt="22JOBS" width="128" style="display:block;height:auto;border:0;max-width:128px;" />
                  </td>
                  <td align="left" valign="middle" style="font-size:12px;color:#64748b;">
                    פתרונות גיוס והשמה
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px 10px 28px;">
              ${paragraphs}
            </td>
          </tr>
          <tr>
            <td style="padding:8px 28px 20px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:2px solid #0284c7;padding-top:16px;">
                <tr>
                  <td style="padding-top:14px;">
                    <p style="margin:0 0 2px 0;font-size:15px;font-weight:bold;color:#0f172a;">בברכה, דור · צוות 22JOBS</p>
                    <p style="margin:0 0 10px 0;font-size:13px;color:#475569;">מנהל קשרי לקוחות | 22JOBS גיוס והשמה</p>
                    <p style="margin:0;font-size:13px;line-height:1.8;color:#334155;">
                      נייד: <a href="tel:0505229520" style="color:#0284c7;text-decoration:none;font-weight:bold;" dir="ltr">050-522-9520</a>
                      &nbsp;·&nbsp;
                      משרדים: <a href="tel:086102222" style="color:#0284c7;text-decoration:none;font-weight:bold;" dir="ltr">08-610-22-22</a><br />
                      מייל: <a href="mailto:${escapeHtml(senderEmail)}" style="color:#0284c7;text-decoration:none;" dir="ltr">${escapeHtml(senderEmail)}</a>
                      &nbsp;·&nbsp;
                      סניף ראשי: הבנאים 3, אשדוד
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          ${
            unsubscribeUrl
              ? `<tr>
            <td style="padding:12px 28px 18px 28px;background-color:#f8fafc;border-top:1px solid #f1f5f9;font-size:11px;color:#64748b;text-align:center;">
              לא מעוניינים לקבל מאיתנו פניות נוספות?
              <a href="${escapeHtml(unsubscribeUrl)}" style="color:#475569;text-decoration:underline;">לחצו כאן להסרה מרשימת התפוצה</a>
            </td>
          </tr>`
              : ''
          }
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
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
