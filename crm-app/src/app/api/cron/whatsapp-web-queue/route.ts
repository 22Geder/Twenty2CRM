import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { processDueClientOutreachQueue } from "@/lib/client-outreach-queue"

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

// GET /api/cron/whatsapp-web-queue - נקרא כל כמה דקות (node-cron פנימי, ראה instrumentation.ts).
// שולח יעדים שהגיע זמנם בתור, בלי לחרוג מהתקרה היומית.
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await processDueClientOutreachQueue()
    return NextResponse.json(result)
  } catch (error) {
    console.error("[cron/whatsapp-web-queue] error", error)
    return NextResponse.json({ error: "Failed to process queue" }, { status: 500 })
  }
}
