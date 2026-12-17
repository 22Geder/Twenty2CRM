/**
 * תור שליחת מייל מתוזמנת ל"קמפיין" גיוס לקוחות: שולח הודעה אחת כל מספר דקות
 * קבוע, רק בתוך שעות עבודה מוגדרות (ברירת מחדל 08:00-19:00 שעון ישראל), עם
 * מחזורי עבודה/הפסקה (ברירת מחדל 90 דק' עבודה / 60 דק' הפסקה) ותקרה יומית
 * (ברירת מחדל 50 ביום). מה שלא נכנס היום ממשיך אוטומטית באותו דפוס למחרת.
 *
 * שונה מ-client-outreach-queue.ts (וואטסאפ אוטומטי): שם הפיזור הוא "שעות ספרד
 * אחידות" ללא הפסקות; כאן יש דרישה מפורשת לחלונות עבודה/הפסקה וטווח שעות יומי.
 */
import { prisma } from './prisma'
import { buildClientOutreachEmailHtml, isValidEmail, maskEmail } from './client-outreach'
import { buildUnsubscribeUrl } from './client-outreach-unsubscribe'
import { sendViaGmailApi } from './gmail-send'
import { getOutreachAutomationSettings } from './client-outreach-settings'
import { emailOutreachPriority, evaluateLeadRelevance } from './client-lead-filter'

export const DEFAULT_DAILY_START_HOUR = 8
export const DEFAULT_DAILY_END_HOUR = 19
export const DEFAULT_INTERVAL_MINUTES = 4
export const DEFAULT_MIN_INTERVAL_MINUTES = 3
export const DEFAULT_MAX_INTERVAL_MINUTES = 5
export const DEFAULT_WORK_MINUTES = 90
export const DEFAULT_BREAK_MINUTES = 60
export const DEFAULT_DAILY_LIMIT = 90
export const MAX_EMAIL_QUEUE_TARGETS = 2000

// כל חישובי השעות נעשים בשעון ישראל במפורש (כולל שעון קיץ/חורף), כי שרת
// הפרודקשן רץ ב-UTC - בלי זה "08:00" היה יוצא 10:00/11:00 בפועל.
const SCHEDULE_TIME_ZONE = 'Asia/Jerusalem'

const zonedFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SCHEDULE_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

/** רכיבי התאריך/שעה של רגע נתון, כפי שהם נראים בשעון ישראל. */
export function getIsraelParts(date: Date): ZonedParts {
  const map: Record<string, number> = {}
  for (const part of zonedFormatter.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = Number(part.value)
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour,
    minute: map.minute,
    second: map.second,
  }
}

/** הרגע (UTC) שבו השעון בישראל מראה את התאריך והשעה הנתונים. day יכול לחרוג מסוף החודש. */
export function israelWallTimeToDate(year: number, month: number, day: number, hour: number): Date {
  const guess = Date.UTC(year, month - 1, day, hour)
  const p = getIsraelParts(new Date(guess))
  const offsetMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - guess
  return new Date(guess - offsetMs)
}

/** חצות (שעון ישראל) של היום שבו נמצא הרגע הנתון. */
export function startOfIsraelDay(date: Date = new Date()): Date {
  const p = getIsraelParts(date)
  return israelWallTimeToDate(p.year, p.month, p.day, 0)
}

// ימי פעילות: ראשון עד חמישי. לא פונים לעסקים בשישי ובשבת.
const WORK_DAYS = [0, 1, 2, 3, 4]

function isWorkDate(year: number, month: number, day: number): boolean {
  return WORK_DAYS.includes(new Date(Date.UTC(year, month - 1, day)).getUTCDay())
}

/** האם הרגע הנתון נופל ביום פעילות (א'-ה') לפי שעון ישראל. */
export function isIsraelWorkDay(date: Date = new Date()): boolean {
  const p = getIsraelParts(date)
  return isWorkDate(p.year, p.month, p.day)
}

export interface WorkBreakScheduleOptions {
  dailyStartHour?: number
  dailyEndHour?: number
  intervalMinutes?: number
  /** מרווח מינימלי/מקסימלי בדקות לפיזור אנושי משתנה (למשל 3-5 דקות). */
  minIntervalMinutes?: number
  maxIntervalMinutes?: number
  workMinutes?: number
  breakMinutes?: number
  /** מקסימום שליחות ביום קלנדרי (שעון ישראל). */
  dailyLimit?: number
  /** כמה שליחות כבר תפוסות ביום הראשון (נשלחו או מתוזמנות), כדי לא לחרוג מהתקרה. */
  usedOnFirstDay?: number
}

type ResolvedScheduleOptions = Required<WorkBreakScheduleOptions>

function resolveOptions(options: WorkBreakScheduleOptions): ResolvedScheduleOptions {
  const interval = options.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES
  const minInterval = options.minIntervalMinutes ?? (options.intervalMinutes !== undefined ? interval : DEFAULT_MIN_INTERVAL_MINUTES)
  const maxInterval = options.maxIntervalMinutes ?? (options.intervalMinutes !== undefined ? interval : DEFAULT_MAX_INTERVAL_MINUTES)
  return {
    dailyStartHour: options.dailyStartHour ?? DEFAULT_DAILY_START_HOUR,
    dailyEndHour: options.dailyEndHour ?? DEFAULT_DAILY_END_HOUR,
    intervalMinutes: interval,
    minIntervalMinutes: Math.max(1, Math.min(minInterval, maxInterval)),
    maxIntervalMinutes: Math.max(1, Math.max(minInterval, maxInterval)),
    workMinutes: options.workMinutes ?? DEFAULT_WORK_MINUTES,
    breakMinutes: options.breakMinutes ?? DEFAULT_BREAK_MINUTES,
    dailyLimit: Math.max(1, Math.floor(options.dailyLimit ?? DEFAULT_DAILY_LIMIT)),
    usedOnFirstDay: Math.max(0, Math.floor(options.usedOnFirstDay ?? 0)),
  }
}

interface IsraelDay {
  year: number
  month: number
  day: number
}

/** בונה את רשימת חלונות העבודה (ללא ההפסקות) ליום נתון, חתוכים לגבול שעת הסיום. */
function buildDailyWorkWindows(day: IsraelDay, opts: ResolvedScheduleOptions): Array<{ start: Date; end: Date }> {
  const dayEnd = israelWallTimeToDate(day.year, day.month, day.day, opts.dailyEndHour)
  const windows: Array<{ start: Date; end: Date }> = []
  let cursor = israelWallTimeToDate(day.year, day.month, day.day, opts.dailyStartHour)

  while (cursor < dayEnd) {
    const workEndMs = Math.min(cursor.getTime() + opts.workMinutes * 60000, dayEnd.getTime())
    const workEnd = new Date(workEndMs)
    windows.push({ start: new Date(cursor), end: workEnd })
    cursor = new Date(workEnd.getTime() + opts.breakMinutes * 60000)
  }

  return windows
}

function nextStepMs(opts: ResolvedScheduleOptions): number {
  const min = opts.minIntervalMinutes
  const max = opts.maxIntervalMinutes
  if (min >= max) return min * 60000
  const minutes = min + Math.floor(Math.random() * (max - min + 1))
  return minutes * 60000
}

/**
 * מחשב `count` זמני שליחה, במרווח אנושי משתנה (ברירת מחדל 3-5 דקות) אחד מהשני,
 * רק בתוך חלונות עבודה (ללא הפסקות, כולל הפסקת צהריים 12:00-13:00) בשעון ישראל,
 * ולא יותר מ-dailyLimit ביום. ממשיך לימים הבאים לפי אותו דפוס עד שמספיק הזמנים נוצרו.
 */
export function computeWorkBreakSchedule(
  count: number,
  startAt: Date = new Date(),
  options: WorkBreakScheduleOptions = {}
): Date[] {
  if (count <= 0) return []
  const opts = resolveOptions(options)
  const intervalMs = Math.max(opts.intervalMinutes, 1) * 60000
  const times: Date[] = []

  const first = getIsraelParts(startAt)
  const MAX_SAFETY_DAYS = 3650 // הגנה קיצונית מפני לולאה אינסופית - לא אמור לקרות בפועל

  for (let dayOffset = 0; times.length < count && dayOffset < MAX_SAFETY_DAYS; dayOffset++) {
    if (!isWorkDate(first.year, first.month, first.day + dayOffset)) continue
    let remainingToday = opts.dailyLimit - (dayOffset === 0 ? opts.usedOnFirstDay : 0)
    if (remainingToday <= 0) continue

    const windows = buildDailyWorkWindows(
      { year: first.year, month: first.month, day: first.day + dayOffset },
      opts
    )

    for (const win of windows) {
      let t = win.start
      if (t < startAt) {
        const diffMs = startAt.getTime() - t.getTime()
        const steps = Math.ceil(diffMs / intervalMs)
        t = new Date(t.getTime() + steps * intervalMs)
      }
      while (t < win.end && times.length < count && remainingToday > 0) {
        times.push(new Date(t))
        remainingToday -= 1
        t = new Date(t.getTime() + nextStepMs(opts))
      }
      if (times.length >= count || remainingToday <= 0) break
    }
  }

  return times
}

export interface EmailQueueTarget {
  name: string | null
  email: string // מנורמל כבר (lowercase, תקין)
}

export async function enqueueClientEmailOutreachTargets(
  targets: EmailQueueTarget[],
  subject: string,
  message: string,
  options: WorkBreakScheduleOptions = {}
) {
  const intervalMs = Math.max(options.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES, 1) * 60000
  const now = new Date()

  // רשימה חדשה מתחילה אחרי מה שכבר ממתין בתור, כדי ששתי רשימות לא ייצאו במקביל
  // ויחרגו מהקצב או מהתקרה היומית.
  const lastQueued = await prisma.clientEmailOutreachQueueItem.findFirst({
    where: { status: { in: ['QUEUED', 'PROCESSING'] } },
    orderBy: { scheduledAt: 'desc' },
    select: { scheduledAt: true },
  })
  const afterQueue = lastQueued ? new Date(lastQueued.scheduledAt.getTime() + intervalMs) : now
  const startAt = afterQueue > now ? afterQueue : now

  const dayStart = startOfIsraelDay(startAt)
  const dayEnd = new Date(dayStart.getTime() + 36 * 60 * 60 * 1000)
  const nextDayStart = startOfIsraelDay(dayEnd)
  const usedOnFirstDay = await prisma.clientEmailOutreachQueueItem.count({
    where: {
      OR: [
        { status: 'SENT', sentAt: { gte: dayStart, lt: nextDayStart } },
        { status: { in: ['QUEUED', 'PROCESSING'] }, scheduledAt: { gte: dayStart, lt: nextDayStart } },
      ],
    },
  })

  const schedule = computeWorkBreakSchedule(targets.length, startAt, { ...options, usedOnFirstDay })
  await prisma.clientEmailOutreachQueueItem.createMany({
    data: targets.map((t, i) => ({
      targetName: t.name,
      targetEmail: t.email,
      subject,
      message,
      status: 'QUEUED',
      scheduledAt: schedule[i],
    })),
  })

  return {
    queued: targets.length,
    firstScheduledAt: schedule[0] ?? null,
    lastScheduledAt: schedule[schedule.length - 1] ?? null,
  }
}

export async function getClientEmailOutreachQueueSummary() {
  const todayStart = startOfIsraelDay()
  const [pending, sentToday, failedToday, nextItem] = await Promise.all([
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'QUEUED' } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'SENT', sentAt: { gte: todayStart } } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'FAILED', sentAt: { gte: todayStart } } }),
    prisma.clientEmailOutreachQueueItem.findFirst({
      where: { status: 'QUEUED' },
      orderBy: { scheduledAt: 'asc' },
    }),
  ])

  return {
    pending,
    sentToday,
    failedToday,
    dailyLimit: DEFAULT_DAILY_LIMIT,
    nextScheduledAt: nextItem?.scheduledAt ?? null,
  }
}

/**
 * שולח מייל יחיד ללקוח פוטנציאלי דרך Gmail API, מתיבת השולח הנעולה בלבד.
 * מכבד סימון "לא רלוונטי" בליד, ומעדכן/יוצר ליד + לוג שליחה בהתאם לתוצאה.
 */
async function sendOneQueuedEmail(item: {
  id: string
  targetName: string | null
  targetEmail: string
  subject: string
  message: string
}): Promise<{ status: 'sent' | 'skipped' | 'failed'; reason?: string }> {
  const emailLower = item.targetEmail.toLowerCase()
  const existingLead = await prisma.clientLead.findUnique({ where: { email: emailLower } }).catch(() => null)

  if (existingLead?.status === 'not_relevant') {
    await prisma.clientOutreachLog
      .create({
        data: {
          channel: 'email',
          targetName: item.targetName,
          targetValue: maskEmail(item.targetEmail),
          status: 'skipped',
          errorReason: 'ליד מסומן כלא רלוונטי',
        },
      })
      .catch(() => {})
    return { status: 'skipped', reason: 'ליד מסומן כלא רלוונטי' }
  }

  // בדיקה נוספת רגע לפני השליחה: אם הליד כבר קיבל מייל פנייה (למשל בשליחה מיידית
  // אחרי שנכנס לתור), לא שולחים לו שוב.
  if (existingLead?.emailSentAt) {
    return { status: 'skipped', reason: 'הליד כבר קיבל מייל פנייה' }
  }

  // הגנת רלוונטיות אחודה רגע לפני השליחה (חוסם גם מיילים שכבר ישבו בתור כמו בנייה/מנהלי פרויקט/Mobileye)
  const rel = evaluateLeadRelevance({
    name: existingLead?.name || item.targetName,
    email: item.targetEmail,
    jobType: existingLead?.jobType,
    notes: existingLead?.notes,
  })
  if (!rel.relevant) {
    const reason = `סונן אוטומטית: ${rel.reason || 'לא רלוונטי'}`
    await prisma.clientOutreachLog
      .create({
        data: {
          channel: 'email',
          targetName: item.targetName,
          targetValue: maskEmail(item.targetEmail),
          status: 'skipped',
          errorReason: reason,
        },
      })
      .catch(() => {})
    if (existingLead) {
      const updatedNotes = existingLead.notes
        ? existingLead.notes.includes(reason)
          ? existingLead.notes
          : `${existingLead.notes}\n${reason}`
        : reason
      await prisma.clientLead
        .update({
          where: { id: existingLead.id },
          data: { status: 'not_relevant', autoCallEnabled: false, notes: updatedNotes },
        })
        .catch(() => {})
    }
    return { status: 'skipped', reason }
  }

  const unsubscribeUrl = buildUnsubscribeUrl(item.targetEmail)
  const html = buildClientOutreachEmailHtml(item.message, { recipientEmail: item.targetEmail })

  try {
    await sendViaGmailApi({
      to: item.targetEmail,
      subject: item.subject,
      html,
      text: item.message,
      fromName: '22JOBS',
      unsubscribeUrl,
    })

    await prisma.clientLead
      .upsert({
        where: { email: emailLower },
        create: {
          name: item.targetName,
          email: emailLower,
          source: 'email_send',
          status: 'contacted',
          lastContactedAt: new Date(),
          emailSentAt: new Date(),
        },
        update: {
          name: existingLead?.name || item.targetName,
          status: !existingLead || existingLead.status === 'new' ? 'contacted' : existingLead.status,
          lastContactedAt: new Date(),
          emailSentAt: new Date(),
        },
      })
      .catch(() => {})

    await prisma.clientOutreachLog
      .create({
        data: {
          channel: 'email',
          targetName: item.targetName,
          targetValue: maskEmail(item.targetEmail),
          status: 'sent',
          messageSnapshot: `${item.subject}\n\n${item.message}`,
        },
      })
      .catch(() => {})

    return { status: 'sent' }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'שגיאה לא ידועה'
    await prisma.clientOutreachLog
      .create({
        data: {
          channel: 'email',
          targetName: item.targetName,
          targetValue: maskEmail(item.targetEmail),
          status: 'failed',
          errorReason: reason,
        },
      })
      .catch(() => {})
    return { status: 'failed', reason }
  }
}

/**
 * מריץ מה-cron (כל דקה): שולח לכל היותר מייל אחד בכל ריצה, רק בתוך שעות העבודה
 * (שעון ישראל) ורק אם לא הגענו לתקרה היומית. כך גם אחרי השבתה של השרת הצבר לא
 * יוצא בבת אחת או בלילה. תפיסה אטומית (QUEUED->PROCESSING) מונעת שליחה כפולה.
 */
export async function processDueClientEmailOutreachQueue(now: Date = new Date()): Promise<{
  processed: number
  sent: number
  failed: number
  skipped: number
  skippedReason?: string
}> {
  const idle = { processed: 0, sent: 0, failed: 0, skipped: 0 }

  const { hour } = getIsraelParts(now)
  if (!isIsraelWorkDay(now)) {
    return { ...idle, skippedReason: 'not a work day' }
  }
  if (hour < DEFAULT_DAILY_START_HOUR || hour >= DEFAULT_DAILY_END_HOUR) {
    return { ...idle, skippedReason: 'outside working hours' }
  }

  const settings = await getOutreachAutomationSettings()
  if (settings.emailPaused) {
    return { ...idle, skippedReason: 'paused' }
  }

  // פריט שנתקע באמצע שליחה (קריסת שרת) מסומן כנכשל ולא נשלח שוב, כדי שלקוח
  // לעולם לא יקבל את אותו מייל פעמיים.
  const staleCutoff = new Date(now.getTime() - 10 * 60 * 1000)
  await prisma.clientEmailOutreachQueueItem.updateMany({
    where: { status: 'PROCESSING', scheduledAt: { lte: staleCutoff } },
    data: { status: 'FAILED', errorReason: 'נתקע באמצע שליחה', sentAt: now },
  })

  const sentToday = await prisma.clientEmailOutreachQueueItem.count({
    where: { status: 'SENT', sentAt: { gte: startOfIsraelDay(now) } },
  })
  if (sentToday >= DEFAULT_DAILY_LIMIT) {
    return { ...idle, skippedReason: 'daily limit reached' }
  }

  // שומר על המרווח בין מיילים גם כשיש צבר (למשל אחרי השהיה), כדי שלא ייצאו ברצף.
  const lastSent = await prisma.clientEmailOutreachQueueItem.findFirst({
    where: { status: 'SENT', sentAt: { not: null } },
    orderBy: { sentAt: 'desc' },
    select: { sentAt: true },
  })
  const minGapMs = DEFAULT_MIN_INTERVAL_MINUTES * 60000 - 30000
  if (lastSent?.sentAt && now.getTime() - lastSent.sentAt.getTime() < minGapMs) {
    return { ...idle, skippedReason: 'waiting for interval' }
  }

  let processed = 0
  let sent = 0
  let failed = 0
  let skipped = 0
  const MAX_SKIPS_PER_TICK = 25

  for (let attempt = 0; attempt < MAX_SKIPS_PER_TICK; attempt++) {
    // בניסיון הראשון לוקחים רק פריט שהגיע זמנו; אם דילגנו על פריט של ה-slot הנוכחי,
    // לוקחים מיד את הפריט הבא בתור כדי שפריטים מסוננים לא יבזבזו חלונות זמן של 4 דקות.
    const nextCandidate = await prisma.clientEmailOutreachQueueItem.findFirst({
      where: attempt === 0 ? { status: 'QUEUED', scheduledAt: { lte: now } } : { status: 'QUEUED' },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    })

    if (!nextCandidate) {
      break
    }

    const claimed = await prisma.clientEmailOutreachQueueItem.updateMany({
      where: { id: nextCandidate.id, status: 'QUEUED' },
      data: { status: 'PROCESSING' },
    })
    if (claimed.count === 0) {
      continue
    }

    const item = await prisma.clientEmailOutreachQueueItem.findUnique({
      where: { id: nextCandidate.id },
    })
    if (!item || item.status !== 'PROCESSING') {
      continue
    }

    processed += 1
    const result = await sendOneQueuedEmail(item)

    if (result.status === 'sent') {
      await prisma.clientEmailOutreachQueueItem.update({
        where: { id: item.id },
        data: { status: 'SENT', sentAt: new Date() },
      })
      sent += 1
      break
    } else if (result.status === 'skipped') {
      await prisma.clientEmailOutreachQueueItem.update({
        where: { id: item.id },
        data: { status: 'SKIPPED', errorReason: result.reason, sentAt: new Date() },
      })
      skipped += 1
    } else {
      await prisma.clientEmailOutreachQueueItem.update({
        where: { id: item.id },
        data: { status: 'FAILED', errorReason: result.reason, sentAt: new Date() },
      })
      failed += 1
      break
    }
  }

  return { processed, sent, failed, skipped }
}

/**
 * מתזמן מחדש את כל המיילים שעדיין ממתינים בתור (QUEUED) לפי הקצב והתקרה העדכניים:
 * מסיר מהתור לידים שכבר נשלחו או לא רלוונטיים, וממיין כך שכל אנשי ה-HR/גיוס יהיו ראשונים.
 */
export async function rescheduleQueuedClientEmails(now: Date = new Date()) {
  const queuedItems = await prisma.clientEmailOutreachQueueItem.findMany({
    where: { status: 'QUEUED' },
    orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    select: { id: true, targetEmail: true, targetName: true, scheduledAt: true },
  })
  if (queuedItems.length === 0) {
    return { rescheduled: 0, skipped: 0, firstScheduledAt: null, lastScheduledAt: null }
  }

  const emails = [...new Set(queuedItems.map((q) => q.targetEmail.toLowerCase()))]
  const matchingLeads = await prisma.clientLead.findMany({
    where: { email: { in: emails } },
    select: { id: true, name: true, email: true, jobType: true, notes: true, status: true, emailSentAt: true },
  })
  const leadByEmail = new Map(
    matchingLeads.filter((l) => l.email).map((l) => [l.email!.toLowerCase(), l])
  )

  const eligible: Array<{ id: string; priority: number; origOrder: number }> = []
  const toSkip: Array<{ id: string; reason: string; leadId?: string; leadNotes?: string | null }> = []

  queuedItems.forEach((item, index) => {
    const email = item.targetEmail.toLowerCase()
    const lead = leadByEmail.get(email)

    if (lead?.status === 'not_relevant') {
      toSkip.push({ id: item.id, reason: 'ליד מסומן כלא רלוונטי' })
      return
    }
    if (lead?.emailSentAt) {
      toSkip.push({ id: item.id, reason: 'הליד כבר קיבל מייל פנייה' })
      return
    }

    const rel = evaluateLeadRelevance({
      name: lead?.name || item.targetName,
      email,
      jobType: lead?.jobType,
      notes: lead?.notes,
    })
    if (!rel.relevant) {
      toSkip.push({
        id: item.id,
        reason: `סונן אוטומטית: ${rel.reason || 'לא רלוונטי'}`,
        leadId: lead?.id,
        leadNotes: lead?.notes,
      })
      return
    }

    eligible.push({
      id: item.id,
      priority: emailOutreachPriority(rel),
      origOrder: index,
    })
  })

  if (toSkip.length > 0) {
    await Promise.all(
      toSkip.map((entry) =>
        prisma.clientEmailOutreachQueueItem.update({
          where: { id: entry.id },
          data: { status: 'SKIPPED', errorReason: entry.reason, sentAt: now },
        })
      )
    )
    const leadUpdates = toSkip.filter((entry) => entry.leadId)
    if (leadUpdates.length > 0) {
      await Promise.all(
        leadUpdates.map((entry) => {
          const updatedNotes = entry.leadNotes
            ? entry.leadNotes.includes(entry.reason)
              ? entry.leadNotes
              : `${entry.leadNotes}\n${entry.reason}`
            : entry.reason
          return prisma.clientLead
            .update({
              where: { id: entry.leadId! },
              data: { status: 'not_relevant', autoCallEnabled: false, notes: updatedNotes },
            })
            .catch(() => {})
        })
      )
    }
  }

  if (eligible.length === 0) {
    return { rescheduled: 0, skipped: toSkip.length, firstScheduledAt: null, lastScheduledAt: null }
  }

  eligible.sort((a, b) => a.priority - b.priority || a.origOrder - b.origOrder)

  const dayStart = startOfIsraelDay(now)
  const dayEnd = new Date(dayStart.getTime() + 36 * 60 * 60 * 1000)
  const nextDayStart = startOfIsraelDay(dayEnd)
  const usedOnFirstDay = await prisma.clientEmailOutreachQueueItem.count({
    where: {
      OR: [
        { status: 'SENT', sentAt: { gte: dayStart, lt: nextDayStart } },
        { status: 'PROCESSING', scheduledAt: { gte: dayStart, lt: nextDayStart } },
      ],
    },
  })

  const schedule = computeWorkBreakSchedule(eligible.length, now, { usedOnFirstDay })
  await Promise.all(
    eligible.map((item, i) =>
      prisma.clientEmailOutreachQueueItem.update({
        where: { id: item.id },
        data: { scheduledAt: schedule[i] },
      })
    )
  )

  return {
    rescheduled: eligible.length,
    skipped: toSkip.length,
    firstScheduledAt: schedule[0] ?? null,
    lastScheduledAt: schedule[schedule.length - 1] ?? null,
  }
}

/** מסנן ומנרמל רשימת יעדים גולמית (שם+מייל) - משאיר רק מיילים תקינים, מסיר כפילויות. */
export function normalizeEmailQueueTargets(
  raw: Array<{ name: string | null; value: string }>
): EmailQueueTarget[] {
  const seen = new Set<string>()
  const result: EmailQueueTarget[] = []
  for (const r of raw) {
    const email = r.value.trim().toLowerCase()
    if (!isValidEmail(email) || seen.has(email)) continue
    seen.add(email)
    result.push({ name: r.name, email })
  }
  return result.slice(0, MAX_EMAIL_QUEUE_TARGETS)
}
