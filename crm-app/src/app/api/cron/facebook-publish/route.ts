import { NextRequest, NextResponse } from "next/server"
import type { Browser } from "playwright"
import { timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { decryptFacebookSession } from "@/lib/facebook-session-crypto"
import { launchFacebookBrowser, createFacebookContext, publishPostToGroup, randomDelayMs, sleep } from "@/lib/facebook-playwright"
import { ensureRecruiterPhoneInPost } from "@/lib/facebook-job-post"
import { clampDailyLimit, clampGroupsPerRun, DEFAULT_DELAY_MIN_SECONDS, DEFAULT_DELAY_MAX_SECONDS, CONTINUOUS_PUBLISH_MINUTES, REST_BREAK_MINUTES, isWithinPublishWindow, nextPublishWindowStart, PUBLISH_WINDOW_START_HOUR, PUBLISH_WINDOW_END_HOUR } from "@/lib/facebook-limits"
import { runAutopilot } from "@/lib/facebook-publish-board"

// Force Node.js runtime (not Edge) - נדרש ל-Playwright ול-Prisma.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }
// אחרי כמה כישלונות לאותה קבוצה באותו תזמון מוותרים עליה (מונע לולאת ניסיונות אינסופית מול פייסבוק).
const MAX_ATTEMPTS_PER_GROUP = 2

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
  // חלון פרסום יומי 06:00-22:00 שעון ישראל - בלילה לא נוגעים בפייסבוק (דרישת הלקוח 03.12.2026).
  if (!isWithinPublishWindow()) {
    return NextResponse.json(
      { skipped: true, reason: "OUTSIDE_PUBLISH_WINDOW", window: `${PUBLISH_WINDOW_START_HOUR}:00-${PUBLISH_WINDOW_END_HOUR}:00`, resumesAt: nextPublishWindowStart().toISOString() },
      { headers }
    )
  }
  // תקרות קשיחות (facebook-limits.ts): לעולם לא יותר מ-120 פרסומים ביום ולא יותר מ-15 קבוצות לפוסט/ריצה -
  // גם אם מישהו הזין ערך גבוה יותר בהגדרות.
  const dailyLimit = clampDailyLimit(settings?.dailyPublishLimit)
  const delayMinSeconds = settings?.delayMinSeconds ?? DEFAULT_DELAY_MIN_SECONDS
  const delayMaxSeconds = settings?.delayMaxSeconds ?? DEFAULT_DELAY_MAX_SECONDS
  const maxGroupsPerRun = clampGroupsPerRun(settings?.maxGroupsPerRun)
  const maxRunDurationMs = (settings?.maxRunDurationMinutes ?? 20) * 60 * 1000
  const continuousPublishMs = CONTINUOUS_PUBLISH_MINUTES * 60 * 1000
  const restBreakMs = REST_BREAK_MINUTES * 60 * 1000

  const account = await prisma.facebookAccount.findFirst()
  if (!account || account.status !== "CONNECTED" || !account.encryptedSession) {
    return NextResponse.json({ skipped: true, reason: "NOT_CONNECTED" }, { headers })
  }

  // מנוחה מינימלית בין ריצות - אחרי פרסום אחרון החשבון "נח" לפחות REST_BREAK_MINUTES דקות (נראה אנושי, לא מכונה).
  if (!account.isPublishing && account.lastUsedAt && Date.now() - new Date(account.lastUsedAt).getTime() < restBreakMs) {
    return NextResponse.json({ skipped: true, reason: "REST_BREAK" }, { headers })
  }

  // שחרור כפוי של נעילה שנתקעה (timeout) - 5 דקות נוספות מעבר למגבלת זמן הריצה.
  if (account.isPublishing && account.publishingLockedAt) {
    const lockAgeMs = Date.now() - new Date(account.publishingLockedAt).getTime()
    if (lockAgeMs > maxRunDurationMs + 5 * 60 * 1000) {
      await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: false, publishingLockedAt: null } })
      account.isPublishing = false
    }
  }
  if (account.isPublishing) {
    return NextResponse.json({ skipped: true, reason: "ALREADY_RUNNING" }, { headers })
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
    where: { active: true, status: { in: ["PENDING", "RUNNING"] }, nextRunAt: { lte: new Date() } },
    orderBy: [{ nextRunAt: "asc" as const }, { createdAt: "asc" as const }],
    include: { post: true },
  }
  let schedule = await prisma.facebookSchedule.findFirst(dueScheduleQuery)
  let autopilot: Awaited<ReturnType<typeof runAutopilot>> | null = null
  if (!schedule) {
    // אין עבודה ידנית שממתינה - הטייס האוטומטי בוחר את המשרה הבאה מהלוח (חדשות קודם) ומתזמן אותה "עכשיו"
    try {
      autopilot = await runAutopilot()
      if (autopilot.enqueued) {
        console.log(`📘 Facebook autopilot: queued "${autopilot.title}" to ${autopilot.groupCount} groups`)
        schedule = await prisma.facebookSchedule.findFirst(dueScheduleQuery)
      }
    } catch (error) {
      console.error("[cron/facebook-publish] Autopilot failed:", error instanceof Error ? error.message : "unknown")
    }
  }
  if (!schedule) {
    return NextResponse.json({ skipped: true, reason: "NO_SCHEDULE_DUE", autopilot }, { headers })
  }

  await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: true, publishingLockedAt: new Date() } })
  await prisma.facebookSchedule.update({ where: { id: schedule.id }, data: { status: "RUNNING" } })

  const runId = `${schedule.id}-${Date.now()}`
  const allGroupIds: string[] = JSON.parse(schedule.groupIds)

  // קבוצות שעוד לא עברו בהצלחה ב-runId הזה (מאפשר המשכיות אם ריצה קודמת נעצרה באמצע)
  const alreadyLogged = await prisma.facebookPublishLog.findMany({
    where: { scheduleId: schedule.id, status: { in: ["SUCCESS", "FAILED"] } },
    select: { groupId: true, status: true },
  })
  const alreadyPublishedGroupIds = new Set(alreadyLogged.filter((l) => l.status === "SUCCESS").map((l) => l.groupId))
  // קבוצה שנכשלה MAX_ATTEMPTS_PER_GROUP פעמים נזנחת - אחרת התזמון ינסה אותה כל 10 דקות לנצח ויחסום את כל התור.
  const failureCounts = new Map<string, number>()
  for (const log of alreadyLogged) if (log.status === "FAILED") failureCounts.set(log.groupId, (failureCounts.get(log.groupId) ?? 0) + 1)
  const givenUpGroupIds = new Set(allGroupIds.filter((id) => !alreadyPublishedGroupIds.has(id) && (failureCounts.get(id) ?? 0) >= MAX_ATTEMPTS_PER_GROUP))
  const pendingGroupIds = allGroupIds.filter((id) => !alreadyPublishedGroupIds.has(id) && !givenUpGroupIds.has(id))

  const groupsThisRun = pendingGroupIds.slice(0, Math.min(maxGroupsPerRun, remainingToday))
  const groups = await prisma.facebookGroup.findMany({ where: { id: { in: groupsThisRun }, active: true } })

  // טלפון המגייס חייב להופיע בכל פוסט שיוצא - שכבת הגנה אחרונה לפני הפרסום בפועל (גם לפוסטים שנכתבו ידנית/שודרגו ב-AI).
  const content = ensureRecruiterPhoneInPost(
    schedule.post.useEnhanced && schedule.post.enhancedContent ? schedule.post.enhancedContent : schedule.post.originalContent
  )
  const mediaUrls: string[] = schedule.post.mediaUrls ? JSON.parse(schedule.post.mediaUrls) : []

  let browser: Browser | undefined
  let successCount = 0
  let blockedDetected = false

  try {
    browser = await launchFacebookBrowser()
    const storageStateJson = decryptFacebookSession(account.encryptedSession)
    const context = await createFacebookContext(browser, storageStateJson)
    let publishingSince = Date.now() // תחילת רצף הפרסום הנוכחי (מתאפס אחרי כל הפסקה)
    let pausedMs = 0 // זמן הפסקות - לא נספר במגבלת זמן הריצה

    for (const group of groups) {
      if (Date.now() - startedAt - pausedMs > maxRunDurationMs) break // תקרת זמן ריצה - הקבוצות שנותרו ימתינו לריצה הבאה
      if (!isWithinPublishWindow()) break // הגענו ל-22:00 - עוצרים; ההמשך ימתין ל-06:00 מחר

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

      if (result.blocked) {
        blockedDetected = true
        await prisma.facebookPublishLog.updateMany({
          where: { scheduleId: schedule.id, groupId: group.id, runId },
          data: { status: "FAILED", completedAt: new Date(), errorMessage: "BLOCKED_INDICATOR" },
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
        await prisma.facebookAccount.update({ where: { id: account.id }, data: { publishesToday, lastUsedAt: new Date() } })
      }

      if (group.id !== groups[groups.length - 1]?.id) {
        await sleep(randomDelayMs(delayMinSeconds, delayMaxSeconds))
      }
    }
  } catch (error) {
    console.error("[cron/facebook-publish] Run failed:", error instanceof Error ? error.message : "unknown")
  } finally {
    await browser?.close().catch(() => {})
  }

  const totalPublishedSoFar = alreadyPublishedGroupIds.size + successCount
  // קבוצות שנכשלו גם בריצה הזו ונגמרו להן הניסיונות
  for (const group of groups) {
    if (!alreadyPublishedGroupIds.has(group.id) && (failureCounts.get(group.id) ?? 0) + 1 >= MAX_ATTEMPTS_PER_GROUP) {
      const succeededNow = await prisma.facebookPublishLog.count({ where: { scheduleId: schedule.id, groupId: group.id, runId, status: "SUCCESS" } })
      if (succeededNow === 0) givenUpGroupIds.add(group.id)
    }
  }
  const allDone = totalPublishedSoFar + givenUpGroupIds.size >= allGroupIds.length

  if (blockedDetected) {
    await prisma.facebookAccount.update({ where: { id: account.id }, data: { status: "SUSPECTED_BLOCKED", isPublishing: false, publishingLockedAt: null } })
    await prisma.facebookSchedule.updateMany({ where: { active: true }, data: { active: false, blockedReason: "SUSPECTED_BLOCK" } })
    await notifyAdmins(
      "חשד לחסימת חשבון פייסבוק - הפרסום הושבת",
      "זוהה סימן חסימה (checkpoint/captcha) בזמן פרסום. כל התזמונים הושבתו אוטומטית. יש לחבר מחדש את החשבון לפני המשך."
    )
    return NextResponse.json({ blocked: true, successCount, scheduleId: schedule.id }, { headers })
  }

  await prisma.facebookAccount.update({ where: { id: account.id }, data: { isPublishing: false, publishingLockedAt: null } })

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
