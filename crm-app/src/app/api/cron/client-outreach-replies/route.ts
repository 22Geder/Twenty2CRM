import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { scanClientOutreachEmailReplies } from "@/lib/client-outreach-replies"

export const runtime = "nodejs"

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return process.env.NODE_ENV !== "production"
  const received = request.headers.get("X-Cron-Secret") || ""
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(received)
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

// GET /api/cron/client-outreach-replies - סורק תשובות נכנסות בתיבת office@hr22group.com
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await scanClientOutreachEmailReplies()
    return NextResponse.json(result)
  } catch (error) {
    console.error("[cron/client-outreach-replies] error", error instanceof Error ? error.message : "unknown")
    return NextResponse.json({ error: "Failed to scan replies" }, { status: 500 })
  }
}