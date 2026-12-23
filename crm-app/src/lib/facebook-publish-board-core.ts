// לוח פרסום לפי מעסיק/משרה - הליבה הטהורה (ללא Prisma), בטוחה לייבוא גם ברכיבי client ולבדיקות יחידה.
// העיקרון: כל משרה פעילה "יודעת" לבד לאילו קבוצות היא שייכת (לפי העיר שזוהתה ב-location + תחום העיסוק),
// מה פורסם ממנה ומתי - והמגייס רק מאשר. מה שטרם פורסם צף למעלה, מה שפורסם שוקע למטה.

import { detectIsraeliCityInText, matchGroupsToCity } from "./facebook-city-match"
import { detectGroupCategory, type GroupCategoryId } from "./facebook-group-category"
import { MAX_GROUPS_PER_POST } from "./facebook-limits"
import { groupIneligibleReason, scoreGroup, type PolicyLog } from "./facebook-policy"

export type BoardGroupInput = {
  id: string
  name: string
  city: string | null
  isJobRelated: boolean
  category: string | null
  active: boolean
  imageUrl?: string | null
  memberCount?: number | null
}

export type BoardPositionInput = {
  id: string
  title: string
  description: string | null
  location: string | null
  createdAt: Date
  updatedAt?: Date | null
  employer: { id: string; name: string }
  recruiter?: { id: string; name: string | null } | null
}

export type BoardPostInput = {
  id: string
  positionId: string | null
  originalContent: string
  enhancedContent: string | null
  useEnhanced: boolean
  status: string
  suggestedGroupIds: string | null
  schedules: { id: string; active: boolean; status: string; nextRunAt: Date; type: string }[]
  publishLogs: { status: string; completedAt: Date | null; createdAt: Date; groupId: string }[]
}

export type PositionPublishState = "NEVER" | "IN_PROGRESS" | "PUBLISHED" | "NO_GROUPS"

export type BoardGroupRef = { id: string; name: string; city: string | null; imageUrl: string | null; memberCount: number | null }

export type BoardPosition = {
  positionId: string
  postId: string | null
  title: string
  location: string | null
  city: string | null
  category: GroupCategoryId
  recruiterName: string | null
  createdAt: string
  updatedAt?: string
  content: string | null
  groups: BoardGroupRef[]
  groupsOverridden: boolean
  state: PositionPublishState
  successCount: number
  failedCount: number
  lastPublishedAt: string | null
  nextRunAt: string | null
  hasRecurring: boolean
}

export type BoardEmployer = {
  employerId: string
  employerName: string
  unpublishedCount: number
  positions: BoardPosition[]
}

export type BoardSummary = {
  totalPositions: number
  unpublished: number
  inProgress: number
  published: number
  noGroups: number
  publishedThisWeek: number
}

export type Board = { summary: BoardSummary; employers: BoardEmployer[] }

export function parseGroupIds(json: string | null | undefined): string[] | null {
  if (!json) return null
  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : null
  } catch {
    return null
  }
}

// כששני המאגרים קיימים (עיר + תחום) - כל אחד מקבל לפחות כמה מקומות, כדי שהפוסט באמת ישלב את שניהם
const MIN_GROUPS_PER_POOL = 3

// הגדולה ביותר קודם; קבוצה שמספר החברים שלה עדיין לא ידוע (null/0) בסוף. מיון יציב - שומר על הסדר המקורי בשוויון.
function byMembersDesc(a: BoardGroupInput, b: BoardGroupInput): number {
  return (b.memberCount || 0) - (a.memberCount || 0)
}

/**
 * בחירת קבוצות יעד אוטומטית למשרה (כלל הלקוח 06.12.2026): רק `limit` (10) הקבוצות עם **הכי הרבה חברים**,
 * מתוך שילוב של שני מאגרים רלוונטיים בלבד:
 *   1. קבוצות הדרושים הפעילות של עיר המשרה (משרה בלוד -> קבוצות "דרושים לוד").
 *   2. קבוצות ארציות (ללא עיר) מאותו תחום עיסוק (משרת מכירות -> קבוצות "דרושים מכירות").
 * כששני המאגרים קיימים - כל אחד מיוצג (לפחות MIN_GROUPS_PER_POOL), והיתר מתמלא לפי מספר חברים.
 * לא מנחשים עיר ולא בוחרים קבוצות לא-רלוונטיות.
 */
export function selectGroupsForPosition(groups: BoardGroupInput[], city: string | null, category: GroupCategoryId, limit: number = MAX_GROUPS_PER_POST): BoardGroupInput[] {
  const active = groups.filter((g) => g.active && g.isJobRelated)
  const exactIds = new Set(matchGroupsToCity(active, city).exact)
  const cityPool = active.filter((g) => exactIds.has(g.id)).sort(byMembersDesc)
  const fieldPool = category === "GENERAL" ? [] : active.filter((g) => !g.city && g.category === category && !exactIds.has(g.id)).sort(byMembersDesc)

  const all = [...cityPool, ...fieldPool].sort(byMembersDesc)
  if (all.length <= limit || cityPool.length === 0 || fieldPool.length === 0) return all.slice(0, limit)

  const reserve = Math.min(MIN_GROUPS_PER_POOL, Math.floor(limit / 2))
  const pickedIds = new Set([...cityPool.slice(0, reserve), ...fieldPool.slice(0, reserve)].map((g) => g.id))
  for (const g of all) {
    if (pickedIds.size >= limit) break
    pickedIds.add(g.id)
  }
  return all.filter((g) => pickedIds.has(g.id))
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

function toRef(g: BoardGroupInput): BoardGroupRef {
  return { id: g.id, name: g.name, city: g.city, imageUrl: g.imageUrl ?? null, memberCount: g.memberCount ?? null }
}

function freshnessIso(p: Pick<BoardPosition, "createdAt" | "updatedAt">): string {
  return p.updatedAt && p.updatedAt > p.createdAt ? p.updatedAt : p.createdAt
}

export function computeBoard(positions: BoardPositionInput[], groups: BoardGroupInput[], posts: BoardPostInput[], now: Date = new Date()): Board {
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const postByPosition = new Map<string, BoardPostInput>()
  for (const post of posts) {
    if (!post.positionId) continue
    const existing = postByPosition.get(post.positionId)
    if (!existing) postByPosition.set(post.positionId, post)
  }

  const summary: BoardSummary = { totalPositions: 0, unpublished: 0, inProgress: 0, published: 0, noGroups: 0, publishedThisWeek: 0 }
  const employerMap = new Map<string, BoardEmployer>()

  for (const position of positions) {
    const city = detectIsraeliCityInText(position.location)
    // הכותרת קובעת את התחום; התיאור משמש רק כשהכותרת כללית (תיאור עשוי להזכיר תחומים אחרים)
    const titleCategory = detectGroupCategory(position.title)
    const category = titleCategory !== "GENERAL" ? titleCategory : detectGroupCategory(position.description ?? "")
    const post = postByPosition.get(position.id) ?? null

    const overrideIds = parseGroupIds(post?.suggestedGroupIds)
    let groupsOverridden = false
    let targetGroups: BoardGroupInput[]
    if (overrideIds && overrideIds.length > 0) {
      targetGroups = overrideIds.map((id) => groupById.get(id)).filter((g): g is BoardGroupInput => Boolean(g && g.active))
      groupsOverridden = true
    } else {
      targetGroups = selectGroupsForPosition(groups, city, category)
    }

    const logs = post?.publishLogs ?? []
    const successLogs = logs.filter((l) => l.status === "SUCCESS")
    const failedCount = logs.filter((l) => l.status === "FAILED").length
    const lastPublished = successLogs.reduce<Date | null>((max, l) => {
      const t = l.completedAt ?? l.createdAt
      return !max || t > max ? t : max
    }, null)
    const liveSchedules = (post?.schedules ?? []).filter((s) => s.active && (s.status === "PENDING" || s.status === "RUNNING"))
    const nextRun = liveSchedules.reduce<Date | null>((min, s) => (!min || s.nextRunAt < min ? s.nextRunAt : min), null)
    const hasRecurring = liveSchedules.some((s) => s.type === "RECURRING")

    let state: PositionPublishState
    if (targetGroups.length === 0) state = "NO_GROUPS"
    else if (liveSchedules.length > 0 && successLogs.length === 0) state = "IN_PROGRESS"
    else if (successLogs.length > 0) state = "PUBLISHED"
    else state = "NEVER"

    const content = post ? (post.useEnhanced && post.enhancedContent ? post.enhancedContent : post.originalContent) : null

    const boardPosition: BoardPosition = {
      positionId: position.id,
      postId: post?.id ?? null,
      title: position.title,
      location: position.location,
      city,
      category,
      recruiterName: position.recruiter?.name ?? null,
      createdAt: position.createdAt.toISOString(),
      ...(position.updatedAt ? { updatedAt: position.updatedAt.toISOString() } : {}),
      content,
      groups: targetGroups.map(toRef),
      groupsOverridden,
      state,
      successCount: successLogs.length,
      failedCount,
      lastPublishedAt: lastPublished ? lastPublished.toISOString() : null,
      nextRunAt: nextRun ? nextRun.toISOString() : null,
      hasRecurring,
    }

    summary.totalPositions++
    if (state === "NEVER") summary.unpublished++
    else if (state === "IN_PROGRESS") summary.inProgress++
    else if (state === "PUBLISHED") summary.published++
    else summary.noGroups++
    if (lastPublished && now.getTime() - lastPublished.getTime() <= WEEK_MS) summary.publishedThisWeek++

    let employer = employerMap.get(position.employer.id)
    if (!employer) {
      employer = { employerId: position.employer.id, employerName: position.employer.name, unpublishedCount: 0, positions: [] }
      employerMap.set(position.employer.id, employer)
    }
    if (state === "NEVER") employer.unpublishedCount++
    employer.positions.push(boardPosition)
  }

  // סדר בתוך מעסיק: טרם פורסם (**החדשה ביותר קודם** - משרה חדשה תמיד צפה למעלה) -> פורסם (הכי ישן קודם - "מגיע לו" שוב)
  // -> בתהליך -> בלי קבוצות
  const stateRank: Record<PositionPublishState, number> = { NEVER: 0, PUBLISHED: 1, IN_PROGRESS: 2, NO_GROUPS: 3 }
  const employers = [...employerMap.values()]
  for (const employer of employers) {
    employer.positions.sort((a, b) => {
      const rank = stateRank[a.state] - stateRank[b.state]
      if (rank !== 0) return rank
      if (a.state === "PUBLISHED") return (a.lastPublishedAt ?? "").localeCompare(b.lastPublishedAt ?? "")
      return freshnessIso(b).localeCompare(freshnessIso(a))
    })
  }
  // מעסיקים: מי שיש לו משרה חדשה/מעודכנת שטרם פורסמה - ראשון; אח"כ לפי כמות טרם-פורסם; אח"כ שם
  const newestUnpublished = (e: BoardEmployer) =>
    e.positions.reduce((max, p) => {
      if (p.state !== "NEVER") return max
      const f = freshnessIso(p)
      return f > max ? f : max
    }, "")
  employers.sort((a, b) => {
    const newest = newestUnpublished(b).localeCompare(newestUnpublished(a))
    if (newest !== 0) return newest
    if (b.unpublishedCount !== a.unpublishedCount) return b.unpublishedCount - a.unpublishedCount
    return a.employerName.localeCompare(b.employerName, "he")
  })

  return { summary, employers }
}

export type AutopilotOptions = {
  now?: Date
  /** אחרי כמה ימים מותר לפרסם שוב משרה שכבר פורסמה (ברירת מחדל 3) */
  republishAfterDays?: number
  /** כמה משרות להחזיר לכל היותר (ברירת מחדל 1 - משרה אחת לכל תקתוק של הקרון) */
  maxPositions?: number
}

/**
 * בחירת המשרות הבאות לטייס האוטומטי, מתוך הלוח:
 * 1. משרות שטרם פורסמו - החדשה ביותר קודם (משרה חדשה שעולה למערכת מתפרסמת ראשונה).
 * 2. אחר כך משרות שפורסמו - מי שפורסם הכי מזמן קודם, ורק אם עברו לפחות republishAfterDays ימים.
 * משרות בלי קבוצות רלוונטיות או עם תזמון חי (ידני/אוטומטי) מדולגות - לא מכפילים פרסום.
 */
export function pickAutopilotCandidates(board: Board, options: AutopilotOptions = {}): BoardPosition[] {
  const now = options.now ?? new Date()
  const republishAfterMs = (options.republishAfterDays ?? 3) * 24 * 60 * 60 * 1000
  const maxPositions = options.maxPositions ?? 1

  const all = board.employers.flatMap((e) => e.positions)
  const fresh = all
    .filter((p) => p.state === "NEVER" && p.groups.length > 0 && !p.nextRunAt)
    .sort((a, b) => freshnessIso(b).localeCompare(freshnessIso(a)))
  const eligiblePublished = all.filter(
    (p) => p.state === "PUBLISHED" && p.groups.length > 0 && !p.nextRunAt && p.lastPublishedAt !== null && now.getTime() - new Date(p.lastPublishedAt).getTime() >= republishAfterMs
  )
  // משרות שעודכנו מאז הפרסום האחרון שלהן מקבלות עדיפות לפני משרות ישנות שלא השתנו
  const updatedSincePublish = eligiblePublished
    .filter((p) => Boolean(p.updatedAt && p.lastPublishedAt && p.updatedAt > p.lastPublishedAt))
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
  const updatedIds = new Set(updatedSincePublish.map((p) => p.positionId))
  const due = eligiblePublished
    .filter((p) => !updatedIds.has(p.positionId))
    .sort((a, b) => (a.lastPublishedAt ?? "").localeCompare(b.lastPublishedAt ?? ""))

  return [...fresh, ...updatedSincePublish, ...due].slice(0, maxPositions)
}

/**
 * זוגות (משרה, קבוצה) לטייס האוטומטי, לפי עדיפות המשרות: לכל משרה הקבוצה המותרת עם הניקוד הגבוה.
 * קבוצות אסורות (פוסט היום / 72 שעות / מחיקה / חסימה / איסור) מסוננות - ראה facebook-policy.ts.
 */
export function listAutopilotPairs(board: Board, logs: PolicyLog[], options: AutopilotOptions = {}): { position: BoardPosition; groupId: string }[] {
  const now = options.now ?? new Date()
  return pickAutopilotCandidates(board, { ...options, now, maxPositions: options.maxPositions ?? 30 }).flatMap((position) => {
    const best = position.groups
      .filter((g) => !groupIneligibleReason(g.id, position.positionId, logs, now))
      .sort((a, b) => scoreGroup(b, logs) - scoreGroup(a, logs))[0]
    return best ? [{ position, groupId: best.id }] : []
  })
}
export const BOARD_STATE_LABEL: Record<PositionPublishState, string> = {
  NEVER: "טרם פורסם",
  IN_PROGRESS: "בתהליך פרסום",
  PUBLISHED: "פורסם",
  NO_GROUPS: "אין קבוצות מתאימות",
}
