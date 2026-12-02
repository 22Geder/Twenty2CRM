import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import {
  DAILY_START_HOUR,
  DAILY_END_HOUR,
  DAILY_END_MINUTE,
  DAILY_CALL_LIMIT,
  MIN_GAP_SECONDS,
  MAX_QUEUE_TARGETS,
  SCHEDULE_DAYS_LABEL,
  SKIP_REASON_LABELS,
  cancelPendingVoiceCalls,
  enqueueVoiceCallLeads,
  getVoiceCallQueueSummary,
  listVoiceCallQueueItems,
} from "@/lib/client-voice-call-queue"

export const runtime = "nodejs"

const POST_SCHEMA = z
  .object({
    approved: z.literal(true),
    leadIds: z.array(z.string().trim().min(1).max(100)).max(MAX_QUEUE_TARGETS).optional(),
    allEligible: z.boolean().optional(),
  })
  .refine((v) => v.allEligible === true || (v.leadIds && v.leadIds.length > 0), {
    message: "יש לציין לידים (leadIds) או allEligible=true",
  })

// GET /api/client-leads/voice-call-queue - מצב תור החיוג האוטומטי (אדמינים בלבד):
// תקציר (ממתינים / מחייג עכשיו / בוצעו היום / נכשלו היום / הבא בתור), פריטים אחרונים ולוח זמנים.
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const [queue, items] = await Promise.all([getVoiceCallQueueSummary(), listVoiceCallQueueItems(100)])
    return NextResponse.json({
      queue,
      items,
      schedule: {
        startHour: DAILY_START_HOUR,
        endHour: DAILY_END_HOUR,
        endMinute: DAILY_END_MINUTE,
        days: SCHEDULE_DAYS_LABEL,
        gapSeconds: MIN_GAP_SECONDS,
        dailyLimit: DAILY_CALL_LIMIT,
      },
      skipReasonLabels: SKIP_REASON_LABELS,
    })
  } catch (error) {
    console.error("[client-leads/voice-call-queue] status error", error)
    return NextResponse.json({ error: "שגיאה בטעינת מצב תור החיוג" }, { status: 500 })
  }
}

// POST /api/client-leads/voice-call-queue - מוסיף לידים לתור החיוג האוטומטי.
// body: { approved: true, leadIds?: string[], allEligible?: boolean }
// allEligible = כל הלידים עם טלפון שטרם קיבלו שיחת בוט (voiceCallAt ריק) ולא "לא רלוונטי".
export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = POST_SCHEMA.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "בקשה לא תקינה. יש לאשר (approved=true) ולציין לידים או allEligible=true." },
        { status: 400 }
      )
    }

    let leadIds: string[]
    if (parsed.data.allEligible) {
      const eligible = await prisma.clientLead.findMany({
        where: { phone: { not: null }, voiceCallAt: null, status: { not: "not_relevant" } },
        orderBy: { createdAt: "asc" },
        take: MAX_QUEUE_TARGETS,
        select: { id: true },
      })
      leadIds = eligible.map((l) => l.id)
    } else {
      leadIds = parsed.data.leadIds ?? []
    }

    if (leadIds.length === 0) {
      return NextResponse.json({ queued: 0, skipped: 0, skippedReasons: {}, candidates: 0 })
    }

    const result = await enqueueVoiceCallLeads(leadIds)
    return NextResponse.json({ ...result, candidates: leadIds.length })
  } catch (error) {
    console.error("[client-leads/voice-call-queue] enqueue error", error)
    return NextResponse.json({ error: "הוספה לתור החיוג נכשלה" }, { status: 500 })
  }
}

// DELETE /api/client-leads/voice-call-queue - עוצר את התור: מבטל את כל הממתינים
// (שיחה שכבר יצאה לא מופסקת).
export async function DELETE() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const cancelled = await cancelPendingVoiceCalls()
    return NextResponse.json({ cancelled })
  } catch (error) {
    console.error("[client-leads/voice-call-queue] cancel error", error)
    return NextResponse.json({ error: "ביטול התור נכשל" }, { status: 500 })
  }
}
