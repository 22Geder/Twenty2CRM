import { NextRequest, NextResponse } from "next/server"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { getAccountContextForUser } from "@/lib/facebook-accounts"

const headers = { "Cache-Control": "private, no-store" }

export async function GET(request: NextRequest) {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-groups-list:${authorization.user.id}`, 60, 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות" }, { status: 429, headers })
  }

  const search = request.nextUrl.searchParams.get("search")?.trim() || ""
  const activeOnly = request.nextUrl.searchParams.get("activeOnly") !== "false"

  try {
    // רק הקבוצות של חשבון הפייסבוק שהמשתמש עובד מולו
    const accountContext = await getAccountContextForUser(authorization.user.id)
    if (!accountContext) return NextResponse.json({ groups: [] }, { headers })
    const groups = await prisma.facebookGroup.findMany({
      where: {
        accountId: accountContext.accountId,
        ...(activeOnly ? { active: true } : {}),
        ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
      },
      select: { id: true, facebookGroupId: true, name: true, url: true, memberCount: true, imageUrl: true, city: true, cityManuallySet: true, isJobRelated: true, category: true, active: true, lastSyncedAt: true },
      orderBy: { name: "asc" },
    })
    return NextResponse.json({ groups }, { headers })
  } catch {
    console.error("[facebook-groups] Failed to list groups")
    return NextResponse.json({ error: "שגיאה בטעינת הקבוצות" }, { status: 500, headers })
  }
}
