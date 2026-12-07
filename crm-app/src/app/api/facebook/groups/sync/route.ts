import { NextResponse } from "next/server"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { syncFacebookGroupsAndPositions } from "@/lib/facebook-morning-sync"

const headers = { "Cache-Control": "private, no-store" }

export async function POST() {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response

  // מגבלה גלובלית (לא פר-משתמש) - זו פעולת scrape יקרה שלא צריכה לרוץ יותר מפעם ב-10 דקות.
  if (isRateLimited(`facebook-groups-sync:${authorization.user.role === "ADMIN" ? "global" : authorization.user.id}`, 1, 10 * 60 * 1000)) {
    return NextResponse.json({ error: "סנכרון כבר רץ לאחרונה - נסה שוב בעוד כמה דקות" }, { status: 429, headers })
  }

  const result = await syncFacebookGroupsAndPositions(authorization.user.id)
  if (!result.ok) {
    const status = result.reason === "NOT_CONNECTED" ? 400 : 500
    return NextResponse.json({ error: result.error, reason: result.reason }, { status, headers })
  }

  return NextResponse.json(
    {
      syncedCount: result.syncedGroupsCount,
      autoTemplatesCount: result.autoTemplatesCount,
      positionsSynced: result.positionsSynced,
      syncedAt: result.syncedAt,
    },
    { headers }
  )
}
