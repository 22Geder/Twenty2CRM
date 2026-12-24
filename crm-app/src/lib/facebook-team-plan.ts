// חלוקה יומית של פרסום ידני בין העובדים (כללי 24.12.2026): לכל עובד חלון שעות, אזור, משרות וקבוצות משלו,
// ולכל משימה טקסט, תמונה וצורת קשר שונים. טהור - ניתן לבדיקה.

import { getIsraelParts, israelWallTimeToDate } from "./israel-time"
import { getDistanceKm } from "./israel-distance"
import { PUBLISH_WINDOW_START_HOUR, PUBLISH_WINDOW_END_HOUR } from "./facebook-limits"
import { blockState, restrictedDayReason, groupIneligibleReason, isTooSimilar, scoreGroup, israelDayKey, GAP_MIN_MINUTES, GAP_MAX_MINUTES, GROUP_PENALTY_DAYS, type PolicyLog } from "./facebook-policy"
import { selectGroupsForPosition, type BoardGroupInput } from "./facebook-publish-board-core"
import { detectGroupCategory, type GroupCategoryId } from "./facebook-group-category"
import { detectIsraeliCityInText } from "./facebook-city-match"
import { buildJobPostVariant, variantCandidates, variantKey } from "./facebook-post-variants"
import { pickImageTemplate, type ImageTemplate } from "./facebook-post-image"

export const DEFAULT_PER_WORKER = 8
export const MAX_PER_WORKER = 12
export const MAX_SAME_JOB_PER_DAY = 5
const DAY_MS = 24 * 60 * 60 * 1000
const CLOSED_TITLE = /סגורים?\s*(?:כרגע)?\.?\s*$|כרגע\s+סגור|לא רלוונטי/

export type ContactType = "phone" | "whatsapp" | "link" | "comments"
const CONTACT_INDEX: Record<ContactType, number> = { phone: 0, whatsapp: 1, link: 2, comments: 3 }
// קישור לכל היותר פעם ב-6 פוסטים (קבוצות רבות אוסרות קישורים)
const CONTACT_CYCLE: ContactType[] = ["phone", "comments", "whatsapp", "phone", "comments", "link"]

export type Region = "south" | "center" | "north"
export const REGION_LABEL: Record<Region, string> = { south: "דרום", center: "מרכז", north: "צפון" }
const REGION_ANCHORS: Record<Region, string[]> = {
  south: ["באר שבע", "אשדוד", "אשקלון", "קריית גת"],
  center: ["תל אביב", "ראשון לציון", "ירושלים", "נתניה", "חדרה", "מודיעין"],
  north: ["חיפה", "עפולה", "נצרת", "נהריה", "קריית שמונה"],
}

export function regionOfCity(city: string | null | undefined): Region | null {
  if (!city) return null
  let best: { region: Region; km: number } | null = null
  for (const region of Object.keys(REGION_ANCHORS) as Region[]) {
    for (const anchor of REGION_ANCHORS[region]) {
      const km = getDistanceKm(city, anchor)
      if (km !== null && (!best || km < best.km)) best = { region, km }
    }
  }
  return best?.region ?? null
}

export type TeamJob = {
  positionId: string; title: string; description: string | null; location: string | null; salaryRange: string | null
  employmentType: string | null; workHours: string | null; benefits: string | null; transportation: string | null
  employerName: string; createdAt: Date; updatedAt: Date | null
}

/** key = מזהה הקבוצה בפייסבוק - כך שקבוצה אחת נספרת פעם אחת גם אם כמה חשבונות חברים בה */
export type TeamGroup = { key: string; name: string; url: string; city: string | null; category: string | null; memberCount: number | null; isJobRelated: boolean }

export type TeamStatus = "PLANNED" | "PUBLISHED" | "SKIPPED" | "NOT_MEMBER" | "POST_REMOVED" | "GROUP_BLOCKED" | "GROUP_BANNED" | "ACCOUNT_BLOCKED"

export type TeamHistory = {
  groupKey: string; status: TeamStatus; at: Date; jobKey: string; workerId: string | null
  content: string | null; comments: number | null; inquiries: number | null; imageTemplate?: string | null
}

export type TeamWorker = { id: string; name: string; blockLogs: PolicyLog[] }

export type PlannedTask = {
  workerId: string; slotAt: Date; groupKey: string; groupName: string; groupUrl: string; positionId: string; positionTitle: string
  city: string | null; content: string; variant: string; imageTemplate: ImageTemplate | null; contactType: ContactType
}

export type PlanInput = {
  now: Date; workers: TeamWorker[]; jobs: TeamJob[]; groups: TeamGroup[]; history: TeamHistory[]
  perWorker?: number; rng?: () => number; shabbatApproved?: boolean
}

export type PlanResult = { tasks: PlannedTask[]; unavailable: { workerId: string; reason: "BLOCKED" | "DONE_TODAY" | "NO_SLOT" }[]; regions: Record<string, Region> }

export function historyToPolicyLog(h: TeamHistory): PolicyLog {
  const error: Partial<Record<TeamStatus, string>> = { POST_REMOVED: "GROUP_REMOVED", GROUP_BLOCKED: "GROUP_BLOCKED", GROUP_BANNED: "GROUP_BANNED", ACCOUNT_BLOCKED: "ACCOUNT_RESTRICTED" }
  const status = h.status === "SKIPPED" || h.status === "NOT_MEMBER" ? "SKIPPED" : h.status === "ACCOUNT_BLOCKED" ? "FAILED" : "SUCCESS"
  return { status, errorMessage: error[h.status] ?? null, createdAt: h.at, groupId: h.groupKey, jobKey: h.jobKey }
}

/** קבוצה שפרסמנו בה לפני שבועיים ויותר, ומאז ועד היום אף פוסט בה לא הביא תגובה או פנייה */
function silentGroups(history: TeamHistory[], now: Date): Set<string> {
  const published = history.filter((h) => h.status === "PUBLISHED" && h.comments !== null)
  const byGroup = new Map<string, TeamHistory[]>()
  for (const h of published) byGroup.set(h.groupKey, [...(byGroup.get(h.groupKey) ?? []), h])
  const cutoff = now.getTime() - GROUP_PENALTY_DAYS * DAY_MS
  return new Set(
    [...byGroup.entries()]
      .filter(([, list]) => list.some((h) => h.at.getTime() <= cutoff) && list.some((h) => h.at.getTime() > cutoff) && list.every((h) => !h.comments && !h.inquiries))
      .map(([key]) => key)
  )
}

export function categoryOfJob(job: Pick<TeamJob, "title" | "description">): GroupCategoryId {
  const fromTitle = detectGroupCategory(job.title)
  return fromTitle !== "GENERAL" ? fromTitle : detectGroupCategory(job.description ?? "")
}

export function cityOfJob(job: Pick<TeamJob, "location">): string | null {
  return detectIsraeliCityInText(job.location)
}

export type GroupContext = { groups: TeamGroup[]; history: TeamHistory[]; now: Date; rng: () => number }

/** קבוצה מתאימה לעיר ולתחום, שמותר לפרסם בה - אקראית מבין הטובות (לא רק הגדולות). */
export function pickTeamGroup(job: TeamJob, workerId: string, ctx: GroupContext, exclude: Set<string> = new Set()): TeamGroup | null {
  const logs = ctx.history.map(historyToPolicyLog)
  const silent = silentGroups(ctx.history, ctx.now)
  const notMember = new Set(ctx.history.filter((h) => h.status === "NOT_MEMBER" && h.workerId === workerId).map((h) => h.groupKey))
  const byKey = new Map(ctx.groups.map((g) => [g.key, g]))
  const inputs: BoardGroupInput[] = ctx.groups.map((g) => ({ id: g.key, name: g.name, city: g.city, isJobRelated: g.isJobRelated, category: g.category, active: true, memberCount: g.memberCount }))
  const relevant = selectGroupsForPosition(inputs, cityOfJob(job), categoryOfJob(job), 60)
  const eligible = relevant
    .filter((g) => !exclude.has(g.id) && !silent.has(g.id) && !notMember.has(g.id) && !groupIneligibleReason(g.id, job.positionId, logs, ctx.now))
    .sort((a, b) => scoreGroup(b, logs) - scoreGroup(a, logs))
    .slice(0, 8)
  if (eligible.length === 0) return null
  return byKey.get(eligible[Math.floor(ctx.rng() * eligible.length) % eligible.length].id) ?? null
}

export type ContentResult = { content: string; variant: string }

/** נוסח עם צורת הקשר המבוקשת ששונה מספיק מכל מה שפורסם או מתוכנן היום. */
export function pickTeamContent(job: TeamJob, contact: ContactType, todays: string[], rng: () => number): ContentResult | null {
  const fields = { ...job, employerName: job.employerName }
  for (const candidate of variantCandidates(rng)) {
    if (candidate.contact !== CONTACT_INDEX[contact]) continue
    const content = buildJobPostVariant(fields, candidate)
    if (!isTooSimilar(content, todays)) return { content, variant: variantKey(candidate) }
  }
  return null
}

/** סוף חלון הפרסום של היום: 21:00, ובערב שבת/חג 15:00 */
function dayEndHour(now: Date): number {
  const p = getIsraelParts(now)
  return restrictedDayReason(israelWallTimeToDate(p.year, p.month, p.day, 15, 30)) ? 15 : PUBLISH_WINDOW_END_HOUR
}

export function planTeamDay(input: PlanInput): PlanResult {
  const { now, workers, jobs, groups } = input
  const rng = input.rng ?? Math.random
  const perWorker = Math.min(Math.max(1, input.perWorker ?? DEFAULT_PER_WORKER), MAX_PER_WORKER)
  const result: PlanResult = { tasks: [], unavailable: [], regions: {} }
  const p = getIsraelParts(now)
  const noon = israelWallTimeToDate(p.year, p.month, p.day, 10)
  if (!input.shabbatApproved && restrictedDayReason(noon)) return result

  const dayStart = israelWallTimeToDate(p.year, p.month, p.day, PUBLISH_WINDOW_START_HOUR)
  const end = israelWallTimeToDate(p.year, p.month, p.day, input.shabbatApproved ? PUBLISH_WINDOW_END_HOUR : dayEndHour(now))
  const start = new Date(Math.max(dayStart.getTime(), now.getTime()))
  const today = israelDayKey(now)
  const history = [...input.history]

  // מכסה לכל עובד: עצירת 48 שעות / עלייה הדרגתית, פחות מה שכבר פורסם היום
  const quotas = new Map<string, number>()
  for (const w of workers) {
    const state = blockState(w.blockLogs, now, perWorker)
    const done = history.filter((h) => h.workerId === w.id && h.status === "PUBLISHED" && israelDayKey(h.at) === today).length
    if (state.stoppedUntil) result.unavailable.push({ workerId: w.id, reason: "BLOCKED" })
    else if (state.dailyLimit - done <= 0) result.unavailable.push({ workerId: w.id, reason: "DONE_TODAY" })
    else quotas.set(w.id, state.dailyLimit - done)
  }

  const rotation = p.day % Math.max(1, workers.length)
  const active = [...workers.slice(rotation), ...workers.slice(0, rotation)].filter((w) => quotas.has(w.id))
  if (active.length === 0 || end <= start) return result
  if (active.length >= 3) {
    const regions: Region[] = ["south", "center", "north"]
    active.forEach((w, i) => (result.regions[w.id] = regions[(i + p.day) % 3]))
  }

  const windowMs = (end.getTime() - start.getTime()) / active.length
  const minute = 60_000
  const slots = active.map((w, i) => {
    const from = start.getTime() + i * windowMs
    const to = from + windowMs
    const list: Date[] = []
    let t = from + (5 + Math.floor(rng() * 20)) * minute
    while (t < to && list.length < quotas.get(w.id)!) {
      list.push(new Date(Math.floor(t / minute) * minute))
      t += (GAP_MIN_MINUTES + Math.floor(rng() * (GAP_MAX_MINUTES - GAP_MIN_MINUTES + 1))) * minute
    }
    if (list.length === 0) result.unavailable.push({ workerId: w.id, reason: "NO_SLOT" })
    return { worker: w, list }
  })

  const fresh = (j: TeamJob) => Math.max(j.createdAt.getTime(), j.updatedAt?.getTime() ?? 0)
  const recentUse = new Map<string, number>()
  for (const h of history) {
    if (h.status === "PUBLISHED" && now.getTime() - h.at.getTime() < 3 * DAY_MS) recentUse.set(h.jobKey, (recentUse.get(h.jobKey) ?? 0) + 1)
  }
  // משרה חדשה קודם; מה שפורסם בימים האחרונים יורד לסוף
  const ordered = jobs.filter((j) => !CLOSED_TITLE.test(j.title)).sort((a, b) => (recentUse.get(a.positionId) ?? 0) - (recentUse.get(b.positionId) ?? 0) || fresh(b) - fresh(a))
  const owner = new Map<string, string>()
  const uses = new Map<string, number>()
  for (const h of history) if (h.workerId && israelDayKey(h.at) === today && h.status !== "SKIPPED" && h.status !== "NOT_MEMBER") {
    owner.set(h.jobKey, h.workerId)
    uses.set(h.jobKey, (uses.get(h.jobKey) ?? 0) + 1)
  }
  const yesterday = israelDayKey(new Date(now.getTime() - DAY_MS))
  const heldYesterday = new Set(history.filter((h) => israelDayKey(h.at) === yesterday && h.workerId).map((h) => `${h.workerId}:${h.jobKey}`))

  const todaysContent = history.filter((h) => israelDayKey(h.at) === today && h.content && h.status !== "SKIPPED").map((h) => h.content!)
  const lastImage = new Map<string, string>()

  const rounds = Math.max(...slots.map((s) => s.list.length))
  for (let round = 0; round < rounds; round++) {
    for (const [index, { worker, list }] of slots.entries()) {
      const slotAt = list[round]
      if (!slotAt) continue
      const region = result.regions[worker.id]
      const contact = CONTACT_CYCLE[(round + index) % CONTACT_CYCLE.length]
      const ctx: GroupContext = { groups, history, now: slotAt, rng }
      const usable = (job: TeamJob, strict: boolean) => {
        const holder = owner.get(job.positionId)
        if (holder && holder !== worker.id) return false
        if ((uses.get(job.positionId) ?? 0) >= (strict ? 1 : MAX_SAME_JOB_PER_DAY)) return false
        if (strict && heldYesterday.has(`${worker.id}:${job.positionId}`)) return false
        if (region && regionOfCity(cityOfJob(job)) !== region) return false
        return true
      }
      let task: PlannedTask | null = null
      for (const strict of [true, false]) {
        for (const job of ordered) {
          if (!usable(job, strict)) continue
          const group = pickTeamGroup(job, worker.id, ctx)
          if (!group) continue
          const text = pickTeamContent(job, contact, todaysContent, rng)
          if (!text) continue
          // כל פוסט רביעי של עובד - בלי תמונה
          const imageTemplate = round % 4 === 3 ? null : pickImageTemplate([lastImage.get(worker.id)], rng)
          task = {
            workerId: worker.id, slotAt, groupKey: group.key, groupName: group.name, groupUrl: group.url,
            positionId: job.positionId, positionTitle: job.title, city: cityOfJob(job),
            content: text.content, variant: text.variant, imageTemplate, contactType: contact,
          }
          break
        }
        if (task) break
      }
      if (!task) continue
      result.tasks.push(task)
      owner.set(task.positionId, worker.id)
      uses.set(task.positionId, (uses.get(task.positionId) ?? 0) + 1)
      todaysContent.push(task.content)
      if (task.imageTemplate) lastImage.set(worker.id, task.imageTemplate)
      history.push({ groupKey: task.groupKey, status: "PLANNED", at: slotAt, jobKey: task.positionId, workerId: worker.id, content: task.content, comments: null, inquiries: null })
    }
  }
  return result
}
