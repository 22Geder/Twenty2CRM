export const RECONTACT_CAMPAIGN_TITLE = 'RECONTACT_2M_1Y'
export const RECONTACT_TEST_TITLE = 'RECONTACT_TEST'
export const RECONTACT_COOLDOWN_DAYS = 14
export const RECONTACT_BATCH_SIZE = 30
export const RECONTACT_TEST_PHONE = '0505229520'
/** אותו מספר וואטסאפ עסקי של אביגדור. זה מספר ציבורי, לא סוד. */
export const DEFAULT_TWILIO_WHATSAPP_FROM = 'whatsapp:+97233822232'

export function getTwilioWhatsAppFrom(
  envFrom?: string | null,
  envPhone?: string | null
): string {
  const raw = (envFrom || envPhone || DEFAULT_TWILIO_WHATSAPP_FROM).trim()
  return raw.startsWith('whatsapp:') ? raw : `whatsapp:${raw}`
}

export function getTwilioSmsFrom(
  envPhone?: string | null,
  whatsappFrom = DEFAULT_TWILIO_WHATSAPP_FROM
): string {
  const raw = (envPhone || whatsappFrom).trim()
  return raw.replace(/^whatsapp:/, '')
}

export function getRecontactDateWindow(now = new Date()) {
  const to = new Date(now)
  to.setMonth(to.getMonth() - 2)
  const from = new Date(now)
  from.setFullYear(from.getFullYear() - 1)
  return { from, to }
}

export function getWhatsAppCooldownDate(now = new Date(), days = RECONTACT_COOLDOWN_DAYS) {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
}

/** מחזיר 9725XXXXXXXX או null אם זה לא נייד ישראלי תקין */
export function normalizeMobileForWhatsApp(phone: string | null | undefined): string | null {
  if (!phone) return null
  let cleaned = phone.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\s\-\(\)\.\+]/g, '')
  cleaned = cleaned.replace(/\D/g, '')
  if (cleaned.startsWith('9720')) cleaned = '972' + cleaned.slice(4)
  if (cleaned.startsWith('0')) cleaned = '972' + cleaned.slice(1)
  if (!cleaned.startsWith('972')) cleaned = '972' + cleaned
  if (!/^9725\d{8}$/.test(cleaned)) return null
  return cleaned
}

export function buildRecontactMessage(name: string): string {
  const safeName = (name || '').trim() || 'שלום'
  return [
    `שלום ${safeName} 👋`,
    '',
    'כאן צוות Twenty2Jobs.',
    'עברו כמה חודשים מאז שהגעת אלינו, ורצינו לבדוק אם את/ה עדיין מחפש/ת עבודה.',
    '',
    'יש לנו משרות חדשות כל הזמן.',
    'אם רלוונטי — פשוט תחזיר/י "כן" ונחזור אליך.',
    '',
    'להסרה מהרשימה שלח/י 0',
  ].join('\n')
}

export function buildTestMessage(): string {
  return [
    'בדיקה מ-Twenty2Jobs.',
    'זו הודעת ניסיון אחת בלבד — לא נשלח למועמדים.',
    'אם קיבלת, מצב הבדיקה עובד.',
    '',
    'להסרה מהרשימה שלח/י 0',
  ].join('\n')
}

export function isTwilioConfigured(
  sid?: string | null,
  token?: string | null
): boolean {
  if (!sid || !token) return false
  return !/your_|change-me|xxxxxxxx/i.test(sid) && !/your_|change-me/i.test(token)
}

export type RecipientStatus = 'sent' | 'failed' | 'skipped'
export type RecipientChannel = 'whatsapp' | 'sms' | null

export interface RecipientReport {
  name: string
  phoneMasked: string
  status: RecipientStatus
  channel: RecipientChannel
  reason?: string
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 4) return '****'
  return `****${digits.slice(-4)}`
}
