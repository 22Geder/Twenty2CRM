import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"

export const runtime = "nodejs"

// ממיר מספר ישראלי לפורמט E.164 (+972...) הנדרש ע"י Twilio לשיחות יוצאות,
// בין אם הוא שמור כ-"972XXXXXXXXX" (מנורמל ל-WhatsApp), "05XXXXXXXX" (מקומי) או כבר "+972...".
function toE164Israel(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, "")
  if (digits.startsWith("+")) return digits
  if (digits.startsWith("972")) return `+${digits}`
  if (digits.startsWith("0")) return `+972${digits.slice(1)}`
  return null
}

// POST /api/client-leads/[id]/call - מתחיל שיחת מכירות יזומה (יוצאת) דרך ה-voice-bot
// לליד מעסיק. דורש VOICE_BOT_BASE_URL + VOICE_API_KEY מוגדרים ב-env.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { session, error, status } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status })
  }

  const { id } = await params

  const voiceBotBaseUrl = process.env.VOICE_BOT_BASE_URL
  const voiceApiKey = process.env.VOICE_API_KEY
  if (!voiceBotBaseUrl || !voiceApiKey) {
    return NextResponse.json(
      { error: "שיחות מכירה אוטומטיות לא מוגדרות (VOICE_BOT_BASE_URL/VOICE_API_KEY)" },
      { status: 503 }
    )
  }

  const lead = await prisma.clientLead.findUnique({ where: { id } })
  if (!lead) {
    return NextResponse.json({ error: "ליד לא נמצא" }, { status: 404 })
  }
  if (!lead.phone) {
    return NextResponse.json({ error: "לליד הזה אין מספר טלפון" }, { status: 400 })
  }
  const e164Phone = toE164Israel(lead.phone)
  if (!e164Phone) {
    return NextResponse.json({ error: "מספר הטלפון של הליד לא תקין" }, { status: 400 })
  }

  // מניעת חיוג חוזר לאותו ליד בטווח זמן קצר מדי - אם כבר יצרנו קשר ב-450 הימים
  // האחרונים, לא מחייגים שוב (גם אם המשתמש לוחץ שוב בטעות על אותו ליד).
  const COOLDOWN_DAYS = 450
  if (lead.lastContactedAt) {
    const daysSinceContact =
      (Date.now() - lead.lastContactedAt.getTime()) / (1000 * 60 * 60 * 24)
    if (daysSinceContact < COOLDOWN_DAYS) {
      const dateStr = lead.lastContactedAt.toLocaleDateString("he-IL")
      return NextResponse.json(
        {
          error: `אסור להתקשר לליד הזה שוב - כבר יצרנו איתו קשר ב-${dateStr} (נדרשת המתנה של 450 יום בין שיחות לאותו ליד)`,
        },
        { status: 409 }
      )
    }
  }

  try {
    const url = new URL("/outbound-calls/trigger", voiceBotBaseUrl)
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": voiceApiKey },
      body: JSON.stringify({ leadId: lead.id, phone: e164Phone, companyName: lead.name }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return NextResponse.json({ error: data.error || "שגיאה בהתחלת השיחה" }, { status: 502 })
    }

    await prisma.clientLead
      .update({ where: { id }, data: { status: "contacted", lastContactedAt: new Date() } })
      .catch(() => {})

    return NextResponse.json({ ok: true, callSid: data.callSid })
  } catch (error) {
    console.error("[client-leads/call] error", error)
    return NextResponse.json({ error: "שגיאה בחיבור לשרת הבוט הקולי" }, { status: 502 })
  }
}
