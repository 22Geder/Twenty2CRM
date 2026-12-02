import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { processDueVoiceCallQueue } from "@/lib/client-voice-call-queue"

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

// GET /api/cron/voice-call-queue - נקרא כל דקה (node-cron פנימי, ראה instrumentation.ts).
// מחייג לליד הבא בתור (שיחה אחת בכל פעם), רק א׳-ה׳ 09:00-15:30 (ראה client-voice-call-queue.ts).
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await processDueVoiceCallQueue()
    return NextResponse.json(result)
  } catch (error) {
    console.error("[cron/voice-call-queue] error", error)
    return NextResponse.json({ error: "Failed to process queue" }, { status: 500 })
  }
}
