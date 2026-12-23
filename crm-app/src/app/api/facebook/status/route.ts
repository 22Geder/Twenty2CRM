import { NextResponse } from "next/server"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { prisma } from "@/lib/prisma"
import { getAccountContextForUser, accountDailyLimit } from "@/lib/facebook-accounts"
import { blockState } from "@/lib/facebook-policy"
import { loadPublishHistory } from "@/lib/facebook-publish-history"

const headers = { "Cache-Control": "private, no-store" }

// סטטוס חיבור + מכסת פרסום נותרת - לעולם לא כולל שדות ההצפנה (encryptedSession/sessionIv/וכו').
export async function GET() {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response

  try {
    // החשבון שהמשתמש עובד מולו: החשבון שהוא חיבר, ואם אין לו - החשבון הראשי
    const accountContext = await getAccountContextForUser(authorization.user.id)
    const account = await prisma.facebookAccount.findFirst({
      where: accountContext ? { id: accountContext.accountId } : undefined,
      select: {
        id: true,
        status: true,
        isPublishing: true,
        publishesToday: true,
        publishCounterDate: true,
        lastConnectedAt: true,
        lastUsedAt: true,
        lastSyncedGroupsAt: true,
        connectedBy: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    })

    if (!account) {
      return NextResponse.json({ connected: false }, { headers })
    }

    const settings = await prisma.facebookModuleSettings.findFirst({ select: { dailyPublishLimit: true } })
    const cap = accountContext ? accountDailyLimit(accountContext, settings?.dailyPublishLimit) : 0
    // אחרי חסימה: עצירה מלאה ואז עלייה הדרגתית (facebook-policy.ts)
    const { stoppedUntil, dailyLimit } = blockState(await loadPublishHistory(account.id), new Date(), cap)
    const today = new Date().toDateString()
    const countsToday = account.publishCounterDate && new Date(account.publishCounterDate).toDateString() === today
    const publishesToday = countsToday ? account.publishesToday : 0

    return NextResponse.json({
      connected: account.status === "CONNECTED",
      status: account.status,
      isPublishing: account.isPublishing,
      publishesToday,
      dailyLimit,
      stoppedUntil,
      remainingToday: Math.max(0, dailyLimit - publishesToday),
      lastConnectedAt: account.lastConnectedAt,
      lastUsedAt: account.lastUsedAt,
      lastSyncedGroupsAt: account.lastSyncedGroupsAt,
      connectedByName: account.connectedBy?.name ?? null,
      isOwnAccount: accountContext?.ownerId === authorization.user.id,
      isPrimaryAccount: accountContext?.isPrimary ?? true,
    }, { headers })
  } catch {
    console.error("[facebook-status] Failed to load status")
    return NextResponse.json({ error: "שגיאה בטעינת הסטטוס" }, { status: 500, headers })
  }
}
