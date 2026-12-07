import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { getAccountContextForUser } from "@/lib/facebook-accounts"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { publishPositions } from "@/lib/facebook-publish-board"
import { MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, BATCH_STAGGER_MINUTES } from "@/lib/facebook-limits"

const headers = { "Cache-Control": "private, no-store" }

const recurrenceSchema = z.object({
  frequency: z.enum(["DAILY", "WEEKLY"]),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  timezone: z.string().max(64).optional(),
})

const requestSchema = z.object({
  positionIds: z.array(z.string().uuid()).min(1).max(200),
  mode: z.enum(["NOW", "ONCE", "RECURRING"]),
  scheduledAt: z.string().datetime().optional(),
  recurrenceRule: recurrenceSchema.optional(),
}).superRefine((data, ctx) => {
  if (data.mode === "ONCE" && !data.scheduledAt) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "scheduledAt required", path: ["scheduledAt"] })
  if (data.mode === "RECURRING") {
    if (!data.recurrenceRule) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "recurrenceRule required", path: ["recurrenceRule"] })
    else if (data.recurrenceRule.frequency === "WEEKLY" && !data.recurrenceRule.daysOfWeek) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "daysOfWeek required", path: ["recurrenceRule", "daysOfWeek"] })
    }
  }
})

// פרסום/תזמון של כמה משרות בבת אחת מתוך לוח הפרסום. תכנון גלובלי: עד 15 קבוצות לפוסט, עד 120 ביום על כל המשרות יחד.
export async function POST(request: NextRequest) {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-board-publish:${authorization.user.id}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות פרסום - נסה שוב בעוד שעה" }, { status: 429, headers })
  }

  try {
    const parsed = requestSchema.safeParse(await request.json())
    if (!parsed.success) return NextResponse.json({ error: "נתונים לא תקינים" }, { status: 400, headers })
    const data = parsed.data

    const accountContext = await getAccountContextForUser(authorization.user.id)

    const account = accountContext ? await prisma.facebookAccount.findUnique({ where: { id: accountContext.accountId }, select: { status: true } }) : null
    if (!account || account.status !== "CONNECTED") {
      return NextResponse.json({ error: "אין חשבון פייסבוק מחובר" }, { status: 400, headers })
    }

    if (data.mode === "ONCE" && new Date(data.scheduledAt!).getTime() < Date.now() - 60 * 1000) {
      return NextResponse.json({ error: "מועד התזמון כבר עבר" }, { status: 400, headers })
    }

    const result = await publishPositions(authorization.user.id, {
      positionIds: data.positionIds,
      mode: data.mode,
      scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : undefined,
      recurrenceRule: data.recurrenceRule,
    })
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status, headers })

    const parts = [`${result.scheduledPositions} משרות נכנסו לתור - ${result.groupCount} קבוצות ב-${result.scheduleCount} פוסטים (עד ${MAX_GROUPS_PER_POST} קבוצות בכל אחד, מרווחי ${BATCH_STAGGER_MINUTES} דק')`]
    if (result.estimatedDays > 1) parts.push(`יתפרסו על פני ${result.estimatedDays} ימים (תקרה: ${MAX_POSTS_PER_DAY} פרסומים ביום)`)
    if (result.skippedNoGroups.length > 0) parts.push(`${result.skippedNoGroups.length} משרות דולגו - אין להן קבוצות יעד`)

    return NextResponse.json({ ...result, message: parts.join(". ") }, { status: 201, headers })
  } catch {
    console.error("[facebook-board-publish] Failed")
    return NextResponse.json({ error: "הבקשה נכשלה" }, { status: 500, headers })
  }
}
