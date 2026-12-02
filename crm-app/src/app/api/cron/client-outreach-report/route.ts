import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { isIsraelWorkDay } from "@/lib/client-email-outreach-queue"
import { reportSlotForTime, sendOutreachReport } from "@/lib/client-outreach-report"

export const runtime = "nodejs"

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return process.env.NODE_ENV !== "production" // בפיתוח בלבד מותר בלי secret
  const received = request.headers.get("X-Cron-Secret") || ""
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(received)
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

// GET /api/cron/client-outreach-report - נקרא ב-12:00 וב-18:00 שעון ישראל (ראה instrumentation.ts).
// שולח למייל דוח: כמה מיילים ושיחות יצאו היום ומה נשאר. רק בימי פעילות (א'-ה').
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const now = new Date()
    if (!isIsraelWorkDay(now)) {
      return NextResponse.json({ status: "skipped", reason: "לא יום פעילות" })
    }
    const result = await sendOutreachReport(reportSlotForTime(now), now)
    return NextResponse.json(result)
  } catch (error) {
    console.error("[cron/client-outreach-report] error", error instanceof Error ? error.message : "unknown")
    return NextResponse.json({ error: "Failed to send report" }, { status: 500 })
  }
}