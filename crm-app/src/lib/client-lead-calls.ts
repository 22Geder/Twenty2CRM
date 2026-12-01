/**
 * שיחות מכירה יזומות ללידים דרך הבוט הקולי: פונקציית חיוג משותפת (לכפתור הידני
 * ולהרצה האוטומטית) + התור האוטומטי - עד 40 שיחות ביום, 10:00-19:00 שעון ישראל,
 * ימים א'-ה', במרווח קבוע בין שיחה לשיחה.
 */
import { prisma } from './prisma'
import { maskPhone } from './client-outreach'
import { getIsraelParts, isIsraelWorkDay, startOfIsraelDay } from './client-email-outreach-queue'
import { getOutreachAutomationSettings } from './client-outreach-settings'

export const CALL_START_HOUR = 10
export const CALL_END_HOUR = 19
export const CALL_DAILY_LIMIT = 40
// 9 שעות / 40 שיחות = 13.5 דקות. 13 דקות משאיר מרווח קטן להשלמת התקרה היומית.
export const CALL_MIN_GAP_MINUTES = 13
/** אחרי כמה דקות בלי תוצאה מהבוט מציגים את השיחה כ"אין מענה". */
export const CALL_RESULT_GRACE_MINUTES = 15

/** ממיר מספר ישראלי לפורמט E.164 (+972...) הנדרש לשיחה יוצאת. */
export function toE164Israel(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '')
  if (digits.startsWith('+')) return digits.length >= 9 ? digits : null
  if (digits.startsWith('972')) return `+${digits}`
  if (digits.startsWith('0') && digits.length >= 9) return `+972${digits.slice(1)}`
  return null
}

export type CallTriggerResult =
  | { ok: true; callSid?: string }
  | { ok: false; error: string; code: 'not_configured' | 'invalid_phone' | 'bot_error' }

/** מבקש מהבוט הקולי להתחיל שיחה יוצאת לליד. לא מעדכן את מסד הנתונים. */
export async function triggerLeadVoiceCall(lead: {
  id: string
  name: string | null
  phone: string | null
}): Promise<CallTriggerResult> {
  const voiceBotBaseUrl = process.env.VOICE_BOT_BASE_URL
  const voiceApiKey = process.env.VOICE_API_KEY
  if (!voiceBotBaseUrl || !voiceApiKey) {
    return {
      ok: false,
      code: 'not_configured',
      error: 'שיחות מכירה אוטומטיות לא מוגדרות (VOICE_BOT_BASE_URL/VOICE_API_KEY)',
    }
  }

  const e164Phone = lead.phone ? toE164Israel(lead.phone) : null
  if (!e164Phone) {
    return { ok: false, code: 'invalid_phone', error: 'מספר הטלפון של הליד חסר או לא תקין' }
  }

  try {
    const url = new URL('/outbound-calls/trigger', voiceBotBaseUrl)
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': voiceApiKey },
      body: JSON.stringify({ leadId: lead.id, phone: e164Phone, companyName: lead.name }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return { ok: false, code: 'bot_error', error: data.error || 'שגיאה בהתחלת השיחה' }
    }
    return { ok: true, callSid: data.callSid }
  } catch {
    return { ok: false, code: 'bot_error', error: 'שגיאה בחיבור לשרת הבוט הקולי' }
  }
}

/** מתי חויג לליד בפעם האחרונה (לפי חיוג המערכת או תוצאה שהבוט דיווח). */
export function getLastCallAt(lead: {
  voiceCallAttemptedAt: Date | null
  voiceCallAt: Date | null
}): Date | null {
  const times = [lead.voiceCallAttemptedAt, lead.voiceCallAt].filter((d): d is Date => Boolean(d))
  if (times.length === 0) return null
  return new Date(Math.max(...times.map((d) => d.getTime())))
}

export type AutoCallSkipReason =
  | 'paused'
  | 'not a work day'
  | 'outside working hours'
  | 'daily limit reached'
  | 'waiting for interval'

/** החלטה טהורה: האם מותר לחייג עכשיו שיחה אוטומטית נוספת. */
export function decideAutoCall(input: {
  now: Date
  paused: boolean
  callsToday: number
  lastAttemptAt: Date | null
}): { allowed: true } | { allowed: false; reason: AutoCallSkipReason } {
  if (input.paused) return { allowed: false, reason: 'paused' }
  if (!isIsraelWorkDay(input.now)) return { allowed: false, reason: 'not a work day' }
  const { hour } = getIsraelParts(input.now)
  if (hour < CALL_START_HOUR || hour >= CALL_END_HOUR) {
    return { allowed: false, reason: 'outside working hours' }
  }
  if (input.callsToday >= CALL_DAILY_LIMIT) return { allowed: false, reason: 'daily limit reached' }
  if (
    input.lastAttemptAt &&
    input.now.getTime() - input.lastAttemptAt.getTime() < CALL_MIN_GAP_MINUTES * 60000
  ) {
    return { allowed: false, reason: 'waiting for interval' }
  }
  return { allowed: true }
}

/**
 * תנאי הסינון של לידים שממתינים בתור החיוג האוטומטי. ליד ישן שכבר נוצר איתו קשר
 * בלי תיעוד מייל (לפני שנוסף תיעוד החיוג - כנראה שיחה) לא נכנס לתור, כדי שלא יחויג שוב.
 */
export const AUTO_CALL_QUEUE_WHERE = {
  autoCallEnabled: true,
  phone: { not: null },
  voiceCallAttemptedAt: null,
  voiceCallAt: null,
  status: { not: 'not_relevant' },
  OR: [{ lastContactedAt: null }, { emailSentAt: { not: null } }],
}

/** מפתח השוואה למספר טלפון: 8 הספרות האחרונות, כך שפורמטים שונים של אותו מספר מזוהים. */
export function phoneMatchKey(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 8 ? digits.slice(-8) : null
}

/**
 * מריץ מה-cron (כל דקה): מחייג לכל היותר לליד אחד בכל ריצה. כל ליד מקבל ניסיון
 * חיוג אוטומטי אחד בלבד - גם אם הניסיון נכשל הוא לא חוזר לתור, כדי שלעולם לא
 * תיווצר לולאת חיוג חוזר לאותו מספר.
 */
export async function processAutoCallQueue(now: Date = new Date()): Promise<{
  processed: number
  called: number
  failed: number
  skippedReason?: string
}> {
  const idle = { processed: 0, called: 0, failed: 0 }

  const settings = await getOutreachAutomationSettings()
  const todayStart = startOfIsraelDay(now)
  const [callsToday, lastAttempt] = await Promise.all([
    prisma.clientLead.count({ where: { voiceCallAttemptedAt: { gte: todayStart } } }),
    prisma.clientLead.findFirst({
      where: { voiceCallAttemptedAt: { not: null } },
      orderBy: { voiceCallAttemptedAt: 'desc' },
      select: { voiceCallAttemptedAt: true },
    }),
  ])

  const decision = decideAutoCall({
    now,
    paused: settings.callPaused,
    callsToday,
    lastAttemptAt: lastAttempt?.voiceCallAttemptedAt ?? null,
  })
  if (!decision.allowed) return { ...idle, skippedReason: decision.reason }

  const next = await prisma.clientLead.findFirst({
    where: AUTO_CALL_QUEUE_WHERE,
    orderBy: { createdAt: 'asc' },
  })
  if (!next) return idle

  // תפיסה אטומית: רק ריצה אחת מצליחה לסמן את הליד, כך שלא יוצאות שתי שיחות לאותו ליד.
  const claimed = await prisma.clientLead.updateMany({
    where: { id: next.id, voiceCallAttemptedAt: null },
    data: { voiceCallAttemptedAt: now },
  })
  if (claimed.count !== 1) return idle

  // אותו מספר יכול להופיע בשני לידים (טלפון אינו ייחודי). אם כבר חויג אליו דרך ליד
  // אחר, לא מחייגים שוב - מוציאים את הליד הזה מהתור.
  const key = next.phone ? phoneMatchKey(next.phone) : null
  if (key) {
    const alreadyCalled = await prisma.clientLead.findFirst({
      where: {
        id: { not: next.id },
        phone: { endsWith: key },
        OR: [{ voiceCallAttemptedAt: { not: null } }, { voiceCallAt: { not: null } }],
      },
      select: { id: true },
    })
    if (alreadyCalled) {
      const stamp = now.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
      const skipNote = `[${stamp}] לא חויג: למספר הזה כבר חויג דרך ליד אחר`
      await prisma.clientLead
        .update({
          where: { id: next.id },
          data: {
            voiceCallAttemptedAt: null,
            autoCallEnabled: false,
            notes: next.notes ? `${next.notes}\n${skipNote}` : skipNote,
          },
        })
        .catch(() => {})
      return { ...idle, skippedReason: 'duplicate phone' }
    }
  }

  const result = await triggerLeadVoiceCall(next)
  if (result.ok) {
    await prisma.clientLead
      .update({
        where: { id: next.id },
        data: { status: next.status === 'new' ? 'contacted' : next.status, lastContactedAt: now },
      })
      .catch(() => {})
    return { processed: 1, called: 1, failed: 0 }
  }

  // אם הבוט בכלל לא מוגדר, לא "שורפים" את הליד - מחזירים אותו לתור ועוצרים.
  if (result.code === 'not_configured') {
    await prisma.clientLead
      .update({ where: { id: next.id }, data: { voiceCallAttemptedAt: null } })
      .catch(() => {})
    return { ...idle, skippedReason: 'voice bot not configured' }
  }

  const timestamp = now.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
  const note = `[${timestamp} - חיוג אוטומטי נכשל] ${result.error}`
  await prisma.clientLead
    .update({
      where: { id: next.id },
      data: { notes: next.notes ? `${next.notes}\n${note}` : note },
    })
    .catch(() => {})
  await prisma.clientOutreachLog
    .create({
      data: {
        channel: 'voice-call',
        targetName: next.name,
        targetValue: next.phone ? maskPhone(next.phone) : 'unknown',
        status: 'failed',
        errorReason: result.error,
      },
    })
    .catch(() => {})

  return { processed: 1, called: 0, failed: 1 }
}
