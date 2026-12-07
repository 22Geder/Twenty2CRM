import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { getAccountContextForUser } from "@/lib/facebook-accounts"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { resolveTargetGroupIds, createBatchedSchedules } from "@/lib/facebook-schedule-create"
import { describeBatchPlan } from "@/lib/facebook-limits"
import { isPositionActiveForFacebook, pauseFacebookPublishingForPositions } from "@/lib/facebook-publish-board"

const headers = { "Cache-Control": "private, no-store" }

const requestSchema = z.object({
  postId: z.string().uuid(),
  groupIds: z.array(z.string().uuid()).min(1).optional(),
  groupTemplateId: z.string().uuid().optional(),
})

// פרסום "עכשיו" הוא בפועל Schedule מסוג ONCE עם nextRunAt=now; הקרון מבצע בפועל (עד תקרת קבוצות/ריצה).
// אם מספר הקבוצות חורג מהמכסה היומית - לא דוחים את הבקשה, רק מחזירים הערכת ימים (הקרון עצמו מפזר אוטומטית).
export async function POST(request: NextRequest) {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-publish-now:${authorization.user.id}`, 3, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות פרסום מיידי - נסה שוב בעוד שעה" }, { status: 429, headers })
  }

  const accountContext = await getAccountContextForUser(authorization.user.id)

  const account = accountContext ? await prisma.facebookAccount.findUnique({ where: { id: accountContext.accountId }, select: { status: true } }) : null
  if (!account || account.status !== "CONNECTED") {
    return NextResponse.json({ error: "אין חשבון פייסבוק מחובר" }, { status: 400, headers })
  }

  try {
    const parsed = requestSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: "נתונים לא תקינים" }, { status: 400, headers })
    }
    const data = parsed.data

    if (!data.groupIds && !data.groupTemplateId) {
      return NextResponse.json({ error: "יש לבחור קבוצות או תבנית קבוצות" }, { status: 400, headers })
    }
    if (data.groupIds && data.groupTemplateId) {
      return NextResponse.json({ error: "יש לבחור קבוצות ידנית *או* תבנית, לא שניהם" }, { status: 400, headers })
    }

    const post = await prisma.facebookPost.findFirst({ where: { id: data.postId, createdById: authorization.user.id } })
    if (!post) return NextResponse.json({ error: "פוסט לא נמצא" }, { status: 404, headers })

    if (post.positionId && !(await isPositionActiveForFacebook(post.positionId))) {
      await pauseFacebookPublishingForPositions([post.positionId]).catch(() => {})
      return NextResponse.json(
        { error: "המשרה עברה לאופליין ולא ניתן לפרסם אותה בקבוצות פייסבוק" },
        { status: 409, headers }
      )
    }

    const resolved = await resolveTargetGroupIds(authorization.user.id, { groupIds: data.groupIds, groupTemplateId: data.groupTemplateId })
    if ("error" in resolved) return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers })

    // "עכשיו" = באצ' ראשון ב-nextRunAt=now; השאר מפוזרים אוטומטית (עד 15 קבוצות לפוסט, עד 120 ביום).
    const { schedules, batches } = await createBatchedSchedules({
      postId: data.postId,
      groupIds: resolved.groupIds,
      groupTemplateId: data.groupTemplateId,
      type: "ONCE",
      scheduledAt: new Date(),
    })

    const estimatedDays = new Set(batches.map((b) => b.dayIndex)).size
    return NextResponse.json({
      scheduleId: schedules[0].id,
      scheduleIds: schedules.map((s) => s.id),
      groupCount: resolved.groupIds.length,
      batchCount: batches.length,
      estimatedDays,
      message: describeBatchPlan(batches),
    }, { status: 201, headers })
  } catch {
    console.error("[facebook-publish-now] Failed")
    return NextResponse.json({ error: "הבקשה נכשלה" }, { status: 500, headers })
  }
}
