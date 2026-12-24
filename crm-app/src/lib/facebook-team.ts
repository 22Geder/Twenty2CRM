// שכבת השרת של לוח החלוקה היומי (facebook-team-plan.ts): טעינת נתונים, חלוקה, עדכון תוצאות ודיווח חסימה.

import { prisma } from "@/lib/prisma"
import { israelDayKey, type PolicyLog } from "@/lib/facebook-policy"
import { loadPublishHistory, isShabbatApproved, alertFacebookProblem } from "@/lib/facebook-publish-history"
import {
  planTeamDay, historyToPolicyLog, pickTeamGroup, pickTeamContent, cityOfJob, REGION_LABEL,
  type TeamHistory, type TeamJob, type TeamGroup, type TeamStatus, type TeamWorker, type ContactType,
} from "@/lib/facebook-team-plan"

const HISTORY_DAYS = 30
const PENALTY_STATUSES: TeamStatus[] = ["POST_REMOVED", "GROUP_BLOCKED", "GROUP_BANNED"]

export const teamDay = (date: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(date)

type TaskRow = NonNullable<Awaited<ReturnType<typeof prisma.facebookTeamTask.findUnique>>>

function taskToHistory(t: TaskRow): TeamHistory {
  const status = t.status as TeamStatus
  return {
    groupKey: t.groupKey, status, jobKey: t.positionId, workerId: t.workerId, content: t.content,
    comments: t.comments, inquiries: t.inquiries,
    at: PENALTY_STATUSES.includes(status) ? t.updatedAt : (t.publishedAt ?? t.slotAt),
  }
}

async function loadJobs(ids?: string[]): Promise<TeamJob[]> {
  const rows = await prisma.position.findMany({
    where: { active: true, closedAt: null, ...(ids ? { id: { in: ids } } : {}) },
    select: {
      id: true, title: true, description: true, location: true, salaryRange: true, employmentType: true, workHours: true,
      benefits: true, transportation: true, createdAt: true, updatedAt: true, employer: { select: { name: true } },
    },
  })
  return rows.map(({ id, employer, ...rest }) => ({ ...rest, positionId: id, employerName: employer.name }))
}

/** כל קבוצות הדרושים מכל החשבונות, פעם אחת לכל קבוצה בפייסבוק */
async function loadGroups(): Promise<TeamGroup[]> {
  const rows = await prisma.facebookGroup.findMany({
    where: { active: true, isJobRelated: true },
    select: { facebookGroupId: true, name: true, url: true, city: true, category: true, memberCount: true, isJobRelated: true },
  })
  const byKey = new Map<string, TeamGroup>()
  for (const g of rows) {
    const existing = byKey.get(g.facebookGroupId)
    if (!existing || (!existing.city && g.city)) byKey.set(g.facebookGroupId, { key: g.facebookGroupId, ...g })
  }
  return [...byKey.values()]
}

async function loadHistory(now: Date): Promise<TeamHistory[]> {
  const since = new Date(now.getTime() - HISTORY_DAYS * 24 * 60 * 60 * 1000)
  const [tasks, logs, accounts] = await Promise.all([
    prisma.facebookTeamTask.findMany({ where: { OR: [{ slotAt: { gte: since } }, { status: "GROUP_BANNED" }] } }),
    prisma.facebookPublishLog.findMany({
      where: { status: "SUCCESS", createdAt: { gte: since } },
      select: { createdAt: true, content: true, postId: true, post: { select: { positionId: true } }, group: { select: { facebookGroupId: true, accountId: true } } },
    }),
    prisma.facebookAccount.findMany({ select: { id: true, connectedById: true } }),
  ])
  const ownerOf = new Map(accounts.map((a) => [a.id, a.connectedById]))
  const automatic: TeamHistory[] = logs.map((l) => ({
    groupKey: l.group.facebookGroupId, status: "PUBLISHED", at: l.createdAt, jobKey: l.post.positionId ?? l.postId,
    workerId: ownerOf.get(l.group.accountId) ?? null, content: l.content, comments: null, inquiries: null,
  }))
  return [...tasks.map(taskToHistory), ...automatic]
}

/** יומן החסימות של עובד: מה שדיווח בלוח, ואם הוא בעל חשבון מחובר - גם יומן הפרסום של החשבון */
async function blockLogsFor(workerId: string, history: TeamHistory[], now: Date): Promise<PolicyLog[]> {
  const own = history.filter((h) => h.workerId === workerId && !["PLANNED", "SKIPPED", "NOT_MEMBER", "GROUP_BANNED"].includes(h.status)).map(historyToPolicyLog)
  const accounts = await prisma.facebookAccount.findMany({ where: { connectedById: workerId }, select: { id: true } })
  const fromAccounts = await Promise.all(accounts.map((a) => loadPublishHistory(a.id, now)))
  return [...own, ...fromAccounts.flat()]
}

export async function generateTeamDay(workerIds: string[], perWorker: number, now: Date = new Date()) {
  const day = teamDay(now)
  const users = await prisma.user.findMany({ where: { id: { in: workerIds }, active: true }, select: { id: true, name: true } })
  if (users.length === 0) return { error: "לא נבחרו עובדים פעילים" as const }

  const shabbatApproved = await isShabbatApproved(now)
  const [jobs, groups, fullHistory] = await Promise.all([loadJobs(), loadGroups(), loadHistory(now)])
  // חלוקה מחדש: משימות שעוד לא בוצעו מסומנות כמוחלפות ולא תופסות קבוצות
  const history = fullHistory.filter((h) => !(h.status === "PLANNED" && israelDayKey(h.at) === israelDayKey(now)))
  const workers: TeamWorker[] = await Promise.all(users.map(async (u) => ({ id: u.id, name: u.name, blockLogs: await blockLogsFor(u.id, history, now) })))

  const plan = planTeamDay({ now, workers, jobs, groups, history, perWorker, shabbatApproved })
  if (plan.tasks.length === 0 && plan.unavailable.length === 0) return { error: "אין חלוקה היום: שבת או חג, או שחלון הפרסום (07:00-21:00) נגמר" as const }

  await prisma.$transaction([
    prisma.facebookTeamTask.updateMany({ where: { day, status: "PLANNED" }, data: { status: "SKIPPED", note: "REPLANNED" } }),
    prisma.facebookTeamTask.createMany({ data: plan.tasks.map((t) => ({ ...t, day })) }),
  ])

  const nameOf = new Map(users.map((u) => [u.id, u.name]))
  const reason = { BLOCKED: "בעצירה אחרי חסימה", DONE_TODAY: "מילא את המכסה היום", NO_SLOT: "לא נשאר זמן היום" }
  return {
    created: plan.tasks.length,
    unavailable: plan.unavailable.map((u) => `${nameOf.get(u.workerId)}: ${reason[u.reason]}`),
    regions: Object.entries(plan.regions).map(([id, r]) => `${nameOf.get(id)}: ${REGION_LABEL[r]}`),
  }
}

export async function listTeamTasks(day: string, workerId?: string) {
  // משימות שהוחלפו בחלוקה מחדש לא מוצגות (סינון בקוד: NOT ב-SQL היה מעלים גם דילוגים בלי הערה)
  const all = await prisma.facebookTeamTask.findMany({
    where: { day, ...(workerId ? { workerId } : {}) },
    orderBy: [{ slotAt: "asc" }],
  })
  const tasks = all.filter((t) => !(t.status === "SKIPPED" && t.note === "REPLANNED"))
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(tasks.map((t) => t.workerId))] } }, select: { id: true, name: true } })
  const nameOf = new Map(users.map((u) => [u.id, u.name]))
  return tasks.map((t) => ({ ...t, workerName: nameOf.get(t.workerId) ?? "" }))
}

export type TeamTaskPatch = {
  status?: TeamStatus; postUrl?: string | null; comments?: number | null; inquiries?: number | null; suitable?: number | null; note?: string | null
}

export async function updateTeamTask(task: TaskRow, patch: TeamTaskPatch, workerName: string, now: Date = new Date()) {
  const becomesPublished = patch.status === "PUBLISHED" && !task.publishedAt
  const becomesBlocked = patch.status === "ACCOUNT_BLOCKED" && task.status !== "ACCOUNT_BLOCKED"
  const penalty = patch.status && PENALTY_STATUSES.includes(patch.status)
  const updated = await prisma.facebookTeamTask.update({
    where: { id: task.id },
    data: {
      ...patch,
      ...(becomesPublished || becomesBlocked || (penalty && !task.publishedAt) ? { publishedAt: now } : {}),
      ...(patch.status === "PLANNED" ? { publishedAt: null } : {}),
    },
  })

  if (becomesBlocked) {
    await prisma.facebookTeamTask.updateMany({ where: { workerId: task.workerId, day: task.day, status: "PLANNED" }, data: { status: "SKIPPED", note: "ACCOUNT_BLOCKED" } })
    const before = await prisma.facebookTeamTask.findMany({
      where: { workerId: task.workerId, day: task.day, status: "PUBLISHED" },
      orderBy: { publishedAt: "asc" },
      select: { publishedAt: true, groupName: true, positionTitle: true },
    })
    const time = (d: Date | null) => (d ? d.toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" }) : "")
    await alertFacebookProblem(
      `${workerName} נחסם בפייסבוק`,
      [
        `${workerName} דיווח על חסימה ב-${time(now)}. לא יקבל משימות 48 שעות, ואז חוזר עם 5 ביום.`,
        `מה פייסבוק כתב: ${patch.note || "לא צוין"}`,
        `מה פורסם לפני (${before.length}):`,
        ...before.map((t) => `• ${time(t.publishedAt)} | ${t.positionTitle} | ${t.groupName}`),
        "לבקש מהעובד צילום מסך של ההודעה.",
      ].join("\n")
    )
  }
  return updated
}

/** העובד לא חבר בקבוצה: מסמנים, ויוצרים משימה חלופית לאותה משרה בקבוצה אחרת */
export async function replaceTeamGroup(task: TaskRow, now: Date = new Date()) {
  await prisma.facebookTeamTask.update({ where: { id: task.id }, data: { status: "NOT_MEMBER" } })
  const [jobs, groups, history] = await Promise.all([loadJobs([task.positionId]), loadGroups(), loadHistory(now)])
  const job = jobs[0]
  if (!job) return null
  const group = pickTeamGroup(job, task.workerId, { groups, history, now, rng: Math.random })
  if (!group) return null
  const todays = history.filter((h) => h.content && israelDayKey(h.at) === israelDayKey(now) && h.content !== task.content).map((h) => h.content!)
  const text = pickTeamContent(job, task.contactType as ContactType, todays, Math.random) ?? { content: task.content, variant: task.variant }
  return prisma.facebookTeamTask.create({
    data: {
      day: task.day, slotAt: task.slotAt, workerId: task.workerId, groupKey: group.key, groupName: group.name, groupUrl: group.url,
      positionId: task.positionId, positionTitle: task.positionTitle, city: cityOfJob(job), content: text.content, variant: text.variant,
      imageTemplate: task.imageTemplate, contactType: task.contactType,
    },
  })
}
