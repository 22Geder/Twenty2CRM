// לוח פרסום לפי מעסיק/משרה - שכבת השרת (Prisma): טעינת הלוח, הכנת פוסט מוכן לכל משרה, ופרסום/תזמון של כמה
// משרות יחד בתכנון גלובלי אחד (עד 10 קבוצות לפוסט, עד 120 פרסומים ביום על פני *כל* המשרות - facebook-limits.ts).
// הליבה הטהורה (מיון, בחירת קבוצות, מצב פרסום) נמצאת ב-facebook-publish-board-core.ts.

import { prisma } from "@/lib/prisma"
import { computeNextRunAt, type RecurrenceRule } from "@/lib/facebook-schedule"
import { planMultiPostBatches, BATCH_STAGGER_MINUTES, isWithinPublishWindow, autopilotNextSlotAt, type PlannedMultiBatch } from "@/lib/facebook-limits"
import { remainingQuotaToday, shiftTime } from "@/lib/facebook-schedule-create"
import { generateJobPostContent } from "@/lib/facebook-job-post"
import { CLIENT_POST_SOURCE, CLIENT_POST_LABEL, CLIENT_POST_EARLIEST_HOUR, CLIENT_POST_GROUP_COOLDOWN_DAYS, generateClientPostContent, selectGroupsForClientPost } from "@/lib/facebook-client-post"
import { getIsraelParts, startOfIsraelDay } from "@/lib/israel-time"
import { getAccountContext, getAccountContextForUser, publishGroupWhere } from "@/lib/facebook-accounts"
import { detectIsraeliCityInText } from "@/lib/facebook-city-match"
import { computeBoard, pickAutopilotCandidates, type Board, type BoardGroupInput, type BoardPostInput, type BoardPositionInput } from "@/lib/facebook-publish-board-core"

const positionSelect = {
  id: true, title: true, description: true, location: true, createdAt: true, updatedAt: true,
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

async function loadBoardInputs(userId: string, positionIds?: string[], explicitAccountId?: string) {
  // קבוצות היעד = הקבוצות של החשבון המפורש (מהקרון) או של המשתמש (ריבוי חשבונות - facebook-accounts.ts)
  const account = explicitAccountId ? await getAccountContext(explicitAccountId) : await getAccountContextForUser(userId)
  const groupScope = account ? await publishGroupWhere(account) : {}
  const [positions, groups, posts] = await Promise.all([
    prisma.position.findMany({
      where: { active: true, closedAt: null, ...(positionIds ? { id: { in: positionIds } } : {}) },
      select: positionSelect,
      orderBy: { createdAt: "asc" },
    }),
    prisma.facebookGroup.findMany({ where: { active: true, ...groupScope }, select: groupSelect }),
    prisma.facebookPost.findMany({
      where: { createdById: userId, source: "AUTO_POSITION", positionId: positionIds ? { in: positionIds } : { not: null } },
      select: postSelect,
      orderBy: { createdAt: "desc" },
    }),
  ])
  return { positions: positions as PositionRow[], groups: groups as BoardGroupInput[], posts: posts as BoardPostInput[] }
}

/**
 * בודק האם משרה פעילה ופתוחה לפרסום בקבוצות פייסבוק.
 * פוסט ידני חופשי (ללא positionId) מותר תמיד; פוסט המקושר למשרה חייב שהמשרה תהיה active=true ו-closedAt=null.
 */
export async function isPositionActiveForFacebook(positionId: string | null | undefined): Promise<boolean> {
  const cleanId = positionId?.trim()
  if (!cleanId) return true
  const pos = await prisma.position.findUnique({
    where: { id: cleanId },
    select: { active: true, closedAt: true },
  })
  return Boolean(pos && pos.active && pos.closedAt === null)
}

/**
 * עוצר מיד כל תזמון פרסום חי בפייסבוק המקושר למשרות שעברו לאופליין/נמחקו,
 * ומחזיר פוסטים שהיו בסטטוס SCHEDULED ל-DRAFT. לא נוגע בהיסטוריית פרסומים שהושלמו.
 */
export async function pauseFacebookPublishingForPositions(
  positionIds: string[]
): Promise<{ pausedSchedules: number; revertedPosts: number }> {
  const ids = [...new Set(positionIds.map((id) => id?.trim()).filter((id): id is string => Boolean(id)))]
  if (ids.length === 0) {
    return { pausedSchedules: 0, revertedPosts: 0 }
  }

  const posts = await prisma.facebookPost.findMany({
    where: { positionId: { in: ids } },
    select: { id: true },
  })
  if (posts.length === 0) {
    return { pausedSchedules: 0, revertedPosts: 0 }
  }

  const postIds = posts.map((p) => p.id)

  const paused = await prisma.facebookSchedule.updateMany({
    where: {
      postId: { in: postIds },
      status: { notIn: ["COMPLETED", "FAILED"] },
      OR: [
        { active: true },
        { status: { in: ["PENDING", "RUNNING", "PARTIALLY_COMPLETED"] } },
      ],
    },
    data: {
      active: false,
      status: "PAUSED",
      blockedReason: "POSITION_INACTIVE",
    },
  })

  const reverted = await prisma.facebookPost.updateMany({
    where: { id: { in: postIds }, status: "SCHEDULED" },
    data: { status: "DRAFT" },
  })

  return { pausedSchedules: paused.count, revertedPosts: reverted.count }
}

/**
 * מאתר פוסטים עם תזמון חי שמשויכים למשרות שכבר אינן פעילות (או נמחקו), ומשהה אותם אוטומטית.
 */
export async function pauseStalePositionFacebookSchedules(): Promise<{ pausedSchedules: number }> {
  const livePosts = await prisma.facebookPost.findMany({
    where: {
      positionId: { not: null },
      schedules: {
        some: {
          active: true,
          status: { notIn: ["COMPLETED", "FAILED"] },
        },
      },
    },
    select: { positionId: true },
  })

  const candidatePositionIds = [
    ...new Set(livePosts.map((p) => p.positionId).filter((id): id is string => Boolean(id))),
  ]
  if (candidatePositionIds.length === 0) {
    return { pausedSchedules: 0 }
  }

  const activePositions = await prisma.position.findMany({
    where: { id: { in: candidatePositionIds }, active: true, closedAt: null },
    select: { id: true },
  })
  const activeSet = new Set(activePositions.map((p) => p.id))
  const staleIds = candidatePositionIds.filter((id) => !activeSet.has(id))
  if (staleIds.length === 0) {
    return { pausedSchedules: 0 }
  }

  const { pausedSchedules } = await pauseFacebookPublishingForPositions(staleIds)
  return { pausedSchedules }
}

export async function buildBoard(userId: string, accountId?: string): Promise<Board> {
  const { positions, groups, posts } = await loadBoardInputs(userId, undefined, accountId)
  return computeBoard(positions, groups, posts)
}

function buildContent(position: PositionRow): string {
  return generateJobPostContent({ ...position, employerName: position.employer.name })
}

// סימנים של פוסט אוטומטי ישן (לפני הסרת לינקים ושם מעסיק) שדורשים רענון אוטומטי מתבנית המשרה העדכנית
const LEGACY_POST_MARKER_RE = /(?:https?:\/\/|www\.|wa\.me\/|🏢)/i

/** יוצר (או מחזיר) את הפוסט המוכן של משרה. תוכן שנערך/שודרג נשמר; טיוטה או פוסט עם לינק/מעסיק ישן מתרעננים. */
export async function ensureReadyPost(userId: string, position: PositionRow): Promise<{ id: string }> {
  const existing = await prisma.facebookPost.findFirst({
    where: { createdById: userId, source: "AUTO_POSITION", positionId: position.id },
    select: { id: true, status: true, useEnhanced: true, originalContent: true },
    orderBy: { createdAt: "desc" },
  })
  const city = detectIsraeliCityInText(position.location)
  const freshContent = buildContent(position)
  const label = city ? `${position.title} · ${city}` : position.title
  if (existing) {
    if (
      !existing.useEnhanced &&
      (existing.status === "DRAFT" || LEGACY_POST_MARKER_RE.test(existing.originalContent ?? "")) &&
      existing.originalContent !== freshContent
    ) {
      await prisma.facebookPost.update({
        where: { id: existing.id },
        data: { label, originalContent: freshContent, targetCity: city },
      }).catch(() => {})
    }
    return { id: existing.id }
  }
  return prisma.facebookPost.create({
    data: {
      label,
      originalContent: freshContent,
      status: "DRAFT",
      source: "AUTO_POSITION",
      positionId: position.id,
      targetCity: city,
      createdById: userId,
    },
    select: { id: true },
  })
}

/**
 * בונה מחדש את התוכן של כל הפוסטים המוכנים (AUTO_POSITION) מתוך המשרה העדכנית, לפי התבנית הנוכחית.
 * משמש אחרי שינוי תבנית/כללי פרטיות - תוכן שנערך ידנית נדרס בכוונה (הכללים החדשים גוברים).
 * מבטל גרסאות AI משודרגות (עלולות להכיל פרטים שנוקו) - אפשר לשדרג שוב מהלוח.
 */
export async function regenerateAllReadyPosts(): Promise<{ updated: number; skippedNoPosition: number }> {
  const posts = await prisma.facebookPost.findMany({ where: { source: "AUTO_POSITION", positionId: { not: null } }, select: { id: true, positionId: true } })
  const positions = await prisma.position.findMany({ where: { id: { in: posts.map((p) => p.positionId!) }, active: true, closedAt: null }, select: positionSelect })
  const byId = new Map(positions.map((p) => [p.id, p as PositionRow]))
  let updated = 0
  let skippedNoPosition = 0
  for (const post of posts) {
    const position = byId.get(post.positionId!)
    if (!position) { skippedNoPosition++; continue }
    await prisma.facebookPost.update({ where: { id: post.id }, data: { originalContent: buildContent(position), enhancedContent: null, useEnhanced: false } })
    updated++
  }
  return { updated, skippedNoPosition }
}

/**
 * מסנכרן את כל המשרות הפעילות מול לוח הפרסום לקבוצות פייסבוק:
 * - לכל משרה פעילה שאין לה עדיין פוסט מוכן (AUTO_POSITION) — יוצר פוסט מוכן עם תוכן המשרה ועיר היעד.
 * - לפוסט אוטומטי קיים שעדיין בסטטוס DRAFT ולא שודרג ב-AI — מעדכן את התוכן ועיר היעד לפי פרטי המשרה העדכניים.
 * - מחזיר כמה משרות פעילות יש, כמה פוסטים נוצרו/רועננו, וכמה משרות משויכות לקבוצות דרושים פעילות.
 */
export async function syncPositionPostsWithActivePositions(userId?: string): Promise<{
  activePositions: number
  createdPosts: number
  refreshedPosts: number
  readyWithGroups: number
}> {
  const resolvedUserId =
    userId ??
    (await prisma.facebookAccount.findFirst({ select: { connectedById: true } }))?.connectedById ??
    (await prisma.user.findFirst({ where: { role: "ADMIN", active: true }, select: { id: true }, orderBy: { createdAt: "asc" } }))?.id ??
    null

  if (!resolvedUserId) {
    return { activePositions: 0, createdPosts: 0, refreshedPosts: 0, readyWithGroups: 0 }
  }

  await pauseStalePositionFacebookSchedules().catch(() => ({ pausedSchedules: 0 }))

  const { positions, groups, posts } = await loadBoardInputs(resolvedUserId)
  const postByPositionId = new Map<string, BoardPostInput>()
  for (const post of posts) {
    if (post.positionId && !postByPositionId.has(post.positionId)) {
      postByPositionId.set(post.positionId, post)
    }
  }

  let createdPosts = 0
  let refreshedPosts = 0

  for (const position of positions) {
    const city = detectIsraeliCityInText(position.location)
    const freshContent = buildContent(position)
    const label = city ? `${position.title} · ${city}` : position.title
    const existing = postByPositionId.get(position.id)

    if (!existing) {
      await prisma.facebookPost.create({
        data: {
          label,
          originalContent: freshContent,
          status: "DRAFT",
          source: "AUTO_POSITION",
          positionId: position.id,
          targetCity: city,
          createdById: resolvedUserId,
        },
      })
      createdPosts += 1
    } else if (
      !existing.useEnhanced &&
      (existing.status === "DRAFT" || LEGACY_POST_MARKER_RE.test(existing.originalContent)) &&
      existing.originalContent !== freshContent
    ) {
      await prisma.facebookPost.update({
        where: { id: existing.id },
        data: { label, originalContent: freshContent, targetCity: city },
      })
      refreshedPosts += 1
    }
  }

  const board = computeBoard(positions, groups, posts)
  const readyWithGroups = board.employers
    .flatMap((e) => e.positions)
    .filter((p) => p.groups.length > 0).length

  return {
    activePositions: positions.length,
    createdPosts,
    refreshedPosts,
    readyWithGroups,
  }
}

/** עריכת הפוסט המוכן של משרה: תוכן ו/או קבוצות יעד ידניות (מערך ריק = חזרה לבחירה אוטומטית). */
export async function updateReadyPost(
  userId: string,
  positionId: string,
  patch: { content?: string; groupIds?: string[] | null; resetContent?: boolean }
): Promise<{ ok: true } | { error: string; status: number }> {
  const position = await prisma.position.findFirst({ where: { id: positionId, active: true, closedAt: null }, select: positionSelect })
  if (!position) return { error: "משרה לא נמצאה או אינה פעילה", status: 404 }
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
      const account = await getAccountContextForUser(userId)
      const valid = await prisma.facebookGroup.findMany({ where: { id: { in: patch.groupIds }, active: true, ...(account ? { accountId: account.accountId } : {}) }, select: { id: true } })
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
export async function publishPositions(
  userId: string,
  input: PublishPositionsInput,
  accountId?: string
): Promise<PublishPositionsResult | { error: string; status: number }> {
  const uniqueIds = [...new Set(input.positionIds)]
  const { positions, groups, posts } = await loadBoardInputs(userId, uniqueIds, accountId)
  if (positions.length === 0) {
    const existingCount = await prisma.position.count({ where: { id: { in: uniqueIds } } }).catch(() => 0)
    if (existingCount > 0) {
      await pauseFacebookPublishingForPositions(uniqueIds).catch(() => {})
      return { error: "המשרה עברה לאופליין ולא ניתן לפרסם אותה בקבוצות פייסבוק", status: 409 }
    }
    return { error: "לא נמצאו משרות פעילות", status: 404 }
  }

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
  const remainingToday = startsNow ? await remainingQuotaToday(userId, accountId) : undefined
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

/** יוצר (או מחזיר) את פוסט גיוס הלקוחות הקבוע. תוכן שנערך ידנית במסך הפוסטים נשמר - לא נדרס. */
export async function ensureClientPost(userId: string): Promise<{ id: string }> {
  const existing = await prisma.facebookPost.findFirst({ where: { source: CLIENT_POST_SOURCE, createdById: userId }, select: { id: true }, orderBy: { createdAt: "asc" } })
  if (existing) return existing
  return prisma.facebookPost.create({
    data: { label: CLIENT_POST_LABEL, originalContent: generateClientPostContent(), status: "DRAFT", source: CLIENT_POST_SOURCE, createdById: userId },
    select: { id: true },
  })
}

/**
 * פוסט גיוס הלקוחות בסבב: פעם ביום (לא לפני CLIENT_POST_EARLIEST_HOUR), ל-10 קבוצות הדרושים הגדולות ביותר
 * שלא קיבלו אותו ב-CLIENT_POST_GROUP_COOLDOWN_DAYS הימים האחרונים. מחזיר null כשלא הגיע הזמן / כבר יצא היום.
 */
export async function enqueueClientPostIfDue(userId: string, now: Date = new Date(), explicitAccountId?: string): Promise<{ postId: string; groupCount: number } | null> {
  if (getIsraelParts(now).hour < CLIENT_POST_EARLIEST_HOUR) return null
  const post = await ensureClientPost(userId)
  const dayStart = startOfIsraelDay(now)
  const [live, attemptedToday] = await Promise.all([
    prisma.facebookSchedule.count({ where: { postId: post.id, active: true, status: { in: ["PENDING", "RUNNING"] } } }),
    prisma.facebookPublishLog.count({ where: { postId: post.id, createdAt: { gte: dayStart } } }),
  ])
  if (live > 0 || attemptedToday > 0) return null

  const cooldownStart = new Date(now.getTime() - CLIENT_POST_GROUP_COOLDOWN_DAYS * 24 * 60 * 60 * 1000)
  const account = explicitAccountId ? await getAccountContext(explicitAccountId) : await getAccountContextForUser(userId)
  const groupScope = account ? await publishGroupWhere(account) : {}
  const [groups, recentLogs] = await Promise.all([
    prisma.facebookGroup.findMany({ where: { active: true, isJobRelated: true, ...groupScope }, select: { id: true, active: true, isJobRelated: true, memberCount: true } }),
    prisma.facebookPublishLog.findMany({ where: { postId: post.id, status: "SUCCESS", createdAt: { gte: cooldownStart } }, select: { groupId: true } }),
  ])
  const targets = selectGroupsForClientPost(groups, recentLogs.map((l) => l.groupId))
  if (targets.length === 0) return null

  await prisma.$transaction([
    prisma.facebookSchedule.create({ data: { postId: post.id, groupIds: JSON.stringify(targets.map((g) => g.id)), type: "ONCE", scheduledAt: now, nextRunAt: now } }),
    prisma.facebookPost.update({ where: { id: post.id }, data: { status: "SCHEDULED" } }),
  ])
  return { postId: post.id, groupCount: targets.length }
}

// נקודת מעבר למדיניות הפרסום המעודכנת: תזמונים אוטומטיים חד-פעמיים ישנים שנערמו בפקק לפני מועד זה מושהים
// אוטומטית (QUEUE_RESET) כדי שהמשרות החדשות/המעודכנות יפורסמו ראשונות. תזמונים ידניים ומחזוריים לא מושפעים.
export const AUTOPILOT_QUEUE_CUTOVER_ISO = "2026-12-17T16:00:00.000Z"

export async function pauseLegacyAutopilotBacklog(
  cutoff: Date = new Date(AUTOPILOT_QUEUE_CUTOVER_ISO)
): Promise<{ pausedSchedules: number; revertedPosts: number }> {
  const staleSchedules = await prisma.facebookSchedule.findMany({
    where: {
      active: true,
      type: "ONCE",
      status: { in: ["PENDING", "RUNNING"] },
      createdAt: { lt: cutoff },
      post: { source: "AUTO_POSITION" },
    },
    select: { id: true, postId: true },
  })
  if (!staleSchedules || staleSchedules.length === 0) {
    return { pausedSchedules: 0, revertedPosts: 0 }
  }
  const scheduleIds = staleSchedules.map((s) => s.id)
  const postIds = [...new Set(staleSchedules.map((s) => s.postId))]
  const paused = await prisma.facebookSchedule.updateMany({
    where: { id: { in: scheduleIds } },
    data: { active: false, status: "PAUSED", blockedReason: "QUEUE_RESET" },
  })
  const reverted = await prisma.facebookPost.updateMany({
    where: { id: { in: postIds }, source: "AUTO_POSITION", status: "SCHEDULED" },
    data: { status: "DRAFT" },
  })
  return { pausedSchedules: paused.count, revertedPosts: reverted.count }
}

export type AutopilotRunResult =
  | { enqueued: true; positionId: string; title: string; groupCount: number; scheduleCount: number }
  | {
      enqueued: false
      reason:
        | "DISABLED"
        | "NOT_CONNECTED"
        | "NO_OWNER"
        | "QUEUE_BUSY"
        | "NO_QUOTA"
        | "PACING_COOLDOWN"
        | "NOTHING_TO_PUBLISH"
        | "OUTSIDE_PUBLISH_WINDOW"
      nextSlotAt?: string
    }

/**
 * טייס אוטומטי - נקרא מהקרון כשאין תזמון שממתין לריצה.
 * לוקח משרה אחת מהלוח (חדשה/מעודכנת קודם, אחרת זו שפורסמה הכי מזמן ועברו לפחות X ימים) ויוצר לה תזמון "עכשיו"
 * לקבוצות הרלוונטיות בלבד, במרווחים אקראיים לאורך 07:30-22:30 עד 40 פרסומים ביום (עד 5 קבוצות לפוסט).
 * עבודה ידנית תמיד קודמת: אם יש תזמון חי שממתין - הטייס לא נוגע. מחוץ לחלון 07:30-22:30 הטייס לא מתזמן כלום.
 */
export async function runAutopilot(now: Date = new Date(), options: { ignorePublishWindow?: boolean; accountId?: string } = {}): Promise<AutopilotRunResult> {
  // ignorePublishWindow: רק ל"ניסיון בדיקה" בזמן הגבלת פייסבוק (facebook-restriction.ts) - פוסט בודד גם ב-02:00
  if (!options.ignorePublishWindow && !isWithinPublishWindow(now)) return { enqueued: false, reason: "OUTSIDE_PUBLISH_WINDOW" }
  const settings = await prisma.facebookModuleSettings.findFirst()
  if (!settings || !settings.active || !settings.autopilotEnabled) return { enqueued: false, reason: "DISABLED" }

  // ריבוי חשבונות: הטייס רץ עבור חשבון מסוים (accountId מהקרון); בלי מזהה - החשבון הראשי (הוותיק ביותר).
  const account = await prisma.facebookAccount.findFirst({
    where: options.accountId ? { id: options.accountId } : undefined,
    select: { id: true, status: true, connectedById: true },
    orderBy: { createdAt: "asc" },
  })
  if (!account || account.status !== "CONNECTED") return { enqueued: false, reason: "NOT_CONNECTED" }
  const accountContext = await getAccountContext(account.id)

  const ownerId =
    account.connectedById ??
    (await prisma.user.findFirst({ where: { role: "ADMIN", active: true }, select: { id: true }, orderBy: { createdAt: "asc" } }))?.id ?? null
  if (!ownerId) return { enqueued: false, reason: "NO_OWNER" }

  await pauseLegacyAutopilotBacklog().catch(() => ({ pausedSchedules: 0, revertedPosts: 0 }))
  await pauseStalePositionFacebookSchedules().catch(() => ({ pausedSchedules: 0 }))

  // תור ידני לשעה הקרובה או תזמון אוטומטי חד-פעמי שטרם הושלם - לא מוסיפים עליו (מונע הצפת תור לימים הבאים)
  const busy = await prisma.facebookSchedule.count({
    where: {
      active: true,
      status: { in: ["PENDING", "RUNNING"] },
      post: accountContext?.postFilter ?? {},
      OR: [
        { nextRunAt: { lte: new Date(now.getTime() + 60 * 60 * 1000) } },
        { type: "ONCE", post: { source: { in: ["AUTO_POSITION", CLIENT_POST_SOURCE] } } },
      ],
    },
  })
  if (busy > 0) return { enqueued: false, reason: "QUEUE_BUSY" }

  const remaining = await remainingQuotaToday(ownerId, account.id)
  if (remaining <= 0) return { enqueued: false, reason: "NO_QUOTA" }

  // פיזור אקראי בין 07:30 ל-22:30: לא מתזמנים סבב חדש לפני שחלף המרווח האקראי מהפרסום האחרון היום
  if (!options.ignorePublishWindow) {
    const lastSuccess = await prisma.facebookPublishLog.findFirst({
      where: { status: "SUCCESS", group: { accountId: account.id } },
      orderBy: [{ completedAt: "desc" }, { createdAt: "desc" }],
      select: { completedAt: true, createdAt: true },
    })
    const lastPublishAt = lastSuccess?.completedAt ?? lastSuccess?.createdAt ?? null
    const nextSlot = autopilotNextSlotAt(now, remaining, lastPublishAt)
    if (now.getTime() < nextSlot.getTime()) {
      return { enqueued: false, reason: "PACING_COOLDOWN", nextSlotAt: nextSlot.toISOString() }
    }
  }

  // פוסט גיוס לקוחות - פעם ביום נכנס לסבב לפני המשרה הבאה
  const clientPost = await enqueueClientPostIfDue(ownerId, now, account.id)
  if (clientPost) {
    await prisma.facebookModuleSettings.update({ where: { id: settings.id }, data: { autopilotLastRunAt: now } })
    return { enqueued: true, positionId: CLIENT_POST_SOURCE, title: CLIENT_POST_LABEL, groupCount: clientPost.groupCount, scheduleCount: 1 }
  }

  const board = await buildBoard(ownerId, account.id)
  const [candidate] = pickAutopilotCandidates(board, { now, republishAfterDays: settings.autopilotRepublishAfterDays, maxPositions: 1 })
  await prisma.facebookModuleSettings.update({ where: { id: settings.id }, data: { autopilotLastRunAt: now } })
  if (!candidate) return { enqueued: false, reason: "NOTHING_TO_PUBLISH" }

  const result = await publishPositions(ownerId, { positionIds: [candidate.positionId], mode: "NOW" }, account.id)
  if ("error" in result) return { enqueued: false, reason: "NOTHING_TO_PUBLISH" }
  return { enqueued: true, positionId: candidate.positionId, title: candidate.title, groupCount: result.groupCount, scheduleCount: result.scheduleCount }
}
