/**
 * תור שליחת מייל מתוזמנת ל"קמפיין" גיוס לקוחות: שולח הודעה אחת כל מספר דקות
 * קבוע, רק בתוך שעות עבודה מוגדרות (ברירת מחדל 08:00-19:00), עם מחזורי
 * עבודה/הפסקה (ברירת מחדל 90 דק' עבודה / 60 דק' הפסקה). אם לא מספיק להשלים
 * את כל הרשימה באותו יום, ממשיך אוטומטית באותו דפוס למחרת.
 *
 * שונה מ-client-outreach-queue.ts (וואטסאפ אוטומטי): שם הפיזור הוא "שעות ספרד
 * אחידות" ללא הפסקות; כאן יש דרישה מפורשת לחלונות עבודה/הפסקה וטווח שעות יומי.
 */
import { prisma } from './prisma'
import { isValidEmail, maskEmail } from './client-outreach'
import { getActiveGmailSenderAddress, sendViaGmailApi } from './gmail-send'
import { sendCrmEmail } from './email-sender'

export const DEFAULT_DAILY_START_HOUR = 8
export const DEFAULT_DAILY_END_HOUR = 19
export const DEFAULT_INTERVAL_MINUTES = 4
export const DEFAULT_WORK_MINUTES = 90
export const DEFAULT_BREAK_MINUTES = 60
export const MAX_EMAIL_QUEUE_TARGETS = 2000

export interface WorkBreakScheduleOptions {
  dailyStartHour?: number
  dailyEndHour?: number
  intervalMinutes?: number
  workMinutes?: number
  breakMinutes?: number
}

type ResolvedScheduleOptions = Required<WorkBreakScheduleOptions>

function resolveOptions(options: WorkBreakScheduleOptions): ResolvedScheduleOptions {
  return {
    dailyStartHour: options.dailyStartHour ?? DEFAULT_DAILY_START_HOUR,
    dailyEndHour: options.dailyEndHour ?? DEFAULT_DAILY_END_HOUR,
    intervalMinutes: options.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
    workMinutes: options.workMinutes ?? DEFAULT_WORK_MINUTES,
    breakMinutes: options.breakMinutes ?? DEFAULT_BREAK_MINUTES,
  }
}

function dateAtHour(reference: Date, hour: number): Date {
  const d = new Date(reference)
  d.setHours(hour, 0, 0, 0)
  return d
}

/** בונה את רשימת חלונות העבודה (ללא ההפסקות) ליום נתון, חתוכים לגבול שעת הסיום. */
function buildDailyWorkWindows(day: Date, opts: ResolvedScheduleOptions): Array<{ start: Date; end: Date }> {
  const dayEnd = dateAtHour(day, opts.dailyEndHour)
  const windows: Array<{ start: Date; end: Date }> = []
  let cursor = dateAtHour(day, opts.dailyStartHour)

  while (cursor < dayEnd) {
    const workEndMs = Math.min(cursor.getTime() + opts.workMinutes * 60000, dayEnd.getTime())
    const workEnd = new Date(workEndMs)
    windows.push({ start: new Date(cursor), end: workEnd })
    cursor = new Date(workEnd.getTime() + opts.breakMinutes * 60000)
  }

  return windows
}

/**
 * מחשב `count` זמני שליחה, במרווח intervalMinutes אחד מהשני, רק בתוך חלונות
 * עבודה (ללא הפסקות), ממשיך לימים הבאים לפי אותו דפוס עד שמספיק הזמנים נוצרו.
 * אם startAt נמצא כבר בתוך חלון עבודה, הזמן הראשון מעוגל קדימה לרשת ה-4 דקות
 * הקרובה (לא שולח "בעבר").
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

  let dayCursor = new Date(startAt)
  let safetyDays = 0
  const MAX_SAFETY_DAYS = 3650 // הגנה קיצונית מפני לולאה אינסופית - לא אמור לקרות בפועל

  while (times.length < count && safetyDays < MAX_SAFETY_DAYS) {
    safetyDays += 1
    const windows = buildDailyWorkWindows(dayCursor, opts)

    for (const win of windows) {
      let t = win.start
      if (t < startAt) {
        const diffMs = startAt.getTime() - t.getTime()
        const steps = Math.ceil(diffMs / intervalMs)
        t = new Date(t.getTime() + steps * intervalMs)
      }
      while (t < win.end && times.length < count) {
        times.push(new Date(t))
        t = new Date(t.getTime() + intervalMs)
      }
      if (times.length >= count) break
    }

    const nextDay = new Date(dayCursor)
    nextDay.setDate(nextDay.getDate() + 1)
    dayCursor = nextDay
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
  const schedule = computeWorkBreakSchedule(targets.length, new Date(), options)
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

function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

export async function getClientEmailOutreachQueueSummary() {
  const [pending, sentToday, failedToday, nextItem] = await Promise.all([
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'QUEUED' } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'SENT', sentAt: { gte: startOfToday() } } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'FAILED', sentAt: { gte: startOfToday() } } }),
    prisma.clientEmailOutreachQueueItem.findFirst({
      where: { status: 'QUEUED' },
      orderBy: { scheduledAt: 'asc' },
    }),
  ])

  return {
    pending,
    sentToday,
    failedToday,
    nextScheduledAt: nextItem?.scheduledAt ?? null,
  }
}

/**
 * שולח מייל יחיד ללקוח פוטנציאלי: Gmail API אם מחובר, אחרת SMTP/Resend.
 * מכבד סימון "לא רלוונטי" בליד, ומעדכן/יוצר ליד + לוג שליחה בהתאם לתוצאה.
 * עותק עצמאי של אותה לוגיקה שב-send-client-email/route.ts (לא משותף בכוונה,
 * כדי לא לפתוח מחדש קובץ שכבר נסקר/נבדק בנפרד - ראה הערה בהיסטוריית הקומיטים).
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

  const html = `
    <div dir="rtl" style="font-family: Arial, sans-serif; font-size: 16px; line-height: 1.6;">
      ${item.message.replace(/\n/g, '<br>')}
    </div>
  `

  try {
    const gmailSenderAddress = await getActiveGmailSenderAddress()
    if (gmailSenderAddress) {
      await sendViaGmailApi({ to: item.targetEmail, subject: item.subject, html, text: item.message, fromName: '22JOBS' })
    } else {
      await sendCrmEmail({
        from: `"22JOBS" <${process.env.SMTP_USER || process.env.EMAIL_FROM || 'noreply@22jobs.co.il'}>`,
        to: item.targetEmail,
        subject: item.subject,
        html,
        text: item.message,
      })
    }

    await prisma.clientLead
      .upsert({
        where: { email: emailLower },
        create: {
          name: item.targetName,
          email: emailLower,
          source: 'email_send',
          status: 'contacted',
          lastContactedAt: new Date(),
        },
        update: {
          name: existingLead?.name || item.targetName,
          status: !existingLead || existingLead.status === 'new' ? 'contacted' : existingLead.status,
          lastContactedAt: new Date(),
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
 * מריץ מה-cron (כל דקה): שולח יעדים שהגיע זמנם. תפיסה אטומית (QUEUED->PROCESSING)
 * מונעת שליחה כפולה אם ריצת cron קודמת לא הספיקה לסיים. ריפוי עצמי לפריטים
 * שנתקעו ב-PROCESSING (קריסת שרת באמצע שליחה).
 */
export async function processDueClientEmailOutreachQueue(): Promise<{
  processed: number
  sent: number
  failed: number
  skipped: number
}> {
  const staleCutoff = new Date(Date.now() - 10 * 60 * 1000)
  await prisma.clientEmailOutreachQueueItem.updateMany({
    where: { status: 'PROCESSING', scheduledAt: { lte: staleCutoff } },
    data: { status: 'QUEUED' },
  })

  const dueItems = await prisma.clientEmailOutreachQueueItem.findMany({
    where: { status: 'QUEUED', scheduledAt: { lte: new Date() } },
    orderBy: { scheduledAt: 'asc' },
    select: { id: true },
  })

  if (dueItems.length === 0) {
    return { processed: 0, sent: 0, failed: 0, skipped: 0 }
  }

  const dueIds = dueItems.map((item) => item.id)
  await prisma.clientEmailOutreachQueueItem.updateMany({
    where: { id: { in: dueIds }, status: 'QUEUED' },
    data: { status: 'PROCESSING' },
  })
  const claimedItems = await prisma.clientEmailOutreachQueueItem.findMany({
    where: { id: { in: dueIds }, status: 'PROCESSING' },
    orderBy: { scheduledAt: 'asc' },
  })

  let sent = 0
  let failed = 0
  let skipped = 0

  for (const item of claimedItems) {
    const result = await sendOneQueuedEmail(item)

    if (result.status === 'sent') {
      await prisma.clientEmailOutreachQueueItem.update({
        where: { id: item.id },
        data: { status: 'SENT', sentAt: new Date() },
      })
      sent += 1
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
    }

    // השהייה קצרה בין הודעות באותו tick - נדיר שיש יותר מאחת (המרווח הרגיל הוא 4 דק'),
    // אבל אם יש פיגור (drift) שמצטבר כמה פריטים, לא שולחים הכל בבת אחת.
    if (claimedItems.length > 1) {
      await new Promise((resolve) => setTimeout(resolve, 500 + Math.random() * 1000))
    }
  }

  return { processed: claimedItems.length, sent, failed, skipped }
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
