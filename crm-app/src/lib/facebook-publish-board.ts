// לוח פרסום לפי מעסיק/משרה - שכבת השרת (Prisma): טעינת הלוח, הכנת פוסט מוכן לכל משרה, ופרסום/תזמון של כמה
// משרות יחד בתכנון גלובלי אחד (עד 15 קבוצות לפוסט, עד 120 פרסומים ביום על פני *כל* המשרות - facebook-limits.ts).
// הליבה הטהורה (מיון, בחירת קבוצות, מצב פרסום) נמצאת ב-facebook-publish-board-core.ts.

import { prisma } from "@/lib/prisma"
import { computeNextRunAt, type RecurrenceRule } from "@/lib/facebook-schedule"
import { planMultiPostBatches, BATCH_STAGGER_MINUTES, type PlannedMultiBatch } from "@/lib/facebook-limits"
import { remainingQuotaToday, shiftTime } from "@/lib/facebook-schedule-create"
import { generateJobPostContent } from "@/lib/facebook-job-post"
import { detectIsraeliCityInText } from "@/lib/facebook-city-match"
import { computeBoard, type Board, type BoardGroupInput, type BoardPostInput, type BoardPositionInput } from "@/lib/facebook-publish-board-core"

const positionSelect = {
  id: true, title: true, description: true, location: true, createdAt: true,
  salaryRange: true, employmentType: true, workHours: true, benefits: true, transportation: true,
  contactName: true, contactEmail: true,
  employer: { select: { id: true, name: true } },
  recruiter: { select: { id: true, name: true } },
} as const

const groupSelect = { id: true, name: true, city: true, isJobRelated: true, category: true, active: true, imageUrl: true, memberCount: true } as const

const postSelect = {
  id: true, positionId: true, originalContent: true, enhancedContent: true, useEnhanced: true, status: true, suggestedGroupIds: true,
  schedules: { select: { id: true, active: true, status: true, nextRunAt: true, type: true } },
  publishLogs: { select: { status: true, completedAt: true, createdAt: true, groupId: true } },
} as const

type PositionRow = BoardPositionInput & {
  salaryRange: string | null; employmentType: string | null; workHours: string | null; benefits: string | null
  transportation: string | null; contactName: string | null; contactEmail: string | null
}

async function loadBoardInputs(userId: string, positionIds?: string[]) {
  const [positions, groups, posts] = await Promise.all([
    prisma.position.findMany({
      where: { active: true, ...(positionIds ? { id: { in: positionIds } } : {}) },
      select: positionSelect,
      orderBy: { createdAt: "asc" },
    }),
    prisma.facebookGroup.findMany({ where: { active: true }, select: groupSelect }),
    prisma.facebookPost.findMany({
      where: { createdById: userId, source: "AUTO_POSITION", positionId: positionIds ? { in: positionIds } : { not: null } },
      select: postSelect,
      orderBy: { createdAt: "desc" },
    }),
  ])
  return { positions: positions as PositionRow[], groups: groups as BoardGroupInput[], posts: posts as BoardPostInput[] }
}

export async function buildBoard(userId: string): Promise<Board> {
  const { positions, groups, posts } = await loadBoardInputs(userId)
  return computeBoard(positions, groups, posts)
}

function buildContent(position: PositionRow): string {
  return generateJobPostContent({ ...position, employerName: position.employer.name })
}

/** יוצר (או מחזיר) את הפוסט המוכן של משרה. תוכן שכבר נערך ידנית נשמר - לא נדרס. */
export async function ensureReadyPost(userId: string, position: PositionRow): Promise<{ id: string }> {
  const existing = await prisma.facebookPost.findFirst({
    where: { createdById: userId, source: "AUTO_POSITION", positionId: position.id },
    select: { id: true },
    orderBy: { createdAt: "desc" },
  })
  if (existing) return existing
  const city = detectIsraeliCityInText(position.location)
  return prisma.facebookPost.create({
    data: {
      label: city ? `${position.title} · ${city}` : position.title,
      originalContent: buildContent(position),
      status: "DRAFT",
      source: "AUTO_POSITION",
      positionId: position.id,
      targetCity: city,
      createdById: userId,
    },
    select: { id: true },
  })
}

/** עריכת הפוסט המוכן של משרה: תוכן ו/או קבוצות יעד ידניות (מערך ריק = חזרה לבחירה אוטומטית). */
export async function updateReadyPost(
  userId: string,
  positionId: string,
  patch: { content?: string; groupIds?: string[] | null; resetContent?: boolean }
): Promise<{ ok: true } | { error: string; status: number }> {
  const position = await prisma.position.findFirst({ where: { id: positionId, active: true }, select: positionSelect })
  if (!position) return { error: "משרה לא נמצאה", status: 404 }
  const post = await ensureReadyPost(userId, position as PositionRow)

  const data: { originalContent?: string; suggestedGroupIds?: string | null; enhancedContent?: string | null; useEnhanced?: boolean } = {}
  if (patch.resetContent) {
    data.originalContent = buildContent(position as PositionRow)
    data.enhancedContent = null
    data.useEnhanced = false
  } else if (typeof patch.content === "string") {
    data.originalContent = patch.content
    data.useEnhanced = false
  }
  if (patch.groupIds !== undefined) {
    if (!patch.groupIds || patch.groupIds.length === 0) data.suggestedGroupIds = null
    else {
      const valid = await prisma.facebookGroup.findMany({ where: { id: { in: patch.groupIds }, active: true }, select: { id: true } })
      data.suggestedGroupIds = JSON.stringify(valid.map((g) => g.id))
    }
  }
  if (Object.keys(data).length > 0) await prisma.facebookPost.update({ where: { id: post.id }, data })
  return { ok: true }
}

export type PublishPositionsInput = {
  positionIds: string[]
  mode: "NOW" | "ONCE" | "RECURRING"
  scheduledAt?: Date
  recurrenceRule?: RecurrenceRule
}

export type PublishPositionsResult = {
  scheduledPositions: number
  skippedNoGroups: { positionId: string; title: string }[]
  scheduleCount: number
  groupCount: number
  estimatedDays: number
  firstRunAt: string | null
}

/**
 * מפרסם/מתזמן כמה משרות בבת אחת. כל המשרות נכנסות לתכנון גלובלי אחד (planMultiPostBatches) כך שתקרת
 * 120 פרסומים/יום נשמרת גם כשמאשרים 30 משרות יחד - העודף נדחה אוטומטית לימים הבאים.
 */
export async function publishPositions(userId: string, input: PublishPositionsInput): Promise<PublishPositionsResult | { error: string; status: number }> {
  const uniqueIds = [...new Set(input.positionIds)]
  const { positions, groups, posts } = await loadBoardInputs(userId, uniqueIds)
  if (positions.length === 0) return { error: "לא נמצאו משרות פעילות", status: 404 }

  const board = computeBoard(positions, groups, posts)
  const positionById = new Map(positions.map((p) => [p.id, p]))

  const jobs: { postId: string; groupIds: string[]; positionId: string }[] = []
  const skippedNoGroups: { positionId: string; title: string }[] = []
  // שומרים על סדר הלוח (טרם פורסם קודם) - כך משרות שעוד לא פורסמו יוצאות ראשונות כשהמכסה מוגבלת
  for (const employer of board.employers) {
    for (const entry of employer.positions) {
      if (!uniqueIds.includes(entry.positionId)) continue
      if (entry.groups.length === 0) {
        skippedNoGroups.push({ positionId: entry.positionId, title: entry.title })
        continue
      }
      const post = await ensureReadyPost(userId, positionById.get(entry.positionId)!)
      jobs.push({ postId: post.id, groupIds: entry.groups.map((g) => g.id), positionId: entry.positionId })
    }
  }
  if (jobs.length === 0) return { error: "לאף אחת מהמשרות שנבחרו אין קבוצות יעד מתאימות", status: 400 }

  const startAt = input.mode === "ONCE" ? (input.scheduledAt ?? new Date()) : new Date()
  const startsNow = startAt.getTime() - Date.now() < 60 * 1000
  const remainingToday = startsNow ? await remainingQuotaToday() : undefined
  const batches: PlannedMultiBatch[] = planMultiPostBatches(jobs, startAt, remainingToday)

  const created = await prisma.$transaction([
    ...batches.map((batch) => {
      if (input.mode === "RECURRING") {
        const rule: RecurrenceRule = { ...input.recurrenceRule!, time: shiftTime(input.recurrenceRule!.time, batch.batchIndex * BATCH_STAGGER_MINUTES) }
        return prisma.facebookSchedule.create({
          data: { postId: batch.postId, groupIds: JSON.stringify(batch.groupIds), type: "RECURRING", recurrenceRule: JSON.stringify(rule), nextRunAt: computeNextRunAt(rule) },
          select: { id: true, nextRunAt: true },
        })
      }
      return prisma.facebookSchedule.create({
        data: { postId: batch.postId, groupIds: JSON.stringify(batch.groupIds), type: "ONCE", scheduledAt: batch.nextRunAt, nextRunAt: batch.nextRunAt },
        select: { id: true, nextRunAt: true },
      })
    }),
    prisma.facebookPost.updateMany({ where: { id: { in: jobs.map((j) => j.postId) } }, data: { status: "SCHEDULED" } }),
  ])

  const schedules = created.slice(0, batches.length) as { id: string; nextRunAt: Date }[]
  const firstRun = schedules.reduce<Date | null>((min, s) => (!min || s.nextRunAt < min ? s.nextRunAt : min), null)
  return {
    scheduledPositions: jobs.length,
    skippedNoGroups,
    scheduleCount: batches.length,
    groupCount: batches.reduce((sum, b) => sum + b.groupIds.length, 0),
    estimatedDays: new Set(batches.map((b) => b.dayIndex)).size,
    firstRunAt: firstRun ? firstRun.toISOString() : null,
  }
}
