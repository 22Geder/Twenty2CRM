/**
 * הפעלת שיחת מכירות יזומה (יוצאת) ללידים של מעסיקים דרך ה-voice-bot.
 * משותף לכפתור "התקשר" הידני (/api/client-leads/[id]/call) ולתור החיוג האוטומטי
 * (client-voice-call-queue.ts) - כדי שאותם כללים (E.164, צינון 450 יום) יחולו בשניהם.
 */

/** מינימום ימים בין שתי שיחות לאותו ליד - לא מחייגים שוב למי שכבר יצרנו איתו קשר. */
export const VOICE_COOLDOWN_DAYS = 450

// ממיר מספר ישראלי לפורמט E.164 (+972...) הנדרש ע"י Twilio לשיחות יוצאות,
// בין אם הוא שמור כ-"972XXXXXXXXX" (מנורמל ל-WhatsApp), "05XXXXXXXX" (מקומי) או כבר "+972...".
export function toE164Israel(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, "")
  if (digits.startsWith("+")) return digits
  if (digits.startsWith("972")) return `+${digits}`
  if (digits.startsWith("0")) return `+972${digits.slice(1)}`
  return null
}

/**
 * הודעת חסימה בעברית אם הליד עדיין בתקופת הצינון (לפי lastContactedAt), אחרת null.
 * זהה להודעה שהוחזרה מאז ומתמיד מכפתור "התקשר" הידני (409).
 */
export function getCooldownBlockMessage(lead: { lastContactedAt: Date | null }): string | null {
  if (!lead.lastContactedAt) return null
  const daysSinceContact = (Date.now() - lead.lastContactedAt.getTime()) / (1000 * 60 * 60 * 24)
  if (daysSinceContact >= VOICE_COOLDOWN_DAYS) return null
  const dateStr = lead.lastContactedAt.toLocaleDateString("he-IL")
  return `אסור להתקשר לליד הזה שוב - כבר יצרנו איתו קשר ב-${dateStr} (נדרשת המתנה של ${VOICE_COOLDOWN_DAYS} יום בין שיחות לאותו ליד)`
}

export type TriggerVoiceCallResult =
  | { ok: true; callSid?: string }
  | { ok: false; error: string; status: number }

export const VOICE_BOT_NOT_CONFIGURED_ERROR =
  "שיחות מכירה אוטומטיות לא מוגדרות (VOICE_BOT_BASE_URL/VOICE_API_KEY)"

/** האם משתני הסביבה של ה-voice-bot מוגדרים (VOICE_BOT_BASE_URL + VOICE_API_KEY). */
export function isVoiceBotConfigured(): boolean {
  return Boolean(process.env.VOICE_BOT_BASE_URL && process.env.VOICE_API_KEY)
}

/**
 * שולח בקשת חיוג ל-voice-bot (POST /outbound-calls/trigger עם x-api-key).
 * לא נוגע ב-DB - האחראי לעדכון הליד הוא הקורא. מחזיר status תואם ל-HTTP של הנתיב הידני
 * (503 לא מוגדר, 502 שגיאת בוט/חיבור).
 */
export async function triggerVoiceCall(input: {
  leadId: string
  phone: string
  companyName: string | null
}): Promise<TriggerVoiceCallResult> {
  const voiceBotBaseUrl = process.env.VOICE_BOT_BASE_URL
  const voiceApiKey = process.env.VOICE_API_KEY
  if (!voiceBotBaseUrl || !voiceApiKey) {
    return { ok: false, error: VOICE_BOT_NOT_CONFIGURED_ERROR, status: 503 }
  }

  try {
    const url = new URL("/outbound-calls/trigger", voiceBotBaseUrl)
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": voiceApiKey },
      body: JSON.stringify({ leadId: input.leadId, phone: input.phone, companyName: input.companyName }),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string; callSid?: string }
    if (!res.ok) {
      return { ok: false, error: data.error || "שגיאה בהתחלת השיחה", status: 502 }
    }
    return { ok: true, callSid: data.callSid }
  } catch (error) {
    console.error("[voice-call-trigger] error", error)
    return { ok: false, error: "שגיאה בחיבור לשרת הבוט הקולי", status: 502 }
  }
}
