import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"

const headers = { "Cache-Control": "private, no-store" }
const schema = z.object({ logId: z.string().uuid(), mark: z.enum(["GROUP_REMOVED", "GROUP_BLOCKED", "GROUP_BANNED"]) })

// סימון ידני מהיומן: הפוסט נמחק / הקבוצה חסמה (14 יום בלי פרסום) / הקבוצה אוסרת פרסום (לתמיד).
export async function POST(request: NextRequest) {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response
  if (isRateLimited(`facebook-mark:${authorization.user.id}`, 60, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות" }, { status: 429, headers })
  }

  try {
    const parsed = schema.safeParse(await request.json())
    if (!parsed.success) return NextResponse.json({ error: "נתונים לא תקינים" }, { status: 400, headers })

    const log = await prisma.facebookPublishLog.findFirst({
      where: { id: parsed.data.logId, post: { createdById: authorization.user.id } },
      select: { postId: true, groupId: true, scheduleId: true },
    })
    if (!log) return NextResponse.json({ error: "הרשומה לא נמצאה" }, { status: 404, headers })

    await prisma.facebookPublishLog.create({
      data: { postId: log.postId, groupId: log.groupId, scheduleId: log.scheduleId, runId: `mark-${Date.now()}`, status: "SKIPPED", errorMessage: parsed.data.mark, completedAt: new Date() },
    })
    return NextResponse.json({ ok: true }, { headers })
  } catch {
    console.error("[facebook-mark] Failed")
    return NextResponse.json({ error: "הסימון נכשל" }, { status: 500, headers })
  }
}
