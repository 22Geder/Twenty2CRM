/**
 * איסוף כל הנתונים של מערכת גיוס הלקוחות (לידים, מיילים, שיחות, אחוזי הצלחה).
 * משמש גם את /api/client-leads/stats (ללוח גיוס לקוחות) וגם את לוח הבקרה הראשי של האדמין,
 * כדי שכל המספרים יהיו מסונכרנים ממקור אחד.
 */
import { prisma } from './prisma'
import {
  DEFAULT_DAILY_END_HOUR,
  DEFAULT_DAILY_LIMIT,
  DEFAULT_DAILY_START_HOUR,
  DEFAULT_INTERVAL_MINUTES,
  startOfIsraelDay,
} from './client-email-outreach-queue'
import {
  CALL_DAILY_LIMIT,
  CALL_END_HOUR,
  CALL_MIN_GAP_MINUTES,
  CALL_START_HOUR,
} from './client-lead-calls'
import { LEAD_VIEWS, leadViewWhere } from './client-lead-views'
import { getOutreachAutomationSettings } from './client-outreach-settings'
import { getActiveGmailSenderAddress, getOutreachSenderEmail } from './gmail-send'
import { getReportRecipient } from './client-outreach-report'

export async function getClientOutreachStats(now: Date = new Date()) {
  const todayStart = startOfIsraelDay(now)

  const viewCounts = await Promise.all(
    LEAD_VIEWS.map((view) => prisma.clientLead.count({ where: leadViewWhere(view, now) }))
  )
  const views = Object.fromEntries(LEAD_VIEWS.map((view, i) => [view, viewCounts[i]]))

  const [
    emailsSentToday,
    emailsFailedToday,
    emailQueuePending,
    nextEmail,
    callsToday,
    answeredToday,
    noAnswerSettled,
    jobTypeRows,
    departments,
    settings,
    gmailSender,
    recruitedOfCalledCount,
  ] = await Promise.all([
    prisma.clientLead.count({ where: { emailSentAt: { gte: todayStart } } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'FAILED', sentAt: { gte: todayStart } } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'QUEUED' } }),
    prisma.clientEmailOutreachQueueItem.findFirst({
      where: { status: 'QUEUED' },
      orderBy: { scheduledAt: 'asc' },
      select: { scheduledAt: true },
    }),
    prisma.clientLead.count({ where: { voiceCallAttemptedAt: { gte: todayStart } } }),
    prisma.clientLead.count({
      where: { AND: [{ voiceCallAttemptedAt: { gte: todayStart } }, leadViewWhere('answered', now)] },
    }),
    prisma.clientLead.count({ where: leadViewWhere('no_answer', now) }),
    prisma.clientLead.groupBy({ by: ['jobType'], _count: { jobType: true } }),
    prisma.department.findMany({ select: { name: true }, orderBy: { name: 'asc' }, take: 100 }),
    getOutreachAutomationSettings(),
    getActiveGmailSenderAddress(),
    prisma.clientLead.count({ where: { AND: [leadViewWhere('recruited', now), leadViewWhere('called', now)] } }),
  ])

  const called = views.called
  const answered = views.answered
  const recruited = views.recruited

  const jobTypes = [
    ...new Set([
      ...departments.map((d) => d.name),
      ...jobTypeRows.map((row) => row.jobType).filter((value): value is string => Boolean(value)),
    ]),
  ]

  return {
    views,
    today: { emailsSent: emailsSentToday, emailsFailed: emailsFailedToday, calls: callsToday, answered: answeredToday },
    rates: {
      // אחוז מענה: מתוך שיחות שכבר יש להן תוצאה (ענו) או שעבר זמן ההמתנה בלי תוצאה
      answerRate: answered + noAnswerSettled > 0 ? answered / (answered + noAnswerSettled) : null,
      recruitedOfCalled: called > 0 ? recruitedOfCalledCount / called : null,
      recruitedOfCalledCount,
      recruitedOfAll: views.all > 0 ? recruited / views.all : null,
    },
    email: {
      pending: emailQueuePending,
      nextScheduledAt: nextEmail?.scheduledAt ?? null,
      dailyLimit: DEFAULT_DAILY_LIMIT,
      startHour: DEFAULT_DAILY_START_HOUR,
      endHour: DEFAULT_DAILY_END_HOUR,
      intervalMinutes: DEFAULT_INTERVAL_MINUTES,
      paused: settings.emailPaused,
      senderConnected: Boolean(gmailSender),
      senderAddress: getOutreachSenderEmail(),
    },
    calls: {
      pending: views.call_queue,
      dailyLimit: CALL_DAILY_LIMIT,
      startHour: CALL_START_HOUR,
      endHour: CALL_END_HOUR,
      intervalMinutes: CALL_MIN_GAP_MINUTES,
      paused: settings.callPaused,
      configured: Boolean(process.env.VOICE_BOT_BASE_URL && process.env.VOICE_API_KEY),
    },
    jobTypes,
    report: { recipient: getReportRecipient() },
    // בלי CRON_SECRET בשרת, נקודות ה-cron דוחות את הקריאות ושום דבר לא רץ אוטומטית
    cronConfigured: Boolean(process.env.CRON_SECRET) || process.env.NODE_ENV !== 'production',
  }
}

export type ClientOutreachStats = Awaited<ReturnType<typeof getClientOutreachStats>>
