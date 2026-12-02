import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { getLastCallAt, triggerLeadVoiceCall } from "@/lib/client-lead-calls"

export const runtime = "nodejs"

const COOLDOWN_DAYS = 450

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

  const lead = await prisma.clientLead.findUnique({ where: { id } })
  if (!lead) {
    return NextResponse.json({ error: "ליד לא נמצא" }, { status: 404 })
  }
  if (!lead.phone) {
    return NextResponse.json({ error: "לליד הזה אין מספר טלפון" }, { status: 400 })
  }

  // מניעת חיוג חוזר לאותו ליד: אם כבר חייגנו אליו ב-450 הימים האחרונים, לא מחייגים שוב.
  // מייל שנשלח לא חוסם שיחה. ליד ישן בלי תיעוד שיחה נבדק לפי תאריך הקשר האחרון.
  const lastCallAt =
    getLastCallAt(lead) || (lead.lastContactedAt && !lead.emailSentAt ? lead.lastContactedAt : null)
  if (lastCallAt) {
    const daysSinceCall = (Date.now() - lastCallAt.getTime()) / (1000 * 60 * 60 * 24)
    if (daysSinceCall < COOLDOWN_DAYS) {
      const dateStr = lastCallAt.toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" })
      return NextResponse.json(
        {
          error: `אסור להתקשר לליד הזה שוב - כבר חייגנו אליו ב-${dateStr} (נדרשת המתנה של 450 יום בין שיחות לאותו ליד)`,
        },
        { status: 409 }
      )
    }
  }

  // תפיסה אטומית לפני החיוג: רק בקשה אחת מצליחה לסמן את הליד, כך שלחיצה כפולה או
  // ריצה של החיוג האוטומטי באותו רגע לא מוציאות שתי שיחות לאותו ליד.
  const now = new Date()
  const claimed = await prisma.clientLead.updateMany({
    where: { id, voiceCallAttemptedAt: lead.voiceCallAttemptedAt },
    data: { voiceCallAttemptedAt: now },
  })
  if (claimed.count !== 1) {
    return NextResponse.json({ error: "כבר מתבצע חיוג לליד הזה" }, { status: 409 })
  }

  const result = await triggerLeadVoiceCall(lead)
  if (!result.ok) {
    // השיחה לא יצאה - מחזירים את הסימון למצב הקודם כדי שאפשר יהיה לנסות שוב ידנית
    await prisma.clientLead
      .updateMany({
        where: { id, voiceCallAttemptedAt: now },
        data: { voiceCallAttemptedAt: lead.voiceCallAttemptedAt },
      })
      .catch(() => {})
    const httpStatus = result.code === "not_configured" ? 503 : result.code === "invalid_phone" ? 400 : 502
    return NextResponse.json({ error: result.error }, { status: httpStatus })
  }

  await prisma.clientLead
    .update({
      where: { id },
      data: {
        status: lead.status === "new" ? "contacted" : lead.status,
        lastContactedAt: now,
        // חיוג חדש - התוצאה הקודמת (אם הייתה) כבר לא רלוונטית, ממתינים לדיווח חדש
        voiceCallResult: null,
        // ליד שחויג ידנית יוצא מתור החיוג האוטומטי
        autoCallEnabled: false,
      },
    })
    .catch(() => {})

  return NextResponse.json({ ok: true, callSid: result.callSid })
}