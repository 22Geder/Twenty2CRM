import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { processDueClientEmailOutreachQueue } from "@/lib/client-email-outreach-queue"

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

// GET /api/cron/email-outreach-queue - נקרא כל דקה (node-cron פנימי, ראה instrumentation.ts).
// שולח מיילים מתוזמנים שהגיע זמנם, רק בתוך שעות עבודה (ראה client-email-outreach-queue.ts).
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await processDueClientEmailOutreachQueue()
    return NextResponse.json(result)
  } catch (error) {
    console.error("[cron/email-outreach-queue] error", error)
    return NextResponse.json({ error: "Failed to process queue" }, { status: 500 })
  }
}
