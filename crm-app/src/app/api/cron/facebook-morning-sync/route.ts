import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { syncAllFacebookAccounts } from "@/lib/facebook-morning-sync"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return process.env.NODE_ENV !== "production"
  const received = request.headers.get("X-Cron-Secret") || ""
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(received)
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

// GET /api/cron/facebook-morning-sync - סנכרון בוקר יומי (07:30 שעון ישראל, א'-ה'):
// מסנכרן קבוצות פייסבוק, מרענן תבניות קבוצות לפי עיר/תחום, ומכין פוסטים מוכנים לכל המשרות הפעילות.
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers })
  }

  if (isRateLimited("facebook-groups-sync:global", 1, 10 * 60 * 1000)) {
    return NextResponse.json({ skipped: true, reason: "RATE_LIMITED" }, { headers })
  }

  try {
    const { primary: result, accounts } = await syncAllFacebookAccounts()
    if (!result.ok) {
      return NextResponse.json({ skipped: true, reason: result.reason, error: result.error }, { headers })
    }
    return NextResponse.json(
      {
        syncedCount: result.syncedGroupsCount,
        autoTemplatesCount: result.autoTemplatesCount,
        positionsSynced: result.positionsSynced,
        syncedAt: result.syncedAt,
        accounts,
      },
      { headers }
    )
  } catch (error) {
    console.error("[cron/facebook-morning-sync] error", error instanceof Error ? error.message : "unknown")
    return NextResponse.json({ error: "Failed to run morning sync" }, { status: 500, headers })
  }
}
