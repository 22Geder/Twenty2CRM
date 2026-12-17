// יצירת תזמוני פרסום עם פיצול אוטומטי לבאצ'ים - שכבה משותפת ל-/api/facebook/schedules ול-/api/facebook/publish-now.
// כל פוסט יוצא לעד MAX_GROUPS_PER_POST קבוצות; רשימה ארוכה יותר מפוצלת אוטומטית לכמה תזמונים (schedule לכל באצ'),
// מפוזרים על ציר הזמן ובכפוף לתקרה היומית (facebook-limits.ts). המשתמש בוחר "הכל" - המערכת מסדרת את השאר.

import { prisma } from "@/lib/prisma"
import { getAccountContext, getAccountContextForUser, accountDailyLimit } from "@/lib/facebook-accounts"
import { computeNextRunAt, type RecurrenceRule } from "@/lib/facebook-schedule"
import { planBatchSchedules, dailyLimitForDate, BATCH_STAGGER_MINUTES, type PlannedBatch } from "@/lib/facebook-limits"

export type TargetSelection = { groupIds?: string[]; groupTemplateId?: string }

export async function resolveTargetGroupIds(userId: string, selection: TargetSelection): Promise<{ groupIds: string[] } | { error: string; status: number }> {
  if (!selection.groupIds && !selection.groupTemplateId) return { error: "יש לבחור קבוצות או תבנית קבוצות", status: 400 }
  if (selection.groupIds && selection.groupTemplateId) return { error: "יש לבחור קבוצות ידנית *או* תבנית, לא שניהם", status: 400 }

  let groupIds: string[]
  if (selection.groupTemplateId) {
    const template = await prisma.facebookGroupTemplate.findFirst({
      where: { id: selection.groupTemplateId, createdById: userId },
      include: { groups: { select: { id: true, active: true } } },
    })
    if (!template) return { error: "תבנית קבוצות לא נמצאה", status: 404 }
    groupIds = template.groups.filter((g) => g.active).map((g) => g.id)
  } else {
    const activeGroups = await prisma.facebookGroup.findMany({
      where: { id: { in: selection.groupIds! }, active: true },
      select: { id: true },
    })
    groupIds = activeGroups.map((g) => g.id)
  }
  // רק קבוצות של חשבון הפייסבוק שהמשתמש עובד מולו - חשבון אחד לא יכול לפרסם בקבוצות של חשבון אחר
  const account = await getAccountContextForUser(userId)
  if (account && groupIds.length > 0) {
    const own = await prisma.facebookGroup.findMany({ where: { id: { in: groupIds }, accountId: account.accountId }, select: { id: true } })
    const ownIds = new Set(own.map((g) => g.id))
    groupIds = groupIds.filter((id) => ownIds.has(id))
  }
  if (groupIds.length === 0) return { error: "אין קבוצות פעילות לפרסום", status: 400 }
  return { groupIds }
}

/** המכסה שנותרה היום לחשבון הפייסבוק שהמשתמש עובד מולו (או לחשבון מפורש `accountId`, ובלי שניהם - החשבון הראשי). */
export async function remainingQuotaToday(userId?: string | null, accountId?: string | null): Promise<number> {
  const context = accountId ? await getAccountContext(accountId) : userId ? await getAccountContextForUser(userId) : await getAccountContext()
  const [account, settings] = await Promise.all([
    prisma.facebookAccount.findFirst({
      where: context ? { id: context.accountId } : undefined,
      select: { publishesToday: true, publishCounterDate: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.facebookModuleSettings.findFirst({ select: { dailyPublishLimit: true } }),
  ])
  const dailyLimit = context ? accountDailyLimit(context, settings?.dailyPublishLimit) : dailyLimitForDate(new Date(), settings?.dailyPublishLimit)
  const today = new Date().toDateString()
  const countsToday = account?.publishCounterDate && new Date(account.publishCounterDate).toDateString() === today
  const publishesToday = countsToday ? account!.publishesToday : 0
  return Math.max(0, dailyLimit - publishesToday)
}
// מזיז "HH:mm" קדימה ב-offsetMinutes (מתגלגל בתוך היממה) - לפיזור באצ'ים של תזמון מחזורי.
export function shiftTime(time: string, offsetMinutes: number): string {
  const [h, m] = time.split(":").map(Number)
  const total = (h * 60 + m + offsetMinutes) % (24 * 60)
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
}

export type CreateSchedulesInput = {
  postId: string
  groupIds: string[]
  groupTemplateId?: string
  type: "ONCE" | "RECURRING"
  scheduledAt?: Date
  recurrenceRule?: RecurrenceRule
}

export async function createBatchedSchedules(input: CreateSchedulesInput) {
  const startAt = input.type === "ONCE" ? (input.scheduledAt ?? new Date()) : new Date()
  const startsNow = startAt.getTime() - Date.now() < 60 * 1000
  // רק כשמתחילים עכשיו המכסה שכבר נוצלה היום רלוונטית - תזמון עתידי מתחיל יום "נקי"
  const owner = startsNow ? await prisma.facebookPost.findUnique({ where: { id: input.postId }, select: { createdById: true } }) : null
  const remainingToday = startsNow ? await remainingQuotaToday(owner?.createdById) : undefined
  const batches: PlannedBatch[] = planBatchSchedules(input.groupIds, startAt, remainingToday)

  const created = await prisma.$transaction(
    batches.map((batch) => {
      if (input.type === "RECURRING") {
        const rule: RecurrenceRule = { ...input.recurrenceRule!, time: shiftTime(input.recurrenceRule!.time, batch.batchIndex * BATCH_STAGGER_MINUTES) }
        return prisma.facebookSchedule.create({
          data: {
            postId: input.postId,
            groupIds: JSON.stringify(batch.groupIds),
            groupTemplateId: input.groupTemplateId,
            type: "RECURRING",
            recurrenceRule: JSON.stringify(rule),
            nextRunAt: computeNextRunAt(rule),
          },
        })
      }
      return prisma.facebookSchedule.create({
        data: {
          postId: input.postId,
          groupIds: JSON.stringify(batch.groupIds),
          groupTemplateId: input.groupTemplateId,
          type: "ONCE",
          scheduledAt: batch.nextRunAt,
          nextRunAt: batch.nextRunAt,
        },
      })
    })
  )

  await prisma.facebookPost.update({ where: { id: input.postId }, data: { status: "SCHEDULED" } })
  return { schedules: created, batches }
}
