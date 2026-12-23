// לוח פרסום לפי מעסיק/משרה - שכבת השרת (Prisma): טעינת הלוח, הכנת פוסט מוכן לכל משרה, ופרסום/תזמון של כמה
// משרות יחד בתכנון גלובלי אחד. כללי הקצב והחסימה נאכפים בקרון (facebook-policy.ts).
// הליבה הטהורה (מיון, בחירת קבוצות, מצב פרסום) נמצאת ב-facebook-publish-board-core.ts.

import { prisma } from "@/lib/prisma"
import { computeNextRunAt, type RecurrenceRule } from "@/lib/facebook-schedule"
import { planMultiPostBatches, BATCH_STAGGER_MINUTES, type PlannedMultiBatch } from "@/lib/facebook-limits"
import { remainingQuotaToday, shiftTime } from "@/lib/facebook-schedule-create"
import { generateJobPostContent } from "@/lib/facebook-job-post"
import { CLIENT_POST_SOURCE, CLIENT_POST_LABEL, CLIENT_POST_EARLIEST_HOUR, CLIENT_POST_GROUP_COOLDOWN_DAYS, generateClientPostContent, selectGroupsForClientPost } from "@/lib/facebook-client-post"
import { getIsraelParts, startOfIsraelDay } from "@/lib/israel-time"
import { getAccountContext, getAccountContextForUser, publishGroupWhere } from "@/lib/facebook-accounts"
import { detectIsraeliCityInText } from "@/lib/facebook-city-match"
import { groupIneligibleReason, type PolicyLog } from "@/lib/facebook-policy"
import { computeBoard, listAutopilotPairs, type Board, type BoardGroupInput, type BoardPostInput, type BoardPositionInput } from "@/lib/facebook-publish-board-core"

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
    // עריכה ידנית נשמרת גם כ"גרסה נבחרת" - כדי שהקרון לא יחליף אותה בנוסחים אוטומטיים
    data.originalContent = patch.content
    data.enhancedContent = patch.content
    data.useEnhanced = true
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
 * מפרסם/מתזמן כמה משרות בבת אחת. כל המשרות נכנסות לתכנון גלובלי אחד (planMultiPostBatches) כך שהתקרה
 * היומית נשמרת גם כשמאשרים 30 משרות יחד; הקרון מוציא אותן אחת-אחת לפי כללי הקצב.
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

/** פוסט גיוס הלקוחות: פעם ביום (מ-09:00), לקבוצה אחת שלא קיבלה אותו בשבוע האחרון ומותרת לפי הכללים. */
async function clientPostPairIfDue(userId: string, accountId: string, logs: PolicyLog[], now: Date): Promise<{ postId: string; groupId: string } | null> {
  if (getIsraelParts(now).hour < CLIENT_POST_EARLIEST_HOUR) return null
  const post = await ensureClientPost(userId)
  const dayStart = startOfIsraelDay(now)
  if (logs.some((l) => l.jobKey === post.id && l.createdAt >= dayStart && l.status !== "SKIPPED")) return null

  const account = await getAccountContext(accountId)
  const groupScope = account ? await publishGroupWhere(account) : {}
  const cooldownStart = now.getTime() - CLIENT_POST_GROUP_COOLDOWN_DAYS * 24 * 60 * 60 * 1000
  const recent = logs.filter((l) => l.jobKey === post.id && l.status === "SUCCESS" && l.createdAt.getTime() >= cooldownStart).map((l) => l.groupId)
  const groups = await prisma.facebookGroup.findMany({ where: { active: true, isJobRelated: true, ...groupScope }, select: { id: true, active: true, isJobRelated: true, memberCount: true } })
  const target = selectGroupsForClientPost(groups, recent, groups.length).find((g) => !groupIneligibleReason(g.id, post.id, logs, now))
  return target ? { postId: post.id, groupId: target.id } : null
}

export type AutopilotPair =
  | { kind: "client"; postId: string; groupId: string; title: string }
  | { kind: "job"; positionId: string; groupId: string; title: string }

/**
 * מועמדים לטייס האוטומטי, לפי סדר עדיפות: פוסט הלקוחות (אם הגיע זמנו), ואז (משרה, קבוצה) - משרות חדשות/מעודכנות קודם.
 * הקרון בוחר את הראשון שיש לו נוסח שונה מספיק מכל מה שפורסם היום.
 */
export async function listAutopilotPostCandidates(
  userId: string,
  accountId: string,
  logs: PolicyLog[],
  now: Date,
  republishAfterDays: number
): Promise<AutopilotPair[]> {
  await pauseLegacyAutopilotBacklog().catch(() => ({ pausedSchedules: 0, revertedPosts: 0 }))
  await pauseStalePositionFacebookSchedules().catch(() => ({ pausedSchedules: 0 }))

  const client = await clientPostPairIfDue(userId, accountId, logs, now)
  const board = await buildBoard(userId, accountId)
  const jobs: AutopilotPair[] = listAutopilotPairs(board, logs, { now, republishAfterDays }).map(({ position, groupId }) => ({
    kind: "job", positionId: position.positionId, groupId, title: position.title,
  }))
  return client ? [{ kind: "client", title: CLIENT_POST_LABEL, ...client }, ...jobs] : jobs
}

/** פוסט מוכן של משרה פעילה (נוצר אם אין) - לשימוש הקרון. */
export async function ensureReadyPostById(userId: string, positionId: string): Promise<{ id: string } | null> {
  const position = await prisma.position.findFirst({ where: { id: positionId, active: true, closedAt: null }, select: positionSelect })
  return position ? ensureReadyPost(userId, position as PositionRow) : null
}
// נקודת מעבר למדיניות הפרסום המעודכנת: תזמונים אוטומטיים חד-פעמיים ישנים שנערמו בפקק לפני מועד זה מושהים
// אוטומטית (QUEUE_RESET) כדי שהמשרות החדשות/המעודכנות יפורסמו ראשונות. תזמונים ידניים ומחזוריים לא מושפעים.
export const AUTOPILOT_QUEUE_CUTOVER_ISO = "2026-12-23T11:00:00.000Z"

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

