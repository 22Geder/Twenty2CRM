import { getReportRecipient } from "@/lib/client-outreach-report"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import {
  DEFAULT_DAILY_END_HOUR,
  DEFAULT_DAILY_LIMIT,
  DEFAULT_DAILY_START_HOUR,
  DEFAULT_INTERVAL_MINUTES,
  startOfIsraelDay,
} from "@/lib/client-email-outreach-queue"
import {
  CALL_DAILY_LIMIT,
  CALL_END_HOUR,
  CALL_MIN_GAP_MINUTES,
  CALL_RESULT_GRACE_MINUTES,
  CALL_START_HOUR,
} from "@/lib/client-lead-calls"
import { LEAD_VIEWS, leadViewWhere } from "@/lib/client-lead-views"
import { getOutreachAutomationSettings } from "@/lib/client-outreach-settings"
import { getActiveGmailSenderAddress, getOutreachSenderEmail } from "@/lib/gmail-send"

export const runtime = "nodejs"

// GET /api/client-leads/stats - כל המספרים של לוח גיוס הלקוחות: מונה לכל תצוגה,
// פעילות היום, אחוזי מענה והצלחה, מצב התורים והגדרות ההרצה האוטומטית.
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const now = new Date()
    const todayStart = startOfIsraelDay(now)
    const graceCutoff = new Date(now.getTime() - CALL_RESULT_GRACE_MINUTES * 60000)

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
      prisma.clientEmailOutreachQueueItem.count({ where: { status: "FAILED", sentAt: { gte: todayStart } } }),
      prisma.clientEmailOutreachQueueItem.count({ where: { status: "QUEUED" } }),
      prisma.clientEmailOutreachQueueItem.findFirst({
        where: { status: "QUEUED" },
        orderBy: { scheduledAt: "asc" },
        select: { scheduledAt: true },
      }),
      prisma.clientLead.count({ where: { voiceCallAttemptedAt: { gte: todayStart } } }),
      prisma.clientLead.count({ where: { voiceCallAt: { gte: todayStart } } }),
      prisma.clientLead.count({
        where: { voiceCallAttemptedAt: { not: null, lt: graceCutoff }, voiceCallAt: null },
      }),
      prisma.clientLead.groupBy({ by: ["jobType"], _count: { jobType: true } }),
      prisma.department.findMany({ select: { name: true }, orderBy: { name: "asc" }, take: 100 }),
      getOutreachAutomationSettings(),
      getActiveGmailSenderAddress(),
      prisma.clientLead.count({ where: { AND: [leadViewWhere("recruited", now), leadViewWhere("called", now)] } }),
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

    return NextResponse.json({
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
      cronConfigured: Boolean(process.env.CRON_SECRET) || process.env.NODE_ENV !== "production",
    })
  } catch (error) {
    console.error("[client-leads/stats] error", error)
    return NextResponse.json({ error: "טעינת הנתונים נכשלה" }, { status: 500 })
  }
}
