import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import {
  VOICE_BOT_NOT_CONFIGURED_ERROR,
  getCooldownBlockMessage,
  isVoiceBotConfigured,
  toE164Israel,
  triggerVoiceCall,
} from "@/lib/voice-call-trigger"

export const runtime = "nodejs"

// POST /api/client-leads/[id]/call - מתחיל שיחת מכירות יזומה (יוצאת) דרך ה-voice-bot
// לליד מעסיק. דורש VOICE_BOT_BASE_URL + VOICE_API_KEY מוגדרים ב-env.
// הלוגיקה המשותפת (E.164, צינון 450 יום, קריאה לבוט) יושבת ב-lib/voice-call-trigger.ts
// ומשמשת גם את תור החיוג האוטומטי.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { session, error, status } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status })
  }

  const { id } = await params

  if (!isVoiceBotConfigured()) {
    return NextResponse.json({ error: VOICE_BOT_NOT_CONFIGURED_ERROR }, { status: 503 })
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
  const cooldownMessage = getCooldownBlockMessage(lead)
  if (cooldownMessage) {
    return NextResponse.json({ error: cooldownMessage }, { status: 409 })
  }

  try {
    const result = await triggerVoiceCall({ leadId: lead.id, phone: e164Phone, companyName: lead.name })
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    await prisma.clientLead
      .update({ where: { id }, data: { status: "contacted", lastContactedAt: new Date() } })
      .catch(() => {})

    return NextResponse.json({ ok: true, callSid: result.callSid })
  } catch (error) {
    console.error("[client-leads/call] error", error)
    return NextResponse.json({ error: "שגיאה בחיבור לשרת הבוט הקולי" }, { status: 502 })
  }
}
