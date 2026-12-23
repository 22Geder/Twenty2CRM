import { NextRequest, NextResponse } from "next/server"
import type { Browser } from "playwright"
import { timingSafeEqual } from "node:crypto"
import { unlink } from "node:fs/promises"
import { prisma } from "@/lib/prisma"
import { decryptFacebookSession } from "@/lib/facebook-session-crypto"
import { launchFacebookBrowser, createFacebookContext, publishPostToGroup, randomDelayMs, sleep, type PublishResult } from "@/lib/facebook-playwright"
import { ensureRecruiterPhoneInPost } from "@/lib/facebook-job-post"
import { CLIENT_POST_SOURCE, ensureClientPhoneInPost } from "@/lib/facebook-client-post"
import { buildJobPostVariant, variantCandidates, variantKey, cleanSpam, fieldLabel } from "@/lib/facebook-post-variants"
import { pickImageTemplate, renderPostImage } from "@/lib/facebook-post-image"
import { detectIsraeliCityInText } from "@/lib/facebook-city-match"
import { isWithinPublishWindow, nextPublishWindowStart, PUBLISH_WINDOW_LABEL, START_JITTER_MIN_SECONDS, START_JITTER_MAX_SECONDS } from "@/lib/facebook-limits"
import { blockState, restrictedDayReason, nextAllowedAt, groupIneligibleReason, isTooSimilar, israelDayKey, BLOCK_STOP_HOURS, RAMP_START } from "@/lib/facebook-policy"
import { loadPublishHistory, isShabbatApproved, alertFacebookProblem, notifyFacebookAdmins, type HistoryLog } from "@/lib/facebook-publish-history"
import { listAutopilotPostCandidates, ensureReadyPostById, isPositionActiveForFacebook, pauseFacebookPublishingForPositions, AUTOPILOT_QUEUE_CUTOVER_ISO } from "@/lib/facebook-publish-board"
import { computeNextRunAt } from "@/lib/facebook-schedule"
import { buildAccountContext, accountDailyLimit, type AccountContext } from "@/lib/facebook-accounts"

// Force Node.js runtime (not Edge) - נדרש ל-Playwright ול-Prisma.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }
// אחרי כמה כישלונות לאותה קבוצה באותו תזמון ידני מוותרים עליה (מונע לולאת ניסיונות אינסופית).
const MAX_ATTEMPTS_PER_GROUP = 2
const MAX_DUE_SCHEDULES = 30
// פוסט אוטומטי ישן שנוצר מתבנית המשרה (ולא נערך ידנית) - אפשר להחליף בנוסח אחר
const AUTO_CONTENT_MARKER = "🚨 דרושים/ות"

const positionSelect = {
  title: true, description: true, location: true, salaryRange: true, employmentType: true, workHours: true,
  benefits: true, transportation: true, recruiterId: true, employer: { select: { name: true } },
} as const

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return process.env.NODE_ENV !== "production" // בפיתוח בלבד מותר בלי secret
  const received = request.headers.get("X-Cron-Secret") || ""
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(received)
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

const skip = (reason: string, extra: Record<string, unknown> = {}) => NextResponse.json({ skipped: true, reason, ...extra }, { headers })

// GET /api/cron/facebook-publish - נקרא כל 10 דקות. בכל ריצה לכל היותר פוסט אחד, לפי כללי facebook-policy.ts
// (חלון 07:00-21:00, מרווח אקראי 45-120 דק', עד 12 ביום, שבת/חג, 48 שעות אחרי חסימה, כללי קבוצה ודמיון).
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers })
  }

  const startedAt = Date.now()
  const settings = await prisma.facebookModuleSettings.findFirst()
  if (settings && !settings.active) return skip("MODULE_DISABLED")
  const maxRunDurationMs = (settings?.maxRunDurationMinutes ?? 20) * 60 * 1000

  // ריבוי חשבונות: בכל רגע רץ דפדפן אחד בלבד; מי שלא פרסם הכי הרבה זמן מנסה ראשון.
  const allAccounts = (await prisma.facebookAccount.findMany({ orderBy: { createdAt: "asc" } })) ?? []
  const connected = allAccounts.filter((a) => a.status === "CONNECTED" && a.encryptedSession)
  if (connected.length === 0) return skip("NOT_CONNECTED")
  // שחרור כפוי של נעילה שנתקעה (timeout)
  for (const account of connected) {
    if (account.isPublishing && account.publishingLockedAt && Date.now() - new Date(account.publishingLockedAt).getTime() > maxRunDurationMs + 5 * 60 * 1000) {
      await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: false, publishingLockedAt: null } })
      account.isPublishing = false
    }
  }
  if (connected.some((a) => a.isPublishing)) return skip("ALREADY_RUNNING")

  const lastUsed = (a: FacebookAccountRow) => (a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0)
  const skipped: Record<string, unknown>[] = []
  for (const account of [...connected].sort((a, b) => lastUsed(a) - lastUsed(b))) {
    const accountContext = buildAccountContext(allAccounts, account.id)
    if (!accountContext) continue
    const response = await runForAccount(account, accountContext, settings, startedAt)
    const body = (await response.clone().json().catch(() => null)) as Record<string, unknown> | null
    if (!body?.skipped || connected.length === 1) return response
    skipped.push({ accountId: account.id, ...body })
  }
  return NextResponse.json({ ...skipped[0], accounts: skipped }, { headers })
}

type FacebookAccountRow = Awaited<ReturnType<typeof prisma.facebookAccount.findMany>>[number]
type FacebookSettingsRow = Awaited<ReturnType<typeof prisma.facebookModuleSettings.findFirst>>
type PostRow = NonNullable<Awaited<ReturnType<typeof prisma.facebookPost.findUnique>>>
type ScheduleRow = NonNullable<Awaited<ReturnType<typeof prisma.facebookSchedule.findUnique>>> & { post: PostRow }
type PositionFields = {
  title: string; description: string | null; location: string | null; salaryRange: string | null; employmentType: string | null
  workHours: string | null; benefits: string | null; transportation: string | null; recruiterId: string | null; employer: { name: string }
}
type Content = { content: string; variant: string }
type Pick = Content & { schedule: ScheduleRow; groupId: string; position: PositionFields | null; previousLogs: { groupId: string; status: string; errorMessage: string | null }[] }

const jobKeyOf = (post: PostRow) => post.positionId ?? post.id

async function loadPosition(positionId: string | null | undefined): Promise<PositionFields | null> {
  if (!positionId) return null
  return (await prisma.position.findUnique({ where: { id: positionId }, select: positionSelect })) as PositionFields | null
}

/** הטקסט לפרסום: נוסח שונה מספיק מכל מה שפורסם היום, או null. */
function buildContent(post: PostRow, position: PositionFields | null, todays: string[]): Content | null {
  const raw = post.useEnhanced && post.enhancedContent ? post.enhancedContent : post.originalContent
  if (post.source === "AUTO_POSITION" && position && !post.useEnhanced && raw.startsWith(AUTO_CONTENT_MARKER)) {
    const fields = { ...position, employerName: position.employer.name }
    for (const v of variantCandidates()) {
      const content = buildJobPostVariant(fields, v)
      if (!isTooSimilar(content, todays)) return { content, variant: variantKey(v) }
    }
    return null
  }
  const content =
    post.source === CLIENT_POST_SOURCE
      ? cleanSpam(ensureClientPhoneInPost(raw))
      : cleanSpam(ensureRecruiterPhoneInPost(raw, position?.employer.name))
  return isTooSimilar(content, todays) ? null : { content, variant: post.source === CLIENT_POST_SOURCE ? "client" : "manual" }
}

async function pauseSchedule(schedule: { id: string }, reason: string) {
  await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { active: false, status: "PAUSED", blockedReason: reason } }).catch(() => {})
}

async function finishSchedule(schedule: ScheduleRow, publishedCount: number, total: number) {
  if (schedule.type === "RECURRING") {
    const rule = JSON.parse(schedule.recurrenceRule || "{}")
    await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "PENDING", nextRunAt: computeNextRunAt(rule, new Date()) } })
    return
  }
  await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "COMPLETED" } })
  const status = publishedCount === 0 ? "FAILED" : publishedCount < total ? "PARTIALLY_COMPLETED" : "COMPLETED"
  await prisma.facebookPost.update({ where: { id: schedule.postId }, data: { status } })
}

function progress(groupIds: string[], logs: Pick["previousLogs"], activeIds: Set<string>) {
  const published = new Set(logs.filter((l) => l.status === "SUCCESS").map((l) => l.groupId))
  const failures = new Map<string, number>()
  for (const l of logs) {
    // כישלון ברמת החשבון לא נספר לחובת הקבוצה
    if (l.status === "FAILED" && !/^(ACCOUNT_RESTRICTED|FACEBOOK_WARNING)/.test(l.errorMessage ?? "")) failures.set(l.groupId, (failures.get(l.groupId) ?? 0) + 1)
  }
  const pending = groupIds.filter((id) => !published.has(id) && activeIds.has(id) && (failures.get(id) ?? 0) < MAX_ATTEMPTS_PER_GROUP)
  return { published: groupIds.filter((id) => published.has(id)).length, pending }
}

/** תזמון ידני ממתין קודם; אחרת הטייס האוטומטי בוחר (משרה, קבוצה) ומתזמן לקבוצה אחת. */
async function pickNextPost(account: FacebookAccountRow, accountContext: AccountContext, settings: FacebookSettingsRow, history: HistoryLog[], todays: string[], now: Date): Promise<Pick | null> {
  const due = ((await prisma.facebookSchedule.findMany({
    where: { active: true, status: { in: ["PENDING", "RUNNING"] }, nextRunAt: { lte: now }, post: accountContext.postFilter },
    orderBy: [{ nextRunAt: "asc" }, { createdAt: "asc" }],
    include: { post: true },
    take: MAX_DUE_SCHEDULES,
  })) ?? []) as ScheduleRow[]

  const legacyCutoff = new Date(AUTOPILOT_QUEUE_CUTOVER_ISO).getTime()
  for (const schedule of due) {
    const post = schedule.post
    if (schedule.type === "ONCE" && post.source === "AUTO_POSITION" && schedule.createdAt && new Date(schedule.createdAt).getTime() < legacyCutoff) {
      await pauseSchedule(schedule, "QUEUE_RESET")
      if (post.status === "SCHEDULED") await prisma.facebookPost.update({ where: { id: post.id }, data: { status: "DRAFT" } }).catch(() => {})
      continue
    }
    if (post.positionId && !(await isPositionActiveForFacebook(post.positionId))) {
      await pauseFacebookPublishingForPositions([post.positionId]).catch(() => {})
      await pauseSchedule(schedule, "POSITION_INACTIVE")
      continue
    }
    const groupIds: string[] = JSON.parse(schedule.groupIds)
    // בתזמון מחזורי נספרים רק ניסיונות מהסבב הנוכחי
    const previousLogs = await prisma.facebookPublishLog.findMany({
      where: { scheduleId: schedule.id, status: { in: ["SUCCESS", "FAILED"] }, ...(schedule.type === "RECURRING" ? { createdAt: { gte: schedule.nextRunAt } } : {}) },
      select: { groupId: true, status: true, errorMessage: true },
    })
    const active = (await prisma.facebookGroup.findMany({ where: { id: { in: groupIds }, active: true, accountId: account.id }, select: { id: true } })) ?? []
    const state = progress(groupIds, previousLogs ?? [], new Set(active.map((g) => g.id)))
    if (state.pending.length === 0) {
      await finishSchedule(schedule, state.published, groupIds.length)
      continue
    }
    const groupId = state.pending.find((id) => !groupIneligibleReason(id, jobKeyOf(post), history, now))
    if (!groupId) continue
    const position = await loadPosition(post.positionId)
    const built = buildContent(post, position, todays)
    if (built) return { schedule, groupId, position, previousLogs: previousLogs ?? [], ...built }
  }

  if (!settings?.autopilotEnabled) return null
  const ownerId =
    account.connectedById ??
    (await prisma.user.findFirst({ where: { role: "ADMIN", active: true }, select: { id: true }, orderBy: { createdAt: "asc" } }))?.id
  if (!ownerId) return null

  const candidates = await listAutopilotPostCandidates(ownerId, account.id, history, now, settings.autopilotRepublishAfterDays)
  for (const candidate of candidates) {
    const ref = candidate.kind === "client" ? { id: candidate.postId } : await ensureReadyPostById(ownerId, candidate.positionId)
    if (!ref) continue
    const post = await prisma.facebookPost.findUnique({ where: { id: ref.id } })
    if (!post) continue
    const position = await loadPosition(post.positionId)
    const built = buildContent(post, position, todays)
    if (!built) continue
    const schedule = await prisma.facebookSchedule.create({
      data: { postId: post.id, groupIds: JSON.stringify([candidate.groupId]), type: "ONCE", scheduledAt: now, nextRunAt: now },
    })
    await prisma.facebookPost.update({ where: { id: post.id }, data: { status: "SCHEDULED" } })
    await prisma.facebookModuleSettings.update({ where: { id: settings.id }, data: { autopilotLastRunAt: now } }).catch(() => {})
    console.log(`📘 Facebook autopilot: queued "${candidate.title}" to 1 group`)
    return { schedule: { ...schedule, post }, groupId: candidate.groupId, position, previousLogs: [], ...built }
  }
  return null
}

async function runForAccount(account: FacebookAccountRow, accountContext: AccountContext, settings: FacebookSettingsRow, startedAt: number): Promise<NextResponse> {
  const now = new Date()
  const history = await loadPublishHistory(account.id, now)
  const block = blockState(history, now, accountDailyLimit(accountContext, settings?.dailyPublishLimit))
  if (block.stoppedUntil) return skip("ACCOUNT_RESTRICTED", { resumesAt: block.stoppedUntil.toISOString() })
  const holiday = restrictedDayReason(now)
  if (holiday && !(await isShabbatApproved(now))) return skip("SHABBAT_OR_HOLIDAY", { day: holiday })
  if (!isWithinPublishWindow(now)) return skip("OUTSIDE_PUBLISH_WINDOW", { window: PUBLISH_WINDOW_LABEL, resumesAt: nextPublishWindowStart(now).toISOString() })

  const attempts = history.filter((l) => l.status !== "SKIPPED")
  const today = israelDayKey(now)
  const todayAttempts = attempts.filter((l) => israelDayKey(l.createdAt) === today)
  const publishedToday = todayAttempts.filter((l) => l.status === "SUCCESS").length
  if (publishedToday >= block.dailyLimit) return skip("DAILY_LIMIT_REACHED", { dailyLimit: block.dailyLimit })
  const nextAt = nextAllowedAt(now, attempts[0]?.createdAt ?? null)
  if (now < nextAt) return skip("PACING", { nextAt: nextAt.toISOString() })

  const todays = todayAttempts.map((l) => l.content).filter((c): c is string => Boolean(c))
  const pick = await pickNextPost(account, accountContext, settings, history, todays, now)
  if (!pick) return skip("NO_ELIGIBLE_POST")
  return publishOne(account, pick, history, publishedToday, startedAt)
}

async function prepareMedia(context: Awaited<ReturnType<typeof createFacebookContext>>, pick: Pick, history: HistoryLog[]) {
  const jobKey = jobKeyOf(pick.schedule.post)
  const previous = [history.find((l) => l.jobKey === jobKey && l.imageRef)?.imageRef, history.find((l) => l.imageRef)?.imageRef]
  const uploaded: string[] = pick.schedule.post.mediaUrls ? JSON.parse(pick.schedule.post.mediaUrls) : []
  if (uploaded.length > 0) {
    const file = uploaded.find((m) => !previous.includes(m)) ?? uploaded[0]
    return { files: [file], imageRef: file, temporary: false }
  }
  const position = pick.position
  if (!position) return { files: [], imageRef: null, temporary: false }
  const template = pickImageTemplate(previous)
  try {
    const location = position.location ?? ""
    const file = await renderPostImage(
      context,
      { title: position.title, city: detectIsraeliCityInText(location) ?? location.slice(0, 20), field: fieldLabel(position), employerName: position.employer.name },
      template
    )
    return { files: [file], imageRef: template as string, temporary: true }
  } catch (error) {
    console.error("[cron/facebook-publish] Image render failed:", error instanceof Error ? error.message : "unknown")
    return { files: [], imageRef: null, temporary: false }
  }
}

/** סיווג התוצאה: תקלה של קבוצה, חסימה ברמת החשבון (48 שעות), או checkpoint (ניתוק). */
function classify(result: PublishResult, history: HistoryLog[]): { error: string | null; accountBlocked: boolean } {
  if (result.success) return { error: null, accountBlocked: false }
  const error = result.error || "UNKNOWN_ERROR"
  if (result.blocked || error.startsWith("FACEBOOK_WARNING")) return { error: error.startsWith("BLOCKED") || error.startsWith("FACEBOOK") ? error : `BLOCKED_INDICATOR: ${error}`, accountBlocked: true }
  // שני "הדיאלוג נשאר פתוח" רצופים = פייסבוק לא נותן לפרסם
  const previous = history.find((l) => l.status === "SUCCESS" || l.status === "FAILED")
  if (error.includes("DIALOG_STILL_OPEN") && previous?.errorMessage?.startsWith("DIALOG_STILL_OPEN")) {
    return { error: `ACCOUNT_RESTRICTED: ${error}`, accountBlocked: true }
  }
  return { error, accountBlocked: false }
}

async function publishOne(account: FacebookAccountRow, pick: Pick, history: HistoryLog[], publishedToday: number, startedAt: number): Promise<NextResponse> {
  const { schedule, groupId } = pick
  await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: true, publishingLockedAt: new Date(), lastUsedAt: new Date() } })
  await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "RUNNING" } })

  let browser: Browser | undefined
  let temporaryFiles: string[] = []
  let result: PublishResult = { success: false, error: "UNKNOWN_ERROR" }
  let blockError: string | null = null
  const group = await prisma.facebookGroup.findUnique({ where: { id: groupId } })

  try {
    if (!group) throw new Error("GROUP_NOT_FOUND")
    // השהיה אקראית כדי שהפוסט לא ייצא בדקה עגולה
    await sleep(randomDelayMs(START_JITTER_MIN_SECONDS, START_JITTER_MAX_SECONDS))
    browser = await launchFacebookBrowser()
    const context = await createFacebookContext(browser, decryptFacebookSession(account.encryptedSession))
    const media = await prepareMedia(context, pick, history)
    if (media.temporary) temporaryFiles = media.files

    const entry = await prisma.facebookPublishLog.create({
      data: {
        postId: schedule.postId, groupId, scheduleId: schedule.id, runId: `${schedule.id}-${Date.now()}`,
        status: "PENDING", attemptedAt: new Date(), content: pick.content, variant: pick.variant, imageRef: media.imageRef,
      },
    })
    result = await publishPostToGroup(context, group.url, pick.content, media.files)
    const outcome = classify(result, history)
    if (outcome.accountBlocked) blockError = outcome.error
    await prisma.facebookPublishLog.update({
      where: { id: entry.id },
      data: {
        status: result.success ? "SUCCESS" : "FAILED",
        completedAt: new Date(),
        errorMessage: outcome.error?.slice(0, 400) ?? null,
        ...(result.success && !result.mediaAttached ? { imageRef: null } : {}),
      },
    })
    if (result.memberCount && result.memberCount !== group.memberCount) {
      await prisma.facebookGroup.update({ where: { id: group.id }, data: { memberCount: result.memberCount } }).catch(() => {})
    }
  } catch (error) {
    console.error("[cron/facebook-publish] Run failed:", error instanceof Error ? error.message : "unknown")
  } finally {
    await browser?.close().catch(() => {})
    await Promise.all(temporaryFiles.map((f) => unlink(f).catch(() => {})))
  }

  await prisma.facebookAccount.update({
    where: { id: account.id },
    data: {
      isPublishing: false,
      publishingLockedAt: null,
      ...(result.success ? { publishesToday: publishedToday + 1, publishCounterDate: new Date() } : {}),
      ...(result.blocked ? { status: "SUSPECTED_BLOCKED" } : {}),
    },
  })

  // תזמון אוטומטי = ניסיון אחד; ידני נשאר ממתין עד שכל הקבוצות טופלו
  const groupIds: string[] = JSON.parse(schedule.groupIds)
  const automatic = schedule.post.source === "AUTO_POSITION" || schedule.post.source === CLIENT_POST_SOURCE
  const logs = [...pick.previousLogs, { groupId, status: result.success ? "SUCCESS" : "FAILED", errorMessage: blockError ?? result.error ?? null }]
  const state = progress(groupIds, logs, new Set(groupIds))
  if (state.pending.length === 0 || (automatic && schedule.type === "ONCE")) await finishSchedule(schedule, state.published, groupIds.length)
  else await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "PENDING" } })

  if (result.blocked) {
    await prisma.facebookSchedule.updateMany({ where: { active: true, post: { createdById: schedule.post.createdById } }, data: { active: false, blockedReason: "SUSPECTED_BLOCK" } })
    await alertFacebookProblem(
      "פייסבוק דורש אימות - הפרסום נעצר",
      "זוהה מסך אימות/חסימה (checkpoint/captcha). הפרסום הושבת. צריך להיכנס לפייסבוק, לטפל באימות ולחבר את החשבון מחדש."
    )
  } else if (blockError) {
    await alertFacebookProblem(
      "פייסבוק חסם או הזהיר - הפרסום נעצר",
      `הפרסום נעצר ל-${BLOCK_STOP_HOURS} שעות ויחזור עם ${RAMP_START} פוסטים ביום ועלייה הדרגתית.\nקבוצה: ${group?.name ?? ""}\nפרטים: ${blockError.slice(0, 200)}`
    )
  } else if (result.success && group) {
    const recruiterId = pick.position?.recruiterId ?? account.connectedById
    const message = `פורסם ב"${group.name}": ${group.url}\nיש להגיב לתגובות ולשאלות בפוסט תוך שעה (בשעות העבודה).`
    if (recruiterId) {
      await prisma.notification.create({ data: { title: "להגיב לתגובות בפוסט", message, type: "SYSTEM", userId: recruiterId } }).catch(() => {})
    } else {
      await notifyFacebookAdmins("להגיב לתגובות בפוסט", message)
    }
  }

  return NextResponse.json(
    {
      scheduleId: schedule.id,
      groupId,
      successCount: result.success ? 1 : 0,
      remainingGroups: groupIds.length - state.published,
      blocked: Boolean(blockError),
      durationMs: Date.now() - startedAt,
    },
    { headers }
  )
}
