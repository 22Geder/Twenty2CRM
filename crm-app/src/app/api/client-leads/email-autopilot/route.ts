import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { setOutreachAutomationSettings } from "@/lib/client-outreach-settings"
import { startOutreachForLeads } from "@/lib/client-lead-run"
import {
  DEFAULT_DAILY_END_HOUR,
  DEFAULT_DAILY_START_HOUR,
  getIsraelParts,
  isIsraelWorkDay,
  processDueClientEmailOutreachQueue,
  rescheduleQueuedClientEmails,
} from "@/lib/client-email-outreach-queue"

export const runtime = "nodejs"

const AUTOPILOT_SCHEMA = z.object({
  enabled: z.boolean().default(true),
})

function hasValidCronSecret(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return false
  const received = request.headers.get("X-Cron-Secret") || ""
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(received)
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

// POST /api/client-leads/email-autopilot - טייס אוטומטי למיילים:
// מפעיל את האוטומציה, מכניס לתור את כל הלידים הרלוונטיים שעוד לא קיבלו מייל
// (בלי לגעת בשיחות), מתזמן מחדש מעכשיו ושולח את המייל הראשון מיידית בשעות פעילות.
export async function POST(request: NextRequest) {
  try {
    if (!hasValidCronSecret(request)) {
      const { session, error, status } = await requireAdminSession()
      if (!session) {
        return NextResponse.json({ error }, { status })
      }
    }

    let rawBody: unknown = {}
    const contentLength = request.headers.get("content-length")
    if (contentLength !== "0") {
      try {
        const text = await request.text()
        if (text.trim()) {
          rawBody = JSON.parse(text)
        }
      } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
      }
    }

    const parsed = AUTOPILOT_SCHEMA.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
    }

    if (!parsed.data.enabled) {
      const settings = await setOutreachAutomationSettings({ emailPaused: true })
      return NextResponse.json({
        enabled: false,
        emailPaused: settings.emailPaused,
      })
    }

    const now = new Date()
    const settings = await setOutreachAutomationSettings({ emailPaused: false })
    const runResult = await startOutreachForLeads({}, { email: true, call: false })
    const rescheduled = await rescheduleQueuedClientEmails(now)

    const { hour } = getIsraelParts(now)
    const inWorkingHours =
      isIsraelWorkDay(now) && hour >= DEFAULT_DAILY_START_HOUR && hour < DEFAULT_DAILY_END_HOUR

    if (inWorkingHours && rescheduled.rescheduled > 0) {
      const firstQueued = await prisma.clientEmailOutreachQueueItem.findFirst({
        where: { status: "QUEUED" },
        orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
        select: { id: true, scheduledAt: true },
      })
      if (firstQueued && firstQueued.scheduledAt > now) {
        await prisma.clientEmailOutreachQueueItem.update({
          where: { id: firstQueued.id },
          data: { scheduledAt: now },
        })
      }
    }

    const immediate = await processDueClientEmailOutreachQueue(now)

    return NextResponse.json({
      enabled: true,
      emailPaused: settings.emailPaused,
      emailQueued: runResult.emailQueued,
      emailAlreadyQueued: runResult.emailAlreadyQueued,
      emailAlreadySent: runResult.emailAlreadySent,
      rescheduled: rescheduled.rescheduled,
      firstEmailAt: rescheduled.firstScheduledAt,
      lastEmailAt: rescheduled.lastScheduledAt,
      immediate,
    })
  } catch (error) {
    console.error("[client-leads/email-autopilot] error", error)
    return NextResponse.json({ error: "הפעלת הטייס האוטומטי למיילים נכשלה" }, { status: 500 })
  }
}
