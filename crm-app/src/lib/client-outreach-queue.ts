/**
 * תור שליחה מדורגת לערוץ "וואטסאפ אוטומטי" - מפזר רשימת יעדים על פני שעות/ימים
 * כדי להישמע אנושי ולא כמו בוט ששולח הכל בבת אחת. ראה CLIENT_OUTREACH_SETUP.md.
 */
import { prisma } from './prisma'
import { maskPhone } from './client-outreach'
import { sendWhatsAppWebText, getWhatsAppWebStatus } from './whatsapp-web-client'

export const DEFAULT_DAILY_LIMIT = 40
export const DEFAULT_SPREAD_HOURS = 6

/** קצב קשיח מצד השרת - לא תלוי במה שה-UI שלח, כדי שלא נחרוג גם בטעות. */
function getDailyCap(): number {
  const raw = Number(process.env.CLIENT_OUTREACH_WHATSAPP_WEB_DAILY_CAP)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DAILY_LIMIT
}

function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

/** מחשב זמני שליחה מפוזרים: היעד הראשון של כל יום כמעט מיידי, השאר פרוסים על פני spreadHours, עם ג'יטר קל. */
export function computeOutreachSchedule(
  count: number,
  dailyLimit: number,
  spreadHours: number,
  startAt: Date = new Date()
): Date[] {
  const perDaySpreadMs = Math.max(spreadHours, 0.1) * 60 * 60 * 1000
  const safeDailyLimit = Math.max(1, Math.floor(dailyLimit))
  const times: Date[] = []

  for (let i = 0; i < count; i++) {
    const dayIndex = Math.floor(i / safeDailyLimit)
    const posInDay = i % safeDailyLimit
    const denom = Math.max(safeDailyLimit - 1, 1)
    const fraction = safeDailyLimit === 1 ? 0 : posInDay / denom
    const slotWidthMs = perDaySpreadMs / safeDailyLimit
    const jitterMs = (Math.random() - 0.5) * 2 * slotWidthMs * 0.3
    const dayBase = startAt.getTime() + dayIndex * 24 * 60 * 60 * 1000
    times.push(new Date(dayBase + fraction * perDaySpreadMs + jitterMs))
  }

  return times
}

export interface EnqueueTarget {
  name: string | null
  phone: string // מנורמל כבר (972XXXXXXXXX)
}

export async function enqueueClientOutreachTargets(
  targets: EnqueueTarget[],
  message: string,
  opts: { dailyLimit: number; spreadHours: number }
) {
  const schedule = computeOutreachSchedule(targets.length, opts.dailyLimit, opts.spreadHours)
  await prisma.clientOutreachQueueItem.createMany({
    data: targets.map((t, i) => ({
      channel: 'whatsapp-web',
      targetName: t.name,
      targetPhone: t.phone,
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

export async function getClientOutreachQueueSummary() {
  const [pending, sentToday, failedToday, nextItem] = await Promise.all([
    prisma.clientOutreachQueueItem.count({ where: { channel: 'whatsapp-web', status: 'QUEUED' } }),
    prisma.clientOutreachQueueItem.count({
      where: { channel: 'whatsapp-web', status: 'SENT', sentAt: { gte: startOfToday() } },
    }),
    prisma.clientOutreachQueueItem.count({
      where: { channel: 'whatsapp-web', status: 'FAILED', sentAt: { gte: startOfToday() } },
    }),
    prisma.clientOutreachQueueItem.findFirst({
      where: { channel: 'whatsapp-web', status: 'QUEUED' },
      orderBy: { scheduledAt: 'asc' },
    }),
  ])

  return {
    pending,
    sentToday,
    failedToday,
    dailyCap: getDailyCap(),
    nextScheduledAt: nextItem?.scheduledAt ?? null,
  }
}

/**
 * מריץ מה-cron (כל כמה דקות): שולח יעדים שהגיע זמנם, בלי לחרוג מהתקרה היומית,
 * עם השהייה אקראית קצרה בין הודעה להודעה בתוך אותו tick.
 */
export async function processDueClientOutreachQueue(): Promise<{
  processed: number
  sent: number
  failed: number
  skippedReason?: string
}> {
  const { status } = getWhatsAppWebStatus()
  if (status !== 'connected') {
    return { processed: 0, sent: 0, failed: 0, skippedReason: 'not connected' }
  }

  const dailyCap = getDailyCap()
  const sentToday = await prisma.clientOutreachQueueItem.count({
    where: { channel: 'whatsapp-web', status: 'SENT', sentAt: { gte: startOfToday() } },
  })
  const remainingBudget = dailyCap - sentToday
  if (remainingBudget <= 0) {
    return { processed: 0, sent: 0, failed: 0, skippedReason: 'daily cap reached' }
  }

  const dueItems = await prisma.clientOutreachQueueItem.findMany({
    where: { channel: 'whatsapp-web', status: 'QUEUED', scheduledAt: { lte: new Date() } },
    orderBy: { scheduledAt: 'asc' },
    take: remainingBudget,
    select: { id: true },
  })

  if (dueItems.length === 0) {
    return { processed: 0, sent: 0, failed: 0 }
  }

  // תפיסה אטומית: מסמן PROCESSING רק פריטים שעדיין QUEUED, כדי שריצות cron
  // חופפות (אם tick קודם לא הספיק לסיים תוך 5 דקות) לא ישלחו את אותה הודעה פעמיים.
  const dueIds = dueItems.map((item) => item.id)
  await prisma.clientOutreachQueueItem.updateMany({
    where: { id: { in: dueIds }, status: 'QUEUED' },
    data: { status: 'PROCESSING' },
  })
  const claimedItems = await prisma.clientOutreachQueueItem.findMany({
    where: { id: { in: dueIds }, status: 'PROCESSING' },
    orderBy: { scheduledAt: 'asc' },
  })

  let sent = 0
  let failed = 0

  for (const item of claimedItems) {
    try {
      await sendWhatsAppWebText(item.targetPhone, item.message)
      await prisma.clientOutreachQueueItem.update({
        where: { id: item.id },
        data: { status: 'SENT', sentAt: new Date() },
      })
      await prisma.clientOutreachLog
        .create({
          data: {
            channel: 'whatsapp-web',
            targetName: item.targetName,
            targetValue: maskPhone(item.targetPhone),
            status: 'sent',
            messageSnapshot: item.message,
          },
        })
        .catch(() => {})
      sent += 1
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'שגיאה לא ידועה'
      await prisma.clientOutreachQueueItem.update({
        where: { id: item.id },
        data: { status: 'FAILED', errorReason: reason, sentAt: new Date() },
      })
      await prisma.clientOutreachLog
        .create({
          data: {
            channel: 'whatsapp-web',
            targetName: item.targetName,
            targetValue: maskPhone(item.targetPhone),
            status: 'failed',
            errorReason: reason,
          },
        })
        .catch(() => {})
      failed += 1
    }

    // השהייה אקראית קצרה בין הודעות - נראה אנושי יותר מאשר שליחה מיידית ברצף
    await new Promise((resolve) => setTimeout(resolve, 2000 + Math.random() * 4000))
  }

  return { processed: claimedItems.length, sent, failed }
}
