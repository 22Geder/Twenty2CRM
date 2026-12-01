import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { normalizeMobileForWhatsApp, buildClientOutreachWhatsAppMessage } from "@/lib/client-outreach"
import { requireAdminSession } from "@/lib/require-admin"
import {
  DEFAULT_DAILY_LIMIT,
  DEFAULT_SPREAD_HOURS,
  enqueueClientOutreachTargets,
  getClientOutreachQueueSummary,
} from "@/lib/client-outreach-queue"
import { getWhatsAppWebStatus } from "@/lib/whatsapp-web-client"

export const runtime = "nodejs"

const TargetSchema = z.object({
  name: z.string().trim().optional().nullable(),
  value: z.string().trim().min(1),
})

const POST_SCHEMA = z.object({
  approved: z.literal(true),
  message: z.string().trim().min(1).max(1500),
  dailyLimit: z.number().int().min(1).max(200).default(DEFAULT_DAILY_LIMIT),
  spreadHours: z.number().min(0.5).max(24).default(DEFAULT_SPREAD_HOURS),
  targets: z.array(TargetSchema).min(1).max(500),
})

// GET - סטטוס חיבור + תקציר תור (ממתינים / נשלחו היום / הבא בתור)
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const [connection, queue] = await Promise.all([
      Promise.resolve(getWhatsAppWebStatus()),
      getClientOutreachQueueSummary(),
    ])

    return NextResponse.json({
      connection,
      queue,
      defaultMessage: buildClientOutreachWhatsAppMessage(),
      defaultDailyLimit: DEFAULT_DAILY_LIMIT,
      defaultSpreadHours: DEFAULT_SPREAD_HOURS,
    })
  } catch (error) {
    console.error("[send-client-whatsapp-web] status error", error)
    return NextResponse.json({ error: "Failed to load status" }, { status: 500 })
  }
}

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
        { error: "בקשה לא תקינה. יש לאשר שליחה (approved=true), הודעה ויעדים." },
        { status: 400 }
      )
    }

    const { message, dailyLimit, spreadHours, targets } = parsed.data

    const normalized = targets
      .map((t) => ({ name: t.name || null, phone: normalizeMobileForWhatsApp(t.value) }))
      .filter((t): t is { name: string | null; phone: string } => Boolean(t.phone))

    const invalidCount = targets.length - normalized.length

    if (normalized.length === 0) {
      return NextResponse.json(
        { error: "אף מספר ברשימה לא תקין" },
        { status: 400 }
      )
    }

    // דילוג על לידים שסומנו "לא רלוונטי" - לא מכניסים אותם לתור בכלל
    const notRelevantLeads = await prisma.clientLead
      .findMany({
        where: { phone: { in: normalized.map((t) => t.phone) }, status: "not_relevant" },
        select: { phone: true },
      })
      .catch(() => [])
    const notRelevantPhones = new Set(notRelevantLeads.map((l) => l.phone))
    const filteredTargets = normalized.filter((t) => !notRelevantPhones.has(t.phone))
    const notRelevantCount = normalized.length - filteredTargets.length

    if (filteredTargets.length === 0) {
      return NextResponse.json(
        { error: "כל היעדים ברשימה סומנו כ'לא רלוונטי'" },
        { status: 400 }
      )
    }

    const result = await enqueueClientOutreachTargets(filteredTargets, message, {
      dailyLimit,
      spreadHours,
    })

    return NextResponse.json({ ...result, invalidCount, notRelevantCount })
  } catch (error) {
    console.error("[send-client-whatsapp-web] error", error)
    return NextResponse.json({ error: "הוספה לתור נכשלה" }, { status: 500 })
  }
}
