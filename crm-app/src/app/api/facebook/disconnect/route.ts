import { NextResponse } from "next/server"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { getAccountContextForUser } from "@/lib/facebook-accounts"

const headers = { "Cache-Control": "private, no-store" }

export async function POST() {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-disconnect:${authorization.user.id}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות - נסה שוב מאוחר יותר" }, { status: 429, headers })
  }

  try {
    // מנתקים רק את החשבון שהמשתמש עובד מולו, ומשהים רק את התזמונים של אותו חשבון
    const accountContext = await getAccountContextForUser(authorization.user.id)
    const account = accountContext ? { id: accountContext.accountId } : null
    if (!account || !accountContext) {
      return NextResponse.json({ disconnected: true }, { headers })
    }

    await prisma.$transaction([
      prisma.facebookAccount.update({
        where: { id: account.id },
        data: { status: "DISCONNECTED", encryptedSession: "" },
      }),
      prisma.facebookSchedule.updateMany({
        where: { active: true, post: accountContext.postFilter },
        data: { active: false, blockedReason: "SESSION_EXPIRED" },
      }),
    ])

    return NextResponse.json({ disconnected: true }, { headers })
  } catch {
    console.error("[facebook-disconnect] Disconnect failed")
    return NextResponse.json({ error: "הניתוק נכשל" }, { status: 500, headers })
  }
}
