import { NextRequest, NextResponse } from "next/server"
import type { Browser } from "playwright"
import { timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { decryptFacebookSession } from "@/lib/facebook-session-crypto"
import { launchFacebookBrowser, createFacebookContext, publishPostToGroup, scrapeGroupMemberCount, randomDelayMs, sleep } from "@/lib/facebook-playwright"
import { ensureRecruiterPhoneInPost } from "@/lib/facebook-job-post"
import { CLIENT_POST_SOURCE, ensureClientPhoneInPost } from "@/lib/facebook-client-post"
import { clampGroupsPerRun, clampDelaySeconds, CONTINUOUS_PUBLISH_MINUTES, REST_BREAK_MINUTES, isWithinPublishWindow, nextPublishWindowStart, PUBLISH_WINDOW_LABEL, START_JITTER_MIN_SECONDS, START_JITTER_MAX_SECONDS } from "@/lib/facebook-limits"
import { runAutopilot, isPositionActiveForFacebook, pauseFacebookPublishingForPositions, AUTOPILOT_QUEUE_CUTOVER_ISO } from "@/lib/facebook-publish-board"
import { ACCOUNT_RESTRICTED_PREFIX, RESTRICTION_FAILURE_STREAK, PROBE_INCONCLUSIVE_PREFIX, PROBE_MAX_GROUPS, PROBE_MAX_INCONCLUSIVE_PER_SLOT, canProbeNow, isAccountLevelFailure, isInconclusiveProbe, isRestrictedFromLogs, isRestrictionError, lastProbeSlotAt, nextProbeSlotAt } from "@/lib/facebook-restriction"
import { getIsraelParts } from "@/lib/israel-time"
import { buildAccountContext, accountDailyLimit, type AccountContext } from "@/lib/facebook-accounts"

// Force Node.js runtime (not Edge) - נדרש ל-Playwright ול-Prisma.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }
// אחרי כמה כישלונות לאותה קבוצה באותו תזמון מוותרים עליה (מונע לולאת ניסיונות אינסופית מול פייסבוק).
const MAX_ATTEMPTS_PER_GROUP = 2
// השלמת "מספר חברים" לקבוצות שעוד אין להן נתון (נדרש לדירוג 10 הקבוצות הגדולות): כמה קבוצות לבקר בסוף כל ריצה.
const MEMBER_COUNT_BACKFILL_PER_RUN = 12

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return process.env.NODE_ENV !== "production" // בפיתוח בלבד מותר בלי secret
  const received = request.headers.get("X-Cron-Secret") || ""
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(received)
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

async function notifyAdmins(title: string, message: string) {
  const admins = await prisma.user.findMany({ where: { role: "ADMIN", active: true }, select: { id: true } })
  await Promise.all(
    admins.map((admin) =>
      prisma.notification.create({ data: { title, message, type: "SYSTEM", userId: admin.id } }).catch(() => {})
    )
  )
}

// GET /api/cron/facebook-publish - נקרא כל 10 דקות (node-cron פנימי, ראה instrumentation.ts).
// מבצע ריצה בודדת: בוחר schedule אחד שממתין, מפרסם עד תקרת קבוצות/זמן/מכסה יומית, עם השהיה אנושית בין קבוצות.
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers })
  }

  const startedAt = Date.now()
  const settings = await prisma.facebookModuleSettings.findFirst()
  if (settings && !settings.active) {
    return NextResponse.json({ skipped: true, reason: "MODULE_DISABLED" }, { headers })
  }
  const maxRunDurationMs = (settings?.maxRunDurationMinutes ?? 20) * 60 * 1000

  // ריבוי חשבונות (facebook-accounts.ts): כל חשבון מחובר מקבל תור, מכסה ומצב הגבלה משלו. בכל רגע רץ דפדפן אחד בלבד -
  // החשבונות מתחלפים: מי שלא פרסם הכי הרבה זמן מנסה ראשון, ואם אין לו מה לעשות - עוברים לחשבון הבא באותה ריצה.
  const allAccounts = (await prisma.facebookAccount.findMany({ orderBy: { createdAt: "asc" } })) ?? []
  const connected = allAccounts.filter((a) => a.status === "CONNECTED" && a.encryptedSession)
  if (connected.length === 0) {
    return NextResponse.json({ skipped: true, reason: "NOT_CONNECTED" }, { headers })
  }
  // שחרור כפוי של נעילה שנתקעה (timeout) - 5 דקות נוספות מעבר למגבלת זמן הריצה.
  for (const account of connected) {
    if (account.isPublishing && account.publishingLockedAt && Date.now() - new Date(account.publishingLockedAt).getTime() > maxRunDurationMs + 5 * 60 * 1000) {
      await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: false, publishingLockedAt: null } })
      account.isPublishing = false
    }
  }
  if (connected.some((a) => a.isPublishing)) {
    return NextResponse.json({ skipped: true, reason: "ALREADY_RUNNING" }, { headers })
  }

  const lastUsed = (a: FacebookAccountRow) => (a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0)
  const skipped: Record<string, unknown>[] = []
  for (const account of [...connected].sort((a, b) => lastUsed(a) - lastUsed(b))) {
    const accountContext = buildAccountContext(allAccounts, account.id)
    if (!accountContext) continue
    const response = await runForAccount(account, accountContext, settings, startedAt, maxRunDurationMs)
    const body = (await response.clone().json().catch(() => null)) as Record<string, unknown> | null
    if (!body?.skipped) return response
    if (connected.length === 1) return response
    skipped.push({ accountId: account.id, ...body })
  }
  return NextResponse.json({ ...skipped[0], accounts: skipped }, { headers })
}

type FacebookAccountRow = Awaited<ReturnType<typeof prisma.facebookAccount.findMany>>[number]
type FacebookSettingsRow = Awaited<ReturnType<typeof prisma.facebookModuleSettings.findFirst>>

// ריצה בודדת של חשבון אחד: בדיקות (הגבלה / חלון / מנוחה / מכסה), בחירת תזמון, ופרסום.
async function runForAccount(account: FacebookAccountRow, accountContext: AccountContext, settings: FacebookSettingsRow, startedAt: number, maxRunDurationMs: number): Promise<NextResponse> {
  // הגבלת פרסום זמנית של פייסבוק (facebook-restriction.ts): כשהניסיונות האחרונים נכשלו ברצף ב"הדיאלוג נשאר פתוח" -
  // לא מפרסמים בכלל, חוץ מ"ניסיון בדיקה" של פוסט בודד בשעות 14:00 / 20:00 / 02:00. הצלחה משחררת את ההגבלה.
  const recentAttempts = await prisma.facebookPublishLog.findMany({
    where: { status: { in: ["SUCCESS", "FAILED"] }, group: { accountId: account.id } },
    orderBy: { createdAt: "desc" },
    take: RESTRICTION_FAILURE_STREAK + PROBE_MAX_INCONCLUSIVE_PER_SLOT + PROBE_MAX_GROUPS,
    select: { status: true, errorMessage: true, createdAt: true },
  })
  // ניסיונות בדיקה לא-מכריעים (קבוצה שהחשבון לא חבר בה וכד׳) לא משחררים את ההגבלה ולא נספרים כניסיון הבדיקה של השעה
  const conclusiveAttempts = recentAttempts.filter((l) => !isInconclusiveProbe(l.errorMessage))
  const probeMode = isRestrictedFromLogs(conclusiveAttempts)
  if (probeMode) {
    const slotStart = lastProbeSlotAt()
    const inconclusiveThisSlot = recentAttempts.filter((l) => isInconclusiveProbe(l.errorMessage) && l.createdAt >= slotStart).length
    if (!canProbeNow(new Date(), conclusiveAttempts[0]?.createdAt ?? null) || inconclusiveThisSlot >= PROBE_MAX_INCONCLUSIVE_PER_SLOT) {
      return NextResponse.json({ skipped: true, reason: "ACCOUNT_RESTRICTED", nextProbeAt: nextProbeSlotAt().toISOString() }, { headers })
    }
  }
  // חלון פרסום יומי 07:30-22:30 שעון ישראל - בלילה לא נוגעים בפייסבוק (עודכן ע"י הלקוח 09.12.2026).
  // יוצא מן הכלל יחיד: ניסיון הבדיקה של 02:00 בזמן הגבלה (פוסט אחד בלבד).
  if (!probeMode && !isWithinPublishWindow()) {
    return NextResponse.json(
      { skipped: true, reason: "OUTSIDE_PUBLISH_WINDOW", window: PUBLISH_WINDOW_LABEL, resumesAt: nextPublishWindowStart().toISOString() },
      { headers }
    )
  }
  // תקרות קשיחות (facebook-limits.ts): לעולם לא יותר מ-40 פרסומים ביום ולא יותר מ-5 קבוצות לפוסט/ריצה -
  // גם אם מישהו הזין ערך גבוה יותר בהגדרות. היעד היומי בפועל משתנה מיום ליום ואינו עגול (dailyLimitForDate).
  // ההשהיה בין קבוצות לעולם לא יורדת מהרצפה הבטוחה (90-180 ש') גם אם בהגדרות נשמר ערך ישן נמוך יותר.
  const dailyLimit = accountDailyLimit(accountContext, settings?.dailyPublishLimit)
  const { min: delayMinSeconds, max: delayMaxSeconds } = clampDelaySeconds(settings?.delayMinSeconds, settings?.delayMaxSeconds)
  const maxGroupsPerRun = clampGroupsPerRun(settings?.maxGroupsPerRun)
  const continuousPublishMs = CONTINUOUS_PUBLISH_MINUTES * 60 * 1000
  const restBreakMs = REST_BREAK_MINUTES * 60 * 1000


  // מנוחה מינימלית בין ריצות - אחרי פרסום אחרון החשבון "נח" לפחות REST_BREAK_MINUTES דקות (נראה אנושי, לא מכונה).
  if (!account.isPublishing && account.lastUsedAt && Date.now() - new Date(account.lastUsedAt).getTime() < restBreakMs) {
    return NextResponse.json({ skipped: true, reason: "REST_BREAK" }, { headers })
  }


  // איפוס מכסה יומית אם עברנו ליום חדש
  const today = new Date().toDateString()
  const countsToday = account.publishCounterDate && new Date(account.publishCounterDate).toDateString() === today
  let publishesToday = countsToday ? account.publishesToday : 0
  if (!countsToday) {
    await prisma.facebookAccount.update({ where: { id: account.id }, data: { publishesToday: 0, publishCounterDate: new Date() } })
  }
  const remainingToday = dailyLimit - publishesToday
  if (remainingToday <= 0) {
    return NextResponse.json({ skipped: true, reason: "DAILY_LIMIT_REACHED" }, { headers })
  }

  const dueScheduleQuery = {
    where: { active: true, status: { in: ["PENDING", "RUNNING"] }, nextRunAt: { lte: new Date() }, post: accountContext.postFilter },
    orderBy: [{ nextRunAt: "asc" as const }, { createdAt: "asc" as const }],
    include: { post: true },
  }
  const legacyCutoff = new Date(AUTOPILOT_QUEUE_CUTOVER_ISO)
  let schedule = await prisma.facebookSchedule.findFirst(dueScheduleQuery)
  let pausedInactiveSchedules = 0
  let guardChecks = 0
  while (schedule && guardChecks < 50) {
    guardChecks++
    const isLegacyAutoBacklog =
      schedule.type === "ONCE" &&
      schedule.post?.source === "AUTO_POSITION" &&
      Boolean(schedule.createdAt) &&
      new Date(schedule.createdAt).getTime() < legacyCutoff.getTime()
    if (isLegacyAutoBacklog) {
      await prisma.facebookSchedule.update({
        where: { id: schedule.id },
        data: { active: false, status: "PAUSED", blockedReason: "QUEUE_RESET" },
      }).catch(() => {})
      if (schedule.post?.status === "SCHEDULED") {
        await prisma.facebookPost.update({ where: { id: schedule.post.id }, data: { status: "DRAFT" } }).catch(() => {})
      }
      schedule = await prisma.facebookSchedule.findFirst(dueScheduleQuery)
      continue
    }
    if (!schedule.post?.positionId) break
    const activeForFb = await isPositionActiveForFacebook(schedule.post.positionId)
    if (activeForFb) break
    await pauseFacebookPublishingForPositions([schedule.post.positionId]).catch(() => {})
    await prisma.facebookSchedule.update({
      where: { id: schedule.id },
      data: { active: false, status: "PAUSED", blockedReason: "POSITION_INACTIVE" },
    }).catch(() => {})
    pausedInactiveSchedules++
    schedule = await prisma.facebookSchedule.findFirst(dueScheduleQuery)
  }

  let autopilot: Awaited<ReturnType<typeof runAutopilot>> | null = null
  if (!schedule) {
    // אין עבודה ידנית שממתינה - הטייס האוטומטי בוחר את המשרה הבאה מהלוח (חדשות קודם) ומתזמן אותה "עכשיו"
    try {
      autopilot = await runAutopilot(new Date(), { ignorePublishWindow: probeMode, accountId: account.id })
      if (autopilot.enqueued) {
        console.log(`📘 Facebook autopilot: queued "${autopilot.title}" to ${autopilot.groupCount} groups`)
        schedule = await prisma.facebookSchedule.findFirst(dueScheduleQuery)
        if (schedule?.post?.positionId && !(await isPositionActiveForFacebook(schedule.post.positionId))) {
          await pauseFacebookPublishingForPositions([schedule.post.positionId]).catch(() => {})
          await prisma.facebookSchedule.update({
            where: { id: schedule.id },
            data: { active: false, status: "PAUSED", blockedReason: "POSITION_INACTIVE" },
          }).catch(() => {})
          pausedInactiveSchedules++
          schedule = null
        }
      }
    } catch (error) {
      console.error("[cron/facebook-publish] Autopilot failed:", error instanceof Error ? error.message : "unknown")
    }
  }
  if (!schedule) {
    return NextResponse.json(
      {
        skipped: true,
        reason: pausedInactiveSchedules > 0 ? "POSITION_INACTIVE" : "NO_SCHEDULE_DUE",
        pausedInactiveSchedules,
        autopilot,
      },
      { headers }
    )
  }

  // lastUsedAt מתעדכן כבר בתחילת הריצה: סדר החשבונות נקבע לפי מי שרץ הכי מזמן, כך שחשבון שנכשל לא "תוקע" את התור של חשבון אחר
  await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: true, publishingLockedAt: new Date(), lastUsedAt: new Date() } })
  await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "RUNNING" } })

  const runId = `${schedule.id}-${Date.now()}`
  const allGroupIds: string[] = JSON.parse(schedule.groupIds)

  // קבוצות שעוד לא עברו בהצלחה ב-runId הזה (מאפשר המשכיות אם ריצה קודמת נעצרה באמצע)
  const alreadyLogged = await prisma.facebookPublishLog.findMany({
    where: { scheduleId: schedule.id, status: { in: ["SUCCESS", "FAILED"] } },
    select: { groupId: true, status: true, errorMessage: true },
  })
  const alreadyPublishedGroupIds = new Set(alreadyLogged.filter((l) => l.status === "SUCCESS").map((l) => l.groupId))
  // קבוצה שנכשלה MAX_ATTEMPTS_PER_GROUP פעמים נזנחת - אחרת התזמון ינסה אותה כל 10 דקות לנצח ויחסום את כל התור.
  const failureCounts = new Map<string, number>()
  // כישלון ברמת החשבון (הגבלת פייסבוק) לא נספר לחובת הקבוצה
  for (const log of alreadyLogged) if (log.status === "FAILED" && !isAccountLevelFailure(log.errorMessage)) failureCounts.set(log.groupId, (failureCounts.get(log.groupId) ?? 0) + 1)
  const givenUpGroupIds = new Set(allGroupIds.filter((id) => !alreadyPublishedGroupIds.has(id) && (failureCounts.get(id) ?? 0) >= MAX_ATTEMPTS_PER_GROUP))
  // קבוצה שהושבתה/נמחקה מאז שהתזמון נוצר נזנחת מיד - אחרת התזמון לא מסתיים לעולם ותוקע את כל התור מאחוריו.
  const stillActive = await prisma.facebookGroup.findMany({ where: { id: { in: allGroupIds }, active: true, accountId: account.id }, select: { id: true } })
  const stillActiveIds = new Set(stillActive.map((g) => g.id))
  for (const id of allGroupIds) if (!stillActiveIds.has(id) && !alreadyPublishedGroupIds.has(id)) givenUpGroupIds.add(id)
  const pendingGroupIds = allGroupIds.filter((id) => !alreadyPublishedGroupIds.has(id) && !givenUpGroupIds.has(id))

  // ניסיון בדיקה בזמן הגבלה = קבוצה אחת בלבד
  // בניסיון בדיקה מפרסמים פוסט אחד בלבד; עד PROBE_MAX_GROUPS קבוצות מנוסות רק אם הראשונות נכשלו מסיבה של הקבוצה עצמה
  const groupsThisRun = pendingGroupIds.slice(0, probeMode ? Math.min(PROBE_MAX_GROUPS, remainingToday) : Math.min(maxGroupsPerRun, remainingToday))
  const foundGroups = await prisma.facebookGroup.findMany({ where: { id: { in: groupsThisRun }, active: true, accountId: account.id } })
  // שומרים על סדר התזמון (הקבוצות הגדולות ביותר קודם) - findMany לא מבטיח סדר
  const groups = groupsThisRun.map((id) => foundGroups.find((g) => g.id === id)).filter((g): g is (typeof foundGroups)[number] => Boolean(g))

  // טלפון המגייס חייב להופיע בכל פוסט שיוצא - שכבת הגנה אחרונה לפני הפרסום בפועל (גם לפוסטים שנכתבו ידנית/שודרגו ב-AI).
  // פוסט גיוס הלקוחות (מעסיקים) נושא את טלפון המכירות ולא את טלפון המגייס.
  const rawContent = schedule.post.useEnhanced && schedule.post.enhancedContent ? schedule.post.enhancedContent : schedule.post.originalContent
  const position = schedule.post.positionId
    ? await prisma.position.findUniqueOrThrow({ where: { id: schedule.post.positionId }, select: { employer: { select: { name: true } } } })
    : null
  const content = schedule.post.source === CLIENT_POST_SOURCE ? ensureClientPhoneInPost(rawContent) : ensureRecruiterPhoneInPost(rawContent, position?.employer.name)
  const mediaUrls: string[] = schedule.post.mediaUrls ? JSON.parse(schedule.post.mediaUrls) : []

  let browser: Browser | undefined
  let successCount = 0
  let blockedDetected = false
  let restrictionDetected = false // פייסבוק לא נותן לפרסם (הדיאלוג נשאר פתוח) - עוצרים את הריצה, התזמון נשאר ממתין
  const restrictionStreakGroupIds: string[] = [] // רצף כישלונות "הדיאלוג נשאר פתוח" בריצה הזו

  try {
    // הקרון מתקתק בדקות עגולות (:00/:10/...) - השהיה אקראית לפני הפוסט הראשון כדי שהפרסום לא ייצא בשעות עגולות.
    let pausedMs = randomDelayMs(START_JITTER_MIN_SECONDS, START_JITTER_MAX_SECONDS) // זמן הפסקות - לא נספר במגבלת זמן הריצה
    await sleep(pausedMs)
    await prisma.facebookAccount.update({ where: { id: account.id }, data: { publishingLockedAt: new Date() } }).catch(() => {})

    browser = await launchFacebookBrowser()
    const storageStateJson = decryptFacebookSession(account.encryptedSession)
    const context = await createFacebookContext(browser, storageStateJson)
    let publishingSince = Date.now() // תחילת רצף הפרסום הנוכחי (מתאפס אחרי כל הפסקה)

    for (const group of groups) {
      if (Date.now() - startedAt - pausedMs > maxRunDurationMs) break // תקרת זמן ריצה - הקבוצות שנותרו ימתינו לריצה הבאה
      if (!probeMode && !isWithinPublishWindow()) break // הגענו ל-22:30 - עוצרים; ההמשך ימתין ל-07:30 מחר

      // אחרי CONTINUOUS_PUBLISH_MINUTES דקות פרסום רצוף - הפסקה של REST_BREAK_MINUTES דקות (דפוס אנושי).
      if (Date.now() - publishingSince >= continuousPublishMs) {
        console.log(`📘 Facebook publish: ${CONTINUOUS_PUBLISH_MINUTES} דק' רצוף - הפסקה של ${REST_BREAK_MINUTES} דק'`)
        await prisma.facebookAccount.update({ where: { id: account.id }, data: { publishingLockedAt: new Date() } }).catch(() => {})
        await sleep(restBreakMs)
        pausedMs += restBreakMs
        publishingSince = Date.now()
      }

      await prisma.facebookPublishLog.create({
        data: { postId: schedule.postId, groupId: group.id, scheduleId: schedule.id, runId, status: "PENDING", attemptedAt: new Date() },
      })

      const result = await publishPostToGroup(context, group.url, content, mediaUrls)
      if (result.memberCount && result.memberCount !== group.memberCount) {
        await prisma.facebookGroup.update({ where: { id: group.id }, data: { memberCount: result.memberCount } }).catch(() => {})
      }

      if (result.blocked) {
        blockedDetected = true
        await prisma.facebookPublishLog.updateMany({
          where: { scheduleId: schedule.id, groupId: group.id, runId },
          data: { status: "FAILED", completedAt: new Date(), errorMessage: (result.error || "BLOCKED_INDICATOR").slice(0, 200) },
        })
        break // עצירה מיידית - לא ממשיכים לקבוצה הבאה
      }

      await prisma.facebookPublishLog.updateMany({
        where: { scheduleId: schedule.id, groupId: group.id, runId },
        data: {
          status: result.success ? "SUCCESS" : "FAILED",
          completedAt: new Date(),
          errorMessage: result.success ? null : (result.error || "UNKNOWN_ERROR"),
        },
      })

      if (result.success) {
        successCount++
        publishesToday++
        restrictionStreakGroupIds.length = 0
        await prisma.facebookAccount.update({ where: { id: account.id }, data: { publishesToday, lastUsedAt: new Date() } })
      } else if (isRestrictionError(result.error)) {
        restrictionStreakGroupIds.push(group.id)
        // ניסיון בדיקה שנכשל, או RESTRICTION_FAILURE_STREAK כישלונות ברצף = הגבלה של החשבון. עוצרים מיד (לא מעמיסים על פייסבוק)
        // ומסמנים את הכישלונות כ"רמת חשבון" כדי שהקבוצות לא ייזנחו מהתזמון.
        if (probeMode || restrictionStreakGroupIds.length >= RESTRICTION_FAILURE_STREAK) {
          restrictionDetected = true
          await prisma.facebookPublishLog.updateMany({
            where: { scheduleId: schedule.id, runId, groupId: { in: restrictionStreakGroupIds }, status: "FAILED" },
            data: { errorMessage: `${ACCOUNT_RESTRICTED_PREFIX}: ${(result.error || "DIALOG_STILL_OPEN").slice(0, 400)}` },
          })
          break
        }
      } else if (probeMode) {
        // כישלון של הקבוצה עצמה (לא חבר / אין תיבת פוסט) - לא מכריע לגבי ההגבלה; מסמנים וממשיכים לקבוצה הבאה
        await prisma.facebookPublishLog.updateMany({
          where: { scheduleId: schedule.id, groupId: group.id, runId, status: "FAILED" },
          data: { errorMessage: `${PROBE_INCONCLUSIVE_PREFIX}: ${(result.error || "UNKNOWN_ERROR").slice(0, 400)}` },
        })
      }
      if (probeMode && result.success) break // ניסיון בדיקה = פוסט אחד שהצליח; השאר ימשיך בריצה הרגילה הבאה

      if (group.id !== groups[groups.length - 1]?.id) {
        await sleep(randomDelayMs(delayMinSeconds, delayMaxSeconds))
      }
    }

    // השלמת מספר חברים: ביקור קצר בכמה קבוצות דרושים שעוד אין להן נתון (0 = נבדק ולא נמצא, לא בודקים שוב).
    // כך תוך יום-יומיים לכל הקבוצות יש מספר חברים, והבחירה "10 הגדולות" מדויקת.
    if (!blockedDetected && !restrictionDetected && !probeMode && isWithinPublishWindow() && Date.now() - startedAt - pausedMs < maxRunDurationMs) {
      const missing = await prisma.facebookGroup.findMany({
        where: { accountId: account.id, active: true, isJobRelated: true, memberCount: null },
        orderBy: { lastSeenAt: "desc" },
        take: MEMBER_COUNT_BACKFILL_PER_RUN,
        select: { id: true, url: true },
      })
      for (const group of missing) {
        if (Date.now() - startedAt - pausedMs > maxRunDurationMs) break
        await sleep(randomDelayMs(4, 9))
        const scraped = await scrapeGroupMemberCount(context, group.url)
        if (scraped.blocked) {
          blockedDetected = true
          break
        }
        await prisma.facebookGroup.update({ where: { id: group.id }, data: { memberCount: scraped.memberCount ?? 0 } }).catch(() => {})
      }
    }
  } catch (error) {
    console.error("[cron/facebook-publish] Run failed:", error instanceof Error ? error.message : "unknown")
  } finally {
    await browser?.close().catch(() => {})
  }

  const totalPublishedSoFar = alreadyPublishedGroupIds.size + successCount
  // קבוצות שנכשלו גם בריצה הזו ונגמרו להן הניסיונות (לא בזמן הגבלת חשבון - שם הכישלון אינו באשמת הקבוצה)
  for (const group of restrictionDetected ? [] : groups) {
    if (!alreadyPublishedGroupIds.has(group.id) && (failureCounts.get(group.id) ?? 0) + 1 >= MAX_ATTEMPTS_PER_GROUP) {
      const succeededNow = await prisma.facebookPublishLog.count({ where: { scheduleId: schedule.id, groupId: group.id, runId, status: "SUCCESS" } })
      if (succeededNow === 0) givenUpGroupIds.add(group.id)
    }
  }
  const allDone = totalPublishedSoFar + givenUpGroupIds.size >= allGroupIds.length

  if (blockedDetected) {
    await prisma.facebookAccount.update({ where: { id: account.id }, data: { status: "SUSPECTED_BLOCKED", isPublishing: false, publishingLockedAt: null } })
    await prisma.facebookSchedule.updateMany({ where: { active: true, post: accountContext.postFilter }, data: { active: false, blockedReason: "SUSPECTED_BLOCK" } })
    await notifyAdmins(
      "חשד לחסימת חשבון פייסבוק - הפרסום הושבת",
      "זוהה סימן חסימה (checkpoint/captcha) בזמן פרסום. כל התזמונים הושבתו אוטומטית. יש לחבר מחדש את החשבון לפני המשך."
    )
    return NextResponse.json({ blocked: true, successCount, scheduleId: schedule.id }, { headers })
  }

  await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: false, publishingLockedAt: null } })

  if (restrictionDetected) {
    const next = getIsraelParts(nextProbeSlotAt())
    const nextLabel = `${String(next.hour).padStart(2, "0")}:00`
    await notifyAdmins(
      probeMode ? "פייסבוק עדיין מגביל את הפרסום" : "פייסבוק הגביל את הפרסום בקבוצות - המערכת עצרה",
      probeMode
        ? `ניסיון הבדיקה נכשל - ההגבלה עדיין בתוקף. הניסיון הבא (פוסט בודד): ${nextLabel}.`
        : `${RESTRICTION_FAILURE_STREAK} פרסומים ברצף לא נשלחו (פייסבוק לא סוגר את חלון הפוסט). הפרסום נעצר אוטומטית כדי להגן על החשבון. ניסיון בדיקה של פוסט בודד: ${nextLabel}, ואחריו ב-14:00 / 20:00 / 02:00 עד שההגבלה תוסר.`
    )
  } else if (probeMode && successCount > 0) {
    await notifyAdmins("ההגבלה של פייסבוק הוסרה - הפרסום חזר", "ניסיון הבדיקה הצליח. הפרסום האוטומטי ממשיך כרגיל בתוך חלון הפרסום ובמסגרת המכסה היומית.")
  }

  if (allDone) {
    if (schedule.type === "ONCE") {
      await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "COMPLETED" } })
      const postStatus = totalPublishedSoFar === 0 ? "FAILED" : totalPublishedSoFar < allGroupIds.length ? "PARTIALLY_COMPLETED" : "COMPLETED"
      await prisma.facebookPost.update({ where: { id: schedule.postId }, data: { status: postStatus } })
      if (givenUpGroupIds.size > 0) {
        await notifyAdmins(
          "פרסום בפייסבוק הסתיים עם כישלונות",
          `"${schedule.post.label || "פוסט"}": ${totalPublishedSoFar} מתוך ${allGroupIds.length} קבוצות פורסמו. ${givenUpGroupIds.size} קבוצות נכשלו ${MAX_ATTEMPTS_PER_GROUP} פעמים - ראה יומן פרסום.`
        )
      }
    } else {
      // RECURRING: מחשבים ביחס ל-now בסיום הריצה (לא ביחס ל-nextRunAt הקודם) - מונע drift
      const { computeNextRunAt } = await import("@/lib/facebook-schedule")
      const rule = JSON.parse(schedule.recurrenceRule || "{}")
      await prisma.facebookSchedule.update({
        where: { id: schedule.id },
        data: { status: "PENDING", nextRunAt: computeNextRunAt(rule, new Date()) },
      })
    }
  } else {
    // נותרו קבוצות - משאירים PENDING/RUNNING, הריצה הבאה (עוד 10 דק') תמשיך מאיפה שעצרנו
    await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "PENDING" } })
  }

  return NextResponse.json({
    scheduleId: schedule.id,
    successCount,
    remainingGroups: allGroupIds.length - totalPublishedSoFar,
    allDone,
    durationMs: Date.now() - startedAt,
  }, { headers })
}
