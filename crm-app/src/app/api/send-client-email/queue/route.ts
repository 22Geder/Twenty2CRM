import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { buildClientOutreachEmailBody, buildClientOutreachEmailSubject } from "@/lib/client-outreach"
import {
  DEFAULT_DAILY_START_HOUR,
  DEFAULT_DAILY_END_HOUR,
  DEFAULT_INTERVAL_MINUTES,
  DEFAULT_WORK_MINUTES,
  DEFAULT_BREAK_MINUTES,
  DEFAULT_DAILY_LIMIT,
  MAX_EMAIL_QUEUE_TARGETS,
  enqueueClientEmailOutreachTargets,
  getClientEmailOutreachQueueSummary,
  normalizeEmailQueueTargets,
  rescheduleQueuedClientEmails,
} from "@/lib/client-email-outreach-queue"

export const runtime = "nodejs"

const TargetSchema = z.object({
  name: z.string().trim().optional().nullable(),
  value: z.string().trim().min(1),
})

const POST_SCHEMA = z.object({
  approved: z.literal(true),
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(5000),
  targets: z.array(TargetSchema).min(1).max(MAX_EMAIL_QUEUE_TARGETS),
})

// GET - תקציר מצב התור (ממתינים / נשלחו היום / נכשלו היום / הבא בתור) + פרטי לוח הזמנים
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const queue = await getClientEmailOutreachQueueSummary()
    return NextResponse.json({
      queue,
      schedule: {
        dailyStartHour: DEFAULT_DAILY_START_HOUR,
        dailyEndHour: DEFAULT_DAILY_END_HOUR,
        intervalMinutes: DEFAULT_INTERVAL_MINUTES,
        workMinutes: DEFAULT_WORK_MINUTES,
        breakMinutes: DEFAULT_BREAK_MINUTES,
        dailyLimit: DEFAULT_DAILY_LIMIT,
      },
    })
  } catch (error) {
    console.error("[send-client-email/queue] status error", error)
    return NextResponse.json({ error: "Failed to load queue status" }, { status: 500 })
  }
}

// POST - מוסיף רשימת יעדים לקמפיין מתוזמן (שולח לפי שעות עבודה + מחזורי עבודה/הפסקה,
// במקום שליחה מיידית). מסנן מיילים לא תקינים ומסיר כפילויות לפני התזמון.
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
        { error: "בקשה לא תקינה. יש לאשר שליחה (approved=true), נושא, הודעה ויעדים." },
        { status: 400 }
      )
    }

    const normalized = normalizeEmailQueueTargets(
      parsed.data.targets.map((t) => ({ name: t.name || null, value: t.value }))
    )
    const invalidCount = parsed.data.targets.length - normalized.length

    if (normalized.length === 0) {
      return NextResponse.json({ error: "אף מייל ברשימה לא תקין" }, { status: 400 })
    }

    // מסננים מיילים שכבר בתור, שכבר נשלח אליהם מייל או שסומנו כלא רלוונטיים
    const emails = normalized.map((t) => t.email)
    const [existingQueue, existingLeads] = await Promise.all([
      prisma.clientEmailOutreachQueueItem.findMany({
        where: { targetEmail: { in: emails }, status: { in: ["QUEUED", "PROCESSING", "SENT"] } },
        select: { targetEmail: true },
      }),
      prisma.clientLead.findMany({
        where: {
          email: { in: emails },
          OR: [{ emailSentAt: { not: null } }, { status: "not_relevant" }],
        },
        select: { email: true },
      }),
    ])
    const blocked = new Set<string>([
      ...existingQueue.map((q) => q.targetEmail.toLowerCase()),
      ...existingLeads.map((l) => l.email?.toLowerCase()).filter((e): e is string => Boolean(e)),
    ])
    const filtered = normalized.filter((t) => !blocked.has(t.email))
    const skippedCount = normalized.length - filtered.length

    if (filtered.length === 0) {
      return NextResponse.json({
        queued: 0,
        skippedCount,
        invalidCount,
        firstScheduledAt: null,
        lastScheduledAt: null,
      })
    }

    const result = await enqueueClientEmailOutreachTargets(
      filtered,
      parsed.data.subject,
      parsed.data.message
    )

    return NextResponse.json({ ...result, invalidCount, skippedCount })
  } catch (error) {
    console.error("[send-client-email/queue] enqueue error", error)
    return NextResponse.json({ error: "הוספה לתור נכשלה" }, { status: 500 })
  }
}

const PATCH_SCHEMA = z.object({
  subject: z.string().trim().min(1).max(200).optional(),
  message: z.string().trim().min(1).max(5000).optional(),
  reschedule: z.boolean().optional(),
})

// PATCH - מעדכן את הנושא והתוכן של כל המיילים שעדיין ממתינים בתור (QUEUED),
// ואם reschedule=true מתזמן מחדש את התור לפי הקצב והתקרה העדכניים.
export async function PATCH(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    let body: unknown = {}
    try {
      const text = await request.text()
      if (text) body = JSON.parse(text)
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = PATCH_SCHEMA.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
    }

    const subject = parsed.data.subject || buildClientOutreachEmailSubject()
    const message = parsed.data.message || buildClientOutreachEmailBody()

    const updated = await prisma.clientEmailOutreachQueueItem.updateMany({
      where: { status: "QUEUED" },
      data: { subject, message },
    })

    const scheduleInfo = parsed.data.reschedule
      ? await rescheduleQueuedClientEmails()
      : null

    return NextResponse.json({ updated: updated.count, subject, schedule: scheduleInfo })
  } catch (error) {
    console.error("[send-client-email/queue] update queued error", error)
    return NextResponse.json({ error: "עדכון התור נכשל" }, { status: 500 })
  }
}
