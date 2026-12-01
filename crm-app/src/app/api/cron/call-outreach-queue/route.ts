import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { processAutoCallQueue } from "@/lib/client-lead-calls"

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

// GET /api/cron/call-outreach-queue - נקרא כל דקה (node-cron פנימי, ראה instrumentation.ts).
// מחייג לליד הבא בתור החיוג האוטומטי, לפי שעות הפעילות, התקרה היומית והמרווח בין שיחות.
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await processAutoCallQueue()
    return NextResponse.json(result)
  } catch (error) {
    console.error("[cron/call-outreach-queue] error", error)
    return NextResponse.json({ error: "Failed to process call queue" }, { status: 500 })
  }
}
