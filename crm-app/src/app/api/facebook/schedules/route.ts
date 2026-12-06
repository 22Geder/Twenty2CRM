import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { resolveTargetGroupIds, createBatchedSchedules } from "@/lib/facebook-schedule-create"
import { describeBatchPlan } from "@/lib/facebook-limits"
import { isPositionActiveForFacebook, pauseFacebookPublishingForPositions } from "@/lib/facebook-publish-board"

const headers = { "Cache-Control": "private, no-store" }

const baseSchema = z.object({
  postId: z.string().uuid(),
  groupIds: z.array(z.string().uuid()).min(1).optional(),
  groupTemplateId: z.string().uuid().optional(),
  type: z.enum(["ONCE", "RECURRING"]),
  scheduledAt: z.string().datetime().optional(),
  recurrenceRule: z
    .object({
      frequency: z.enum(["DAILY", "WEEKLY"]),
      time: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
      daysOfWeek: z.array(z.number().int().min(0).max(6)).optional(),
      timezone: z.string().optional(),
    })
    .optional(),
})

function serialize(schedule: { groupIds: string; recurrenceRule: string | null; [key: string]: unknown }) {
  return {
    ...schedule,
    groupIds: JSON.parse(schedule.groupIds),
    recurrenceRule: schedule.recurrenceRule ? JSON.parse(schedule.recurrenceRule) : null,
  }
}

export async function GET() {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  const schedules = await prisma.facebookSchedule.findMany({
    where: { post: { createdById: authorization.user.id } },
    include: { post: { select: { id: true, label: true, originalContent: true } } },
    orderBy: { nextRunAt: "asc" },
  })
  return NextResponse.json({ schedules: schedules.map(serialize) }, { headers })
}

export async function POST(request: NextRequest) {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-schedules:${authorization.user.id}`, 20, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי תזמונים נוצרו - נסה שוב מאוחר יותר" }, { status: 429, headers })
  }

  try {
    const parsed = baseSchema.safeParse(await request.json())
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
    if (data.type === "ONCE" && !data.scheduledAt) {
      return NextResponse.json({ error: "חובה תאריך/שעה לתזמון חד-פעמי" }, { status: 400, headers })
    }
    if (data.type === "RECURRING" && !data.recurrenceRule) {
      return NextResponse.json({ error: "חובה חוק חזרה לתזמון מחזורי" }, { status: 400, headers })
    }
    if (data.type === "RECURRING" && data.recurrenceRule?.frequency === "WEEKLY" && !data.recurrenceRule.daysOfWeek?.length) {
      return NextResponse.json({ error: "חובה לבחור ימים בשבוע לתזמון מחזורי שבועי" }, { status: 400, headers })
    }

    const post = await prisma.facebookPost.findFirst({ where: { id: data.postId, createdById: authorization.user.id } })
    if (!post) return NextResponse.json({ error: "פוסט לא נמצא" }, { status: 404, headers })

    if (post.positionId && !(await isPositionActiveForFacebook(post.positionId))) {
      await pauseFacebookPublishingForPositions([post.positionId]).catch(() => {})
      return NextResponse.json(
        { error: "המשרה עברה לאופליין ולא ניתן לתזמן פרסום עבורה בקבוצות פייסבוק" },
        { status: 409, headers }
      )
    }

    const resolved = await resolveTargetGroupIds(authorization.user.id, { groupIds: data.groupIds, groupTemplateId: data.groupTemplateId })
    if ("error" in resolved) return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers })

    // פיצול אוטומטי לבאצ'ים של עד 15 קבוצות + פיזור בזמן בכפוף ל-120/יום - ראה facebook-schedule-create.ts
    const { schedules, batches } = await createBatchedSchedules({
      postId: data.postId,
      groupIds: resolved.groupIds,
      groupTemplateId: data.groupTemplateId,
      type: data.type,
      scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : undefined,
      recurrenceRule: data.recurrenceRule,
    })

    return NextResponse.json({
      schedule: serialize(schedules[0]),
      schedules: schedules.map(serialize),
      batchCount: batches.length,
      groupCount: resolved.groupIds.length,
      message: describeBatchPlan(batches),
    }, { status: 201, headers })
  } catch {
    console.error("[facebook-schedules] Create failed")
    return NextResponse.json({ error: "יצירת התזמון נכשלה" }, { status: 500, headers })
  }
}
