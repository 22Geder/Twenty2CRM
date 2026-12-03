/**
 * דוח התקדמות של גיוס הלקוחות שנשלח במייל פעמיים ביום (12:00 ו-18:00, שעון ישראל):
 * כמה מיילים ושיחות יצאו היום, מה נשאר בתור ומה דורש טיפול.
 */
import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { getActiveGmailSenderAddress, getOutreachSenderEmail, sendViaGmailApi } from './gmail-send'
import {
  DEFAULT_DAILY_LIMIT,
  getIsraelParts,
  startOfIsraelDay,
} from './client-email-outreach-queue'
import { CALL_DAILY_LIMIT } from './client-lead-calls'
import { leadViewWhere } from './client-lead-views'
import { getOutreachAutomationSettings } from './client-outreach-settings'
import { isValidEmail } from './client-outreach'

export type ReportSlot = '09:00' | '12:00' | '15:00' | '18:00' | 'manual'

export interface OutreachReportData {
  dateLabel: string
  timeLabel: string
  emailsSentToday: number
  emailsFailedToday: number
  emailsPending: number
  nextEmailAt: Date | null
  lastEmailAt: Date | null
  emailsSentTotal: number
  callsToday: number
  answeredToday: number
  callsPending: number
  calledTotal: number
  answeredTotal: number
  noAnswerTotal: number
  interestedTotal: number
  needsHandling: number
  followUpToday: number
  recruitedTotal: number
  leadsTotal: number
  emailPaused: boolean
  callPaused: boolean
  senderConnected: boolean
  voiceBotConfigured: boolean
}

const NO_ANSWER_GRACE_MS = 15 * 60 * 1000

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatIsraelDateTime(date: Date): string {
  const p = getIsraelParts(date)
  return `${pad(p.day)}.${pad(p.month)}.${p.year} ${pad(p.hour)}:${pad(p.minute)}`
}

export function getReportRecipient(): string {
  const configured = (process.env.CLIENT_OUTREACH_REPORT_EMAIL || '').trim().toLowerCase()
  return configured && isValidEmail(configured) ? configured : getOutreachSenderEmail()
}

export function getReportRecipients(): string[] {
  const primary = getReportRecipient()
  return [...new Set([primary, '22geder@gmail.com'].map((e) => e.trim().toLowerCase()).filter(Boolean))]
}

/** איזה דוח מתאים לשעה הנוכחית בישראל (09:00 / 12:00 / 15:00 / 18:00). */
export function reportSlotForTime(now: Date): Exclude<ReportSlot, 'manual'> {
  const hour = getIsraelParts(now).hour
  if (hour < 11) return '09:00'
  if (hour < 14) return '12:00'
  if (hour < 17) return '15:00'
  return '18:00'
}

export async function collectOutreachReport(now: Date = new Date()): Promise<OutreachReportData> {
  const todayStart = startOfIsraelDay(now)
  const graceCutoff = new Date(now.getTime() - NO_ANSWER_GRACE_MS)
  const parts = getIsraelParts(now)

  const [
    emailsSentToday,
    emailsFailedToday,
    emailsPending,
    nextEmail,
    lastEmail,
    emailsSentTotal,
    callsToday,
    answeredToday,
    callsPending,
    calledTotal,
    answeredTotal,
    noAnswerTotal,
    interestedTotal,
    needsHandling,
    followUpToday,
    recruitedTotal,
    leadsTotal,
    settings,
    sender,
  ] = await Promise.all([
    prisma.clientLead.count({ where: { emailSentAt: { gte: todayStart } } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'FAILED', sentAt: { gte: todayStart } } }),
    prisma.clientEmailOutreachQueueItem.count({ where: { status: 'QUEUED' } }),
    prisma.clientEmailOutreachQueueItem.findFirst({
      where: { status: 'QUEUED' },
      orderBy: { scheduledAt: 'asc' },
      select: { scheduledAt: true },
    }),
    prisma.clientEmailOutreachQueueItem.findFirst({
      where: { status: 'QUEUED' },
      orderBy: { scheduledAt: 'desc' },
      select: { scheduledAt: true },
    }),
    prisma.clientLead.count({ where: leadViewWhere('email_sent', now) }),
    prisma.clientLead.count({ where: { voiceCallAttemptedAt: { gte: todayStart } } }),
    prisma.clientLead.count({ where: { voiceCallAt: { gte: todayStart } } }),
    prisma.clientLead.count({ where: leadViewWhere('call_queue', now) }),
    prisma.clientLead.count({ where: leadViewWhere('called', now) }),
    prisma.clientLead.count({ where: leadViewWhere('answered', now) }),
    prisma.clientLead.count({ where: { voiceCallAttemptedAt: { not: null, lt: graceCutoff }, voiceCallAt: null } }),
    prisma.clientLead.count({ where: leadViewWhere('interested', now) }),
    prisma.clientLead.count({ where: leadViewWhere('needs_handling', now) }),
    prisma.clientLead.count({ where: leadViewWhere('followup_today', now) }),
    prisma.clientLead.count({ where: leadViewWhere('recruited', now) }),
    prisma.clientLead.count(),
    getOutreachAutomationSettings(),
    getActiveGmailSenderAddress(),
  ])

  return {
    dateLabel: `${pad(parts.day)}.${pad(parts.month)}.${parts.year}`,
    timeLabel: `${pad(parts.hour)}:${pad(parts.minute)}`,
    emailsSentToday,
    emailsFailedToday,
    emailsPending,
    nextEmailAt: nextEmail?.scheduledAt ?? null,
    lastEmailAt: lastEmail?.scheduledAt ?? null,
    emailsSentTotal,
    callsToday,
    answeredToday,
    callsPending,
    calledTotal,
    answeredTotal,
    noAnswerTotal,
    interestedTotal,
    needsHandling,
    followUpToday,
    recruitedTotal,
    leadsTotal,
    emailPaused: settings.emailPaused,
    callPaused: settings.callPaused,
    senderConnected: Boolean(sender),
    voiceBotConfigured: Boolean(process.env.VOICE_BOT_BASE_URL && process.env.VOICE_API_KEY),
  }
}

export interface OutreachReportEmail {
  subject: string
  text: string
  html: string
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** בונה את נוסח הדוח. בלי גישה למסד הנתונים, כדי שאפשר לבדוק את התוכן. */
export function buildOutreachReportEmail(
  data: OutreachReportData,
  slot: ReportSlot,
  dashboardUrl: string
): OutreachReportEmail {
  const title = slot === 'manual' ? `דוח גיוס לקוחות (${data.timeLabel})` : `דוח גיוס לקוחות של ${slot}`
  const subject = `${title} - ${data.dateLabel}: ${data.emailsSentToday} מיילים, ${data.callsToday} שיחות`

  const warnings: string[] = []
  if (!data.senderConnected) warnings.push('תיבת המייל לא מחוברת, ולכן מיילים לא יוצאים.')
  if (data.emailPaused) warnings.push('שליחת המיילים מושהית מהלוח.')
  if (data.emailsFailedToday > 0) warnings.push(`${data.emailsFailedToday} מיילים נכשלו היום.`)
  if (!data.voiceBotConfigured) warnings.push('הבוט הקולי לא מוגדר בשרת, ולכן שיחות לא יוצאות.')
  if (data.callPaused) warnings.push('החיוג האוטומטי מושהה מהלוח.')
  if (data.emailsPending === 0 && data.callsPending === 0) {
    warnings.push('אין לידים בתור. כדי להמשיך יש להזין רשימה או להפעיל את הרשימה הקיימת.')
  }

  const sections: Array<{ heading: string; rows: Array<[string, string]> }> = [
    {
      heading: 'מיילים',
      rows: [
        ['נשלחו היום', `${data.emailsSentToday} מתוך ${DEFAULT_DAILY_LIMIT}`],
        ['ממתינים בתור', String(data.emailsPending)],
        ['המייל הבא', data.nextEmailAt ? formatIsraelDateTime(data.nextEmailAt) : '—'],
        ['סיום משוער של התור', data.lastEmailAt ? formatIsraelDateTime(data.lastEmailAt) : '—'],
        ['נשלחו עד היום (סה״כ)', String(data.emailsSentTotal)],
      ],
    },
    {
      heading: 'שיחות',
      rows: [
        ['חויגו היום', `${data.callsToday} מתוך ${CALL_DAILY_LIMIT}`],
        ['ענו היום', String(data.answeredToday)],
        ['צפויים לקבל שיחה', String(data.callsPending)],
        ['חויגו עד היום (סה״כ)', String(data.calledTotal)],
        ['היה מענה / לא היה מענה (סה״כ)', `${data.answeredTotal} / ${data.noAnswerTotal}`],
      ],
    },
    {
      heading: 'מה דורש טיפול',
      rows: [
        ['אמרו שמחפשים עובדים', String(data.interestedTotal)],
        ['מחכים לטיפול', String(data.needsHandling)],
        ['לחזור אליהם היום', String(data.followUpToday)],
        ['גויסו כלקוחות', String(data.recruitedTotal)],
        ['סה״כ לידים במערכת', String(data.leadsTotal)],
      ],
    },
  ]

  const textLines = [title, `${data.dateLabel} ${data.timeLabel}`, '']
  if (warnings.length > 0) {
    textLines.push('לתשומת לב:')
    for (const warning of warnings) textLines.push(`- ${warning}`)
    textLines.push('')
  }
  for (const section of sections) {
    textLines.push(section.heading)
    for (const [label, value] of section.rows) textLines.push(`${label}: ${value}`)
    textLines.push('')
  }
  textLines.push(`ללוח המלא: ${dashboardUrl}`)

  const cell = 'padding:6px 10px;border-bottom:1px solid #e2e8f0;'
  const html = `
    <div dir="rtl" style="font-family: Arial, sans-serif; font-size: 15px; line-height: 1.5; color:#0f172a; max-width:560px;">
      <h2 style="margin:0 0 4px;">${escapeHtml(title)}</h2>
      <p style="margin:0 0 16px;color:#64748b;">${data.dateLabel} ${data.timeLabel}</p>
      ${
        warnings.length > 0
          ? `<div style="background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;padding:10px 14px;margin-bottom:16px;">
               <strong>לתשומת לב</strong>
               <ul style="margin:6px 0 0;padding-inline-start:18px;">${warnings
                 .map((warning) => `<li>${escapeHtml(warning)}</li>`)
                 .join('')}</ul>
             </div>`
          : ''
      }
      ${sections
        .map(
          (section) => `
        <h3 style="margin:16px 0 6px;">${escapeHtml(section.heading)}</h3>
        <table style="border-collapse:collapse;width:100%;">
          ${section.rows
            .map(
              ([label, value]) =>
                `<tr><td style="${cell}">${escapeHtml(label)}</td><td style="${cell}font-weight:bold;" dir="ltr" align="left">${escapeHtml(value)}</td></tr>`
            )
            .join('')}
        </table>`
        )
        .join('')}
      <p style="margin-top:18px;"><a href="${escapeHtml(dashboardUrl)}">ללוח גיוס הלקוחות</a></p>
    </div>
  `

  return { subject, text: textLines.join('\n'), html }
}

export function dashboardUrl(): string {
  const base = (process.env.NEXTAUTH_URL || 'https://twenty2crm-production.up.railway.app').replace(/\/+$/, '')
  return `${base}/dashboard/client-outreach`
}

export type SendReportResult =
  | { status: 'sent'; to: string; slot: ReportSlot }
  | { status: 'skipped'; reason: string }

/**
 * שולח את הדוח. בדוח מתוזמן נרשם סימון "נשלח" לפני השליחה, כך שגם אם השרת
 * מופעל מחדש באותה דקה, אותו דוח לא יוצא פעמיים.
 */
export async function sendOutreachReport(slot: ReportSlot, now: Date = new Date()): Promise<SendReportResult> {
  const data = await collectOutreachReport(now)
  const recipients = getReportRecipients()
  const to = recipients.join(', ')
  const markerKey = slot === 'manual' ? null : `report:${data.dateLabel}:${slot}`

  if (markerKey) {
    try {
      await prisma.clientOutreachSetting.create({ data: { key: markerKey, value: now.toISOString() } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { status: 'skipped', reason: 'הדוח הזה כבר נשלח היום' }
      }
      throw error
    }
  }

  const email = buildOutreachReportEmail(data, slot, dashboardUrl())
  try {
    await sendViaGmailApi({ to, subject: email.subject, html: email.html, text: email.text, fromName: '22JOBS CRM' })
  } catch (error) {
    // השליחה נכשלה: מסירים את הסימון כדי שניסיון נוסף יוכל לשלוח
    if (markerKey) await prisma.clientOutreachSetting.delete({ where: { key: markerKey } }).catch(() => {})
    throw error
  }
  return { status: 'sent', to, slot }
}
