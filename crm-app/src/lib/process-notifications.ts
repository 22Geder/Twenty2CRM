// 📧 שליחת מיילים עבור תהליך מועמדים
// מייל כניסה לתהליך (מיידי) ומייל מעקב שבועי (אחרי 7 ימים)

import { sendCrmEmail } from './email-sender'
import { sendViaGmailApi } from './gmail-send'
import { getIsraelDateParts, israelWallTimeToUtc } from './candidate-hired-dates'

export const CRM_NOTIFY_DEFAULT_EMAIL = 'office@hr22group.com'
export const STATUS_DIGEST_EMAIL = 'Office@hr22group.com'
export const CRM_STATUS_NOTIFY_EMAILS = [
  CRM_NOTIFY_DEFAULT_EMAIL,
  '22geder@gmail.com',
  'liel@twenty.com',
] as const

const DEFAULT_CRM_BASE_URL = 'https://twenty2crm-production.up.railway.app'

function parseNotificationEmails(rawValue?: string): string[] {
  if (!rawValue) return []

  return rawValue
    .split(/[\n,;]+/)
    .map((email) => email.trim())
    .filter(Boolean)
    .filter((email) => /@/.test(email))
}

export function escapeHtml(value: string | null | undefined): string {
  if (!value) return ''
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function getNotifyEmails(): string[] {
  const merged: string[] = []
  const seen = new Set<string>()

  for (const email of [...CRM_STATUS_NOTIFY_EMAILS, ...parseNotificationEmails(process.env.CRM_NOTIFY_EMAIL)]) {
    const normalized = email.trim().toLowerCase()
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    merged.push(email.trim())
  }

  return merged
}

export function getStatusNotifyEmails(): string[] {
  return getNotifyEmails()
}

function getNotifyEmail(): string {
  return getNotifyEmails()[0]
}

// -----------------------------------------------------------
// פונקציית שליחת מייל פנימית - שולחת פעם אחת בלבד (Gmail API, ואם נכשל אז Resend / SMTP)
// -----------------------------------------------------------
async function sendEmail(options: {
  from: string
  to: string | string[]
  subject: string
  html: string
}) {
  const recipients = Array.isArray(options.to) ? options.to.filter(Boolean) : [options.to].filter(Boolean)
  if (recipients.length === 0) {
    throw new Error('No email recipients')
  }

  if (!process.env.VITEST) {
    try {
      const fromName = options.from.match(/"([^"]+)"/)?.[1] || 'Twenty2CRM'
      await sendViaGmailApi({
        to: recipients.join(', '),
        subject: options.subject,
        html: options.html,
        fromName,
      })
      return
    } catch (gmailErr) {
      console.warn(
        '⚠️ Gmail API send skipped/failed, falling back to sendCrmEmail:',
        gmailErr instanceof Error ? gmailErr.message : 'unknown'
      )
    }
  }

  await sendCrmEmail(options)
}

// -----------------------------------------------------------
// 1️⃣  כניסה לתהליך - מייל מיידי מבוטל (נשלח רק בסיכומי 09:00 / 12:00 / 15:00)
// -----------------------------------------------------------
export const IMMEDIATE_STATUS_EMAIL_STATUSES = ['EMPLOYED', 'HIRED', 'ACCEPTED'] as const

export function shouldSendImmediateStatusEmail(status: string | null | undefined): boolean {
  if (!status) return false
  return (IMMEDIATE_STATUS_EMAIL_STATUSES as readonly string[]).includes(status.trim().toUpperCase())
}

export async function sendProcessEntryEmail({
  candidateName,
}: {
  candidateName: string
  positionTitle?: string | null
  employerName?: string | null
  phone?: string | null
  recruiterName?: string | null
}) {
  // מייל כניסה לתהליך בוטל לבקשת המשתמש — מועמדים שנכנסו לתהליך מופיעים רק בסיכומי 09:00, 12:00 ו-15:00.
  console.log(`⏭️ Process-entry immediate email skipped for: ${candidateName} (sent in 09:00/12:00/15:00 summaries)`)
}

// -----------------------------------------------------------
// 2️⃣  מייל שבועי - מועמדים שעדיין בתהליך אחרי 7+ ימים
// -----------------------------------------------------------
export async function sendWeeklyProcessCheckEmail(
  candidates: Array<{
    id: string
    name: string
    phone?: string | null
    inProcessAt?: Date | null
    inProcessPosition?: { title: string; employer?: { name: string } | null } | null
  }>
) {
  try {
    const toEmails = getStatusNotifyEmails()
    if (candidates.length === 0) return

    const now = new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
    const baseUrl =
      process.env.NEXTAUTH_URL || 'https://twenty2crm-production.up.railway.app'

    const rows = candidates
      .map((c) => {
        const days = c.inProcessAt
          ? Math.floor((Date.now() - new Date(c.inProcessAt).getTime()) / 86_400_000)
          : '?'
        const position = escapeHtml(c.inProcessPosition?.title || 'משרה לא ידועה')
        const employer = escapeHtml(c.inProcessPosition?.employer?.name || '')
        return `
          <tr style="border-bottom: 1px solid #e5e7eb;">
            <td style="padding: 10px 12px; font-weight: bold;">${escapeHtml(c.name)}</td>
            <td style="padding: 10px 12px; color: #555;">${escapeHtml(c.phone) || '-'}</td>
            <td style="padding: 10px 12px;">${position}${employer ? ` <span style="color:#6b7280;">(${employer})</span>` : ''}</td>
            <td style="padding: 10px 12px; text-align: center;">
              <span style="background: #fef3c7; color: #92400e; padding: 2px 10px; border-radius: 20px; font-size: 13px;">
                ${days} ימים
              </span>
            </td>
          </tr>`
      })
      .join('')

    const html = `
      <!DOCTYPE html>
      <html dir="rtl" lang="he">
      <head><meta charset="UTF-8"></head>
      <body style="font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5;">
        <div style="max-width: 750px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
          <div style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); color: white; padding: 30px; text-align: center;">
            <h1 style="margin: 0; font-size: 24px;">⏰ מעקב שבועי - מועמדים בתהליך</h1>
            <p style="margin: 10px 0 0 0; opacity: 0.9;">${now}</p>
          </div>
          <div style="padding: 30px;">
            <p style="color: #374151; margin-top: 0;">
              להלן ${candidates.length} מועמד/ים שנמצאים בתהליך כבר <strong>שבוע ומעלה</strong> — מומלץ לבדוק מה מצבם:
            </p>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #f9fafb;">
                  <th style="padding: 10px 12px; text-align: right; color: #374151; font-size: 14px;">שם</th>
                  <th style="padding: 10px 12px; text-align: right; color: #374151; font-size: 14px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #374151; font-size: 14px;">משרה</th>
                  <th style="padding: 10px 12px; text-align: center; color: #374151; font-size: 14px;">זמן בתהליך</th>
                </tr>
              </thead>
              <tbody>
                ${rows}
              </tbody>
            </table>
            <div style="margin-top: 24px;">
              <a href="${baseUrl}/dashboard/monthly-status?filter=in-process"
                 style="display: inline-block; background: #f59e0b; color: white; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-size: 15px;">
                פתח סטטוס מועמדים
              </a>
            </div>
          </div>
        </div>
      </body>
      </html>
    `

    await sendEmail({
      from: `"מעקב שבועי - Twenty2CRM" <${process.env.SMTP_USER || getNotifyEmail()}>`,
      to: toEmails,
      subject: `⏰ ${candidates.length} מועמדים בתהליך שבוע+ - מעקב שבועי`,
      html,
    })
    console.log(`📧 Weekly process-check email sent (${candidates.length} candidates)`)
  } catch (err) {
    console.error('❌ Failed to send weekly process-check email:', err)
  }
}

// -----------------------------------------------------------
// 3️⃣  מייל שינוי סטטוס מועמד - כל שלב בתהליך
// -----------------------------------------------------------

const STATUS_META: Record<string, { emoji: string; label: string; headerBg: string }> = {
  // סטטוס ברמת מועמד
  EMPLOYED:         { emoji: '🎉', label: 'התקבל לעבודה!',      headerBg: 'linear-gradient(135deg, #059669 0%, #047857 100%)' },
  REJECTED:         { emoji: '❌', label: 'נדחה',               headerBg: 'linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)' },
  IN_PROCESS:       { emoji: '⚙️', label: 'נכנס לתהליך',        headerBg: 'linear-gradient(135deg, #10b981 0%, #059669 100%)' },
  // שלבי pipeline של בקשה
  NEW:              { emoji: '🆕', label: 'מועמדות חדשה',       headerBg: 'linear-gradient(135deg, #6b7280 0%, #4b5563 100%)' },
  SCREENING:        { emoji: '📋', label: 'עבר לשלב סינון',     headerBg: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)' },
  PHONE_INTERVIEW:  { emoji: '📞', label: 'ראיון טלפוני',       headerBg: 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)' },
  ONSITE_INTERVIEW: { emoji: '🏢', label: 'ראיון פרונטלי',      headerBg: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)' },
  OFFER:            { emoji: '💼', label: 'הצעת עבודה',         headerBg: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)' },
  ACCEPTED:         { emoji: '✅', label: 'קיבל את ההצעה',      headerBg: 'linear-gradient(135deg, #10b981 0%, #059669 100%)' },
  HIRED:            { emoji: '🎊', label: 'התקבל!',             headerBg: 'linear-gradient(135deg, #059669 0%, #047857 100%)' },
  WITHDRAWN:        { emoji: '🚪', label: 'הסתלק',              headerBg: 'linear-gradient(135deg, #9ca3af 0%, #6b7280 100%)' },
}

export async function sendCandidateStatusChangeEmail({
  candidateName,
  phone,
  positionTitle,
  employerName,
  newStatus,
  oldStatus,
  rejectionReason,
  candidateId,
}: {
  candidateName: string
  phone?: string | null
  positionTitle?: string | null
  employerName?: string | null
  newStatus: string
  oldStatus?: string | null
  rejectionReason?: string | null
  candidateId?: string | null
}) {
  // שולחים מייל מיידי רק כשמועמד התקבל לעבודה (EMPLOYED / HIRED / ACCEPTED).
  // כניסה לתהליך ושלבי ביניים נשלחים בסיכומים היומיים בשעות 09:00, 12:00 ו-15:00.
  if (!shouldSendImmediateStatusEmail(newStatus)) {
    console.log(`⏭️ Status-change immediate email skipped: ${candidateName} → ${newStatus}`)
    return
  }

  try {
    const toEmails = getStatusNotifyEmails()

    const meta = STATUS_META[newStatus] || {
      emoji: '🔔',
      label: newStatus,
      headerBg: 'linear-gradient(135deg, #6b7280 0%, #4b5563 100%)',
    }
    const oldMeta = oldStatus ? (STATUS_META[oldStatus] || { emoji: '', label: oldStatus }) : null
    const now = new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
    const baseUrl = process.env.NEXTAUTH_URL || 'https://twenty2crm-production.up.railway.app'
    const candidateLink = candidateId
      ? `${baseUrl}/dashboard/candidates/${candidateId}`
      : `${baseUrl}/dashboard/candidates`
    const safeName = escapeHtml(candidateName)
    const safePhone = escapeHtml(phone)
    const safeRejection = escapeHtml(rejectionReason)
    const positionInfo = escapeHtml(
      [positionTitle, employerName ? `(${employerName})` : null].filter(Boolean).join(' ') || ''
    ) || null

    const html = `
      <!DOCTYPE html>
      <html dir="rtl" lang="he">
      <head><meta charset="UTF-8"></head>
      <body style="font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5;">
        <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
          <div style="background: ${meta.headerBg}; color: white; padding: 30px; text-align: center;">
            <h1 style="margin: 0; font-size: 26px;">${meta.emoji} ${meta.label}</h1>
            <p style="margin: 10px 0 0 0; opacity: 0.9; font-size: 14px;">${now}</p>
          </div>
          <div style="padding: 30px;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 12px 0; color: #6b7280; width: 40%;">שם מועמד:</td>
                <td style="padding: 12px 0; font-weight: bold; color: #111;">${safeName}</td>
              </tr>
              ${safePhone ? `<tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 12px 0; color: #6b7280;">טלפון:</td>
                <td style="padding: 12px 0; color: #111;">${safePhone}</td>
              </tr>` : ''}
              ${positionInfo ? `<tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 12px 0; color: #6b7280;">משרה / מעסיק:</td>
                <td style="padding: 12px 0; color: #111;">${positionInfo}</td>
              </tr>` : ''}
              ${oldMeta ? `<tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 12px 0; color: #6b7280;">שלב קודם:</td>
                <td style="padding: 12px 0; color: #6b7280;">${oldMeta.emoji} ${oldMeta.label}</td>
              </tr>` : ''}
              <tr${safeRejection ? ' style="border-bottom: 1px solid #e5e7eb;"' : ''}>
                <td style="padding: 12px 0; color: #6b7280;">שלב נוכחי:</td>
                <td style="padding: 12px 0; font-weight: bold; color: #111;">${meta.emoji} ${meta.label}</td>
              </tr>
              ${safeRejection ? `<tr>
                <td style="padding: 12px 0; color: #6b7280; vertical-align: top;">סיבת דחייה:</td>
                <td style="padding: 12px 0; color: #ef4444;">${safeRejection}</td>
              </tr>` : ''}
            </table>
            <div style="margin-top: 24px;">
              <a href="${candidateLink}"
                 style="display: inline-block; background: #3b82f6; color: white; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-size: 15px;">
                צפה במועמד
              </a>
            </div>
          </div>
        </div>
      </body>
      </html>
    `

    const subject = `${meta.emoji} ${candidateName} - ${meta.label}${positionTitle ? ` | ${positionTitle}` : ''}`

    await sendEmail({
      from: `"עדכון מועמד - Twenty2CRM" <${process.env.SMTP_USER || getNotifyEmail()}>`,
      to: toEmails,
      subject,
      html,
    })
    console.log(`📧 Status-change email sent: ${candidateName} → ${newStatus}`)
  } catch (err) {
    console.error('❌ Failed to send status-change email:', err)
  }
}

// -----------------------------------------------------------
// 4️⃣  העלאת מועמד / קורות חיים - מייל מיידי מבוטל (נשלח רק בסיכומי 09:00 / 12:00 / 15:00)
// -----------------------------------------------------------
export async function sendCandidateUploadEmail({
  candidateName,
}: {
  candidateName: string
  phone?: string | null
  email?: string | null
  city?: string | null
  currentTitle?: string | null
  createdCandidate?: boolean
  uploadedByName?: string | null
  candidateId?: string | null
}) {
  // מייל העלאה מיידי בוטל לבקשת המשתמש — מועמדים שעלו למערכת מופיעים רק בסיכומי 09:00, 12:00 ו-15:00.
  console.log(`⏭️ Upload immediate email skipped for: ${candidateName} (sent in 09:00/12:00/15:00 summaries)`)
}

// -----------------------------------------------------------
// 5️⃣  דוח מרוכז מסונכרן (09:00, 12:00, 15:00) - טבלת ריכוז מועמדים מלאה
// -----------------------------------------------------------

export type StatusDigestEntry = {
  candidateId?: string | null
  candidateName: string
  phone?: string | null
  positionTitle?: string | null
  employerName?: string | null
  rejectionReason?: string | null
  updatedAt: Date
  isRecentWindow?: boolean
}

export type StatusDigestUploadedEntry = {
  candidateId: string
  candidateName: string
  phone?: string | null
  city?: string | null
  currentTitle?: string | null
  uploadedByName?: string | null
  createdAt: Date
  isRecentWindow?: boolean
}

export type StatusDigestInProcessEntry = {
  candidateId: string
  candidateName: string
  phone?: string | null
  positionTitle?: string | null
  employerName?: string | null
  inProcessAt?: Date | null
  interviewDate?: Date | null
  daysInProcess: number
  enteredToday: boolean
}

export type StatusDigestInterviewEntry = {
  candidateId: string
  candidateName: string
  phone?: string | null
  positionTitle?: string | null
  employerName?: string | null
  interviewType?: string | null
  location?: string | null
  scheduledAt: Date
  interviewState: 'today' | 'upcoming' | 'awaiting_result'
}

export type DigestMetricComparison = {
  label: string
  today: number
  thisMonth: number
  prevMonthToDate: number
  changePercent: number | null
  trend: 'up' | 'down' | 'flat'
}

export type StatusDigestTotals = {
  totalCandidates: number
  totalSentCandidates: number
  totalEmployerEmailSends: number
  sentTodaySends: number
  sentMonthSends: number
  activeHiredTotal: number
  droppedFromHiredTotal: number
  rejectedTotal: number
  pendingInterviewsTotal?: number
  interviewsAwaitingResult?: number
}

export type StatusDigestStats = {
  uploaded: DigestMetricComparison
  sentToEmployers?: DigestMetricComparison
  inProcess: DigestMetricComparison
  pendingInterviews?: DigestMetricComparison
  hired: DigestMetricComparison
  droppedFromHired?: DigestMetricComparison
  rejected: DigestMetricComparison
  hiredAndDroppedThisMonth?: number
  activeInProcessTotal: number
  totals?: StatusDigestTotals
}

export function getStatusDigestWindow(now: Date = new Date()): {
  since: Date
  until: Date
  windowLabel: string
  reportTimeLabel: string
} {
  const il = getIsraelDateParts(now)
  const todayMidnightUtc = new Date(Date.UTC(il.year, il.month - 1, il.day))
  const yesterdayUtc = new Date(todayMidnightUtc.getTime() - 86_400_000)
  const yYear = yesterdayUtc.getUTCFullYear()
  const yMonth = yesterdayUtc.getUTCMonth() + 1
  const yDay = yesterdayUtc.getUTCDate()

  if (il.hour >= 15) {
    return {
      since: israelWallTimeToUtc(il.year, il.month, il.day, 12, 0),
      until: now,
      windowLabel: '12:00 – 15:00',
      reportTimeLabel: '15:00',
    }
  }

  if (il.hour >= 12) {
    return {
      since: israelWallTimeToUtc(il.year, il.month, il.day, 9, 0),
      until: now,
      windowLabel: '09:00 – 12:00',
      reportTimeLabel: '12:00',
    }
  }

  return {
    since: israelWallTimeToUtc(yYear, yMonth, yDay, 15, 0),
    until: now,
    windowLabel: 'אתמול 15:00 – 09:00',
    reportTimeLabel: '09:00',
  }
}

export function getStatusDigestPeriodBounds(now: Date = new Date()): {
  todayStart: Date
  monthStart: Date
  prevMonthStart: Date
  prevMonthSamePoint: Date
} {
  const il = getIsraelDateParts(now)
  const todayStart = israelWallTimeToUtc(il.year, il.month, il.day, 0, 0)
  const monthStart = israelWallTimeToUtc(il.year, il.month, 1, 0, 0)

  const prevMonth = il.month === 1 ? 12 : il.month - 1
  const prevYear = il.month === 1 ? il.year - 1 : il.year
  const prevMonthStart = israelWallTimeToUtc(prevYear, prevMonth, 1, 0, 0)

  const daysInPrevMonth = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate()
  const clampedDay = Math.min(il.day, daysInPrevMonth)
  const prevMonthSamePoint = israelWallTimeToUtc(prevYear, prevMonth, clampedDay, il.hour, il.minute)

  return {
    todayStart,
    monthStart,
    prevMonthStart,
    prevMonthSamePoint,
  }
}

export function computeDigestMetric(
  label: string,
  today: number,
  thisMonth: number,
  prevMonthToDate: number
): DigestMetricComparison {
  let changePercent: number | null = null
  if (prevMonthToDate === 0) {
    changePercent = thisMonth === 0 ? 0 : null
  } else {
    changePercent = Math.round(((thisMonth - prevMonthToDate) / prevMonthToDate) * 100)
  }

  const trend: 'up' | 'down' | 'flat' =
    thisMonth > prevMonthToDate ? 'up' : thisMonth < prevMonthToDate ? 'down' : 'flat'

  return { label, today, thisMonth, prevMonthToDate, changePercent, trend }
}

const MAX_DETAIL_ROWS = 30

function buildUploadedRowsHtml(
  entries: StatusDigestUploadedEntry[],
  baseUrl: string
): string {
  return entries
    .slice(0, MAX_DETAIL_ROWS)
    .map((entry) => {
      const safeName = escapeHtml(entry.candidateName)
      const nameCell = `<a href="${baseUrl}/dashboard/candidates/${encodeURIComponent(entry.candidateId)}" style="color: #0369a1; text-decoration: none;">${safeName}</a>`
      const windowBadge = entry.isRecentWindow
        ? ` <span style="background: #e0f2fe; color: #0369a1; padding: 1px 6px; border-radius: 999px; font-size: 11px; font-weight: normal;">חדש</span>`
        : ''
      const safePhone = escapeHtml(entry.phone) || '-'
      const roleCity = [entry.currentTitle, entry.city].filter(Boolean).join(' • ')
      const safeRoleCity = escapeHtml(roleCity) || '-'
      const safeUploader = escapeHtml(entry.uploadedByName) || '-'
      const timeStr = new Date(entry.createdAt).toLocaleTimeString('he-IL', {
        timeZone: 'Asia/Jerusalem',
        hour: '2-digit',
        minute: '2-digit',
      })

      return `
        <tr style="border-bottom: 1px solid #e5e7eb;">
          <td style="padding: 10px 12px; font-weight: bold;">${nameCell}${windowBadge}</td>
          <td style="padding: 10px 12px; color: #374151; direction: ltr; text-align: right;">${safePhone}</td>
          <td style="padding: 10px 12px; color: #111827;">${safeRoleCity}</td>
          <td style="padding: 10px 12px; color: #475569; font-size: 13px;">${safeUploader}</td>
          <td style="padding: 10px 12px; color: #6b7280; text-align: center; white-space: nowrap;">${timeStr}</td>
        </tr>
      `
    })
    .join('')
}

function buildDigestRowsHtml(
  entries: StatusDigestEntry[],
  baseUrl: string,
  includeRejectionReason: boolean
): string {
  return entries
    .slice(0, MAX_DETAIL_ROWS)
    .map((entry) => {
      const safeName = escapeHtml(entry.candidateName)
      const nameCell = entry.candidateId
        ? `<a href="${baseUrl}/dashboard/candidates/${encodeURIComponent(entry.candidateId)}" style="color: #1d4ed8; text-decoration: none;">${safeName}</a>`
        : safeName
      const windowBadge = entry.isRecentWindow
        ? ` <span style="background: #dbeafe; color: #1e40af; padding: 1px 6px; border-radius: 999px; font-size: 11px; font-weight: normal;">חדש</span>`
        : ''
      const safePhone = escapeHtml(entry.phone) || '-'
      const positionText = [entry.positionTitle, entry.employerName ? `(${entry.employerName})` : null]
        .filter(Boolean)
        .join(' ')
      const safePosition = escapeHtml(positionText) || 'לא צוינה משרה'
      const timeStr = new Date(entry.updatedAt).toLocaleTimeString('he-IL', {
        timeZone: 'Asia/Jerusalem',
        hour: '2-digit',
        minute: '2-digit',
      })
      const reasonCell = includeRejectionReason
        ? `<td style="padding: 10px 12px; color: #b91c1c; font-size: 13px;">${escapeHtml(entry.rejectionReason) || '-'}</td>`
        : ''

      return `
        <tr style="border-bottom: 1px solid #e5e7eb;">
          <td style="padding: 10px 12px; font-weight: bold;">${nameCell}${windowBadge}</td>
          <td style="padding: 10px 12px; color: #374151; direction: ltr; text-align: right;">${safePhone}</td>
          <td style="padding: 10px 12px; color: #111827;">${safePosition}</td>
          ${reasonCell}
          <td style="padding: 10px 12px; color: #6b7280; text-align: center; white-space: nowrap;">${timeStr}</td>
        </tr>
      `
    })
    .join('')
}

function buildInProcessRowsHtml(
  entries: StatusDigestInProcessEntry[],
  baseUrl: string
): string {
  return entries
    .slice(0, MAX_DETAIL_ROWS)
    .map((entry) => {
      const safeName = escapeHtml(entry.candidateName)
      const candidateLink = `${baseUrl}/dashboard/candidates/${encodeURIComponent(entry.candidateId)}`
      const todayBadge = entry.enteredToday
        ? `<span style="background: #dbeafe; color: #1d4ed8; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: bold; margin-left: 4px;">🆕 היום</span>`
        : ''
      const safePhone = escapeHtml(entry.phone) || '-'
      const positionText = [entry.positionTitle, entry.employerName ? `(${entry.employerName})` : null]
        .filter(Boolean)
        .join(' ')
      const safePosition = escapeHtml(positionText) || 'לא צוינה משרה'
      const interviewLabel = entry.interviewDate
        ? new Date(entry.interviewDate).toLocaleDateString('he-IL', {
            timeZone: 'Asia/Jerusalem',
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })
        : 'ללא תאריך'
      const daysLabel = entry.enteredToday ? 'היום' : `${entry.daysInProcess} ימים`

      return `
        <tr style="border-bottom: 1px solid #e5e7eb;${entry.enteredToday ? ' background: #f8fafc;' : ''}">
          <td style="padding: 10px 12px; font-weight: bold;">
            ${todayBadge}<a href="${candidateLink}" style="color: #1d4ed8; text-decoration: none;">${safeName}</a>
          </td>
          <td style="padding: 10px 12px; color: #374151; direction: ltr; text-align: right;">${safePhone}</td>
          <td style="padding: 10px 12px; color: #111827;">${safePosition}</td>
          <td style="padding: 10px 12px; text-align: center; color: #334155; font-size: 13px; white-space: nowrap;">${daysLabel}</td>
          <td style="padding: 10px 12px; text-align: center; color: #475569; font-size: 12px; white-space: nowrap;">${escapeHtml(interviewLabel)}</td>
        </tr>
      `
    })
    .join('')
}

const INTERVIEW_TYPE_HE: Record<string, string> = {
  PHONE: 'ראיון טלפוני',
  VIDEO: 'ראיון וידאו',
  ONSITE: 'ראיון פרונטלי',
  TECHNICAL: 'ראיון מקצועי',
  HR: 'ראיון משאבי אנוש',
}

function buildPendingInterviewsRowsHtml(
  entries: StatusDigestInterviewEntry[],
  baseUrl: string
): string {
  return entries
    .slice(0, MAX_DETAIL_ROWS)
    .map((entry) => {
      const safeName = escapeHtml(entry.candidateName)
      const candidateLink = `${baseUrl}/dashboard/candidates/${encodeURIComponent(entry.candidateId)}`
      const stateBadge =
        entry.interviewState === 'today'
          ? `<span style="background: #7c3aed; color: #ffffff; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: bold; margin-left: 5px;">🔔 היום</span>`
          : entry.interviewState === 'awaiting_result'
            ? `<span style="background: #fef3c7; color: #92400e; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: bold; margin-left: 5px;">⏳ ממתין לתוצאה</span>`
            : `<span style="background: #ede9fe; color: #5b21b6; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: bold; margin-left: 5px;">📅 מתואם</span>`

      const safePhone = escapeHtml(entry.phone) || '-'
      const positionText = [entry.positionTitle, entry.employerName ? `(${entry.employerName})` : null]
        .filter(Boolean)
        .join(' ')
      const safePosition = escapeHtml(positionText) || 'לא צוינה משרה'

      const typeLabel = entry.interviewType
        ? INTERVIEW_TYPE_HE[entry.interviewType] || entry.interviewType
        : null
      const detailsText = [typeLabel, entry.location].filter(Boolean).join(' · ')
      const safeDetails = escapeHtml(detailsText) || 'ראיון עבודה'

      const dateTimeStr = new Date(entry.scheduledAt).toLocaleString('he-IL', {
        timeZone: 'Asia/Jerusalem',
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })

      const rowBg =
        entry.interviewState === 'today'
          ? ' background: #faf5ff;'
          : entry.interviewState === 'awaiting_result'
            ? ' background: #fffbeb;'
            : ''

      return `
        <tr style="border-bottom: 1px solid #e5e7eb;${rowBg}">
          <td style="padding: 10px 12px; font-weight: bold;">
            ${stateBadge}<a href="${candidateLink}" style="color: #1d4ed8; text-decoration: none;">${safeName}</a>
          </td>
          <td style="padding: 10px 12px; color: #374151; direction: ltr; text-align: right;">${safePhone}</td>
          <td style="padding: 10px 12px; color: #111827;">${safePosition}</td>
          <td style="padding: 10px 12px; color: #475569; font-size: 13px;">${safeDetails}</td>
          <td style="padding: 10px 12px; text-align: center; color: #5b21b6; font-weight: bold; font-size: 12px; white-space: nowrap;">${escapeHtml(dateTimeStr)}</td>
        </tr>
      `
    })
    .join('')
}

function formatTrendBadge(metric: DigestMetricComparison): string {
  if (metric.trend === 'up') {
    const pctText =
      metric.changePercent === null ? `+${metric.thisMonth} חדש` : `+${metric.changePercent}%`
    return `<span style="background: #dcfce7; color: #166534; padding: 3px 8px; border-radius: 999px; font-size: 12px; font-weight: bold;">▲ בעלייה (${pctText})</span>`
  }
  if (metric.trend === 'down') {
    return `<span style="background: #fee2e2; color: #991b1b; padding: 3px 8px; border-radius: 999px; font-size: 12px; font-weight: bold;">▼ בירידה (${metric.changePercent}%)</span>`
  }
  return `<span style="background: #f3f4f6; color: #4b5563; padding: 3px 8px; border-radius: 999px; font-size: 12px;">— ללא שינוי (0%)</span>`
}

function buildKpiSummaryGridHtml(stats: StatusDigestStats): string {
  const sentToday = stats.sentToEmployers?.today ?? 0
  const sentTodaySends = stats.totals?.sentTodaySends ?? sentToday
  const droppedToday = stats.droppedFromHired?.today ?? 0
  const droppedMonth = stats.droppedFromHired?.thisMonth ?? 0
  const interviewsToday = stats.pendingInterviews?.today ?? 0
  const interviewsMonth = stats.pendingInterviews?.thisMonth ?? 0
  const pendingInterviewsTotal = stats.totals?.pendingInterviewsTotal ?? interviewsToday
  const awaitingResult = stats.totals?.interviewsAwaitingResult ?? 0

  return `
    <table role="presentation" style="width: 100%; border-collapse: separate; border-spacing: 8px; margin: 0 -8px 8px -8px;">
      <tr>
        <td style="width: 33.33%; background: #f5f3ff; border: 1px solid #ddd6fe; border-radius: 10px; padding: 12px 10px; text-align: center; vertical-align: top;">
          <div style="font-size: 24px; font-weight: bold; color: #6d28d9;">${stats.uploaded.today}</div>
          <div style="font-size: 13px; font-weight: bold; color: #5b21b6;">הועלו היום למערכת</div>
          <div style="font-size: 11px; color: #6b7280; margin-top: 3px;">החודש: ${stats.uploaded.thisMonth}${stats.totals ? ` | בכללי: ${stats.totals.totalCandidates}` : ''}</div>
        </td>
        <td style="width: 33.33%; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 10px; padding: 12px 10px; text-align: center; vertical-align: top;">
          <div style="font-size: 24px; font-weight: bold; color: #4338ca;">${sentToday}</div>
          <div style="font-size: 13px; font-weight: bold; color: #3730a3;">נשלחו היום למעסיקים</div>
          <div style="font-size: 11px; color: #6b7280; margin-top: 3px;">${sentTodaySends !== sentToday ? `${sentTodaySends} שליחות היום | ` : ''}החודש: ${stats.sentToEmployers?.thisMonth ?? 0}</div>
        </td>
        <td style="width: 33.33%; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 12px 10px; text-align: center; vertical-align: top;">
          <div style="font-size: 24px; font-weight: bold; color: #1d4ed8;">${stats.inProcess.today} <span style="font-size: 14px; color: #64748b; font-weight: normal;">/ ${stats.activeInProcessTotal}</span></div>
          <div style="font-size: 13px; font-weight: bold; color: #1e40af;">בתהליך (היום / בכללי)</div>
          <div style="font-size: 11px; color: #1e3a8a; margin-top: 3px;">${stats.inProcess.today} נכנסו היום | ${stats.activeInProcessTotal} פעילים כרגע</div>
        </td>
      </tr>
      <tr>
        <td style="width: 33.33%; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; padding: 12px 10px; text-align: center; vertical-align: top;">
          <div style="font-size: 24px; font-weight: bold; color: #047857;">${stats.hired.today}</div>
          <div style="font-size: 13px; font-weight: bold; color: #065f46;">גוייסו היום</div>
          <div style="font-size: 11px; color: #065f46; margin-top: 3px;">החודש: ${stats.hired.thisMonth}${stats.totals ? ` | פעילים: ${stats.totals.activeHiredTotal}` : ''}</div>
        </td>
        <td style="width: 33.33%; background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 12px 10px; text-align: center; vertical-align: top;">
          <div style="font-size: 24px; font-weight: bold; color: #b45309;">${droppedToday}</div>
          <div style="font-size: 13px; font-weight: bold; color: #92400e;">גוייסו וירדו מגיוס</div>
          <div style="font-size: 11px; color: #92400e; margin-top: 3px;">החודש: ${droppedMonth}${stats.totals ? ` | בכללי: ${stats.totals.droppedFromHiredTotal}` : ''}</div>
        </td>
        <td style="width: 33.33%; background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 12px 10px; text-align: center; vertical-align: top;">
          <div style="font-size: 24px; font-weight: bold; color: #b91c1c;">${stats.rejected.today}</div>
          <div style="font-size: 13px; font-weight: bold; color: #991b1b;">לא התקבלו היום</div>
          <div style="font-size: 11px; color: #991b1b; margin-top: 3px;">החודש: ${stats.rejected.thisMonth}${stats.totals ? ` | בכללי: ${stats.totals.rejectedTotal}` : ''}</div>
        </td>
      </tr>
      ${
        stats.pendingInterviews || stats.totals?.pendingInterviewsTotal !== undefined
          ? `
      <tr>
        <td colspan="3" style="background: #faf5ff; border: 1px solid #d8b4fe; border-radius: 10px; padding: 12px 16px; text-align: center;">
          <div style="font-size: 15px; font-weight: bold; color: #5b21b6;">
            📅 ראיונות עבודה שממתינים כרגע: <span style="font-size: 20px; color: #7c3aed;">${pendingInterviewsTotal}</span>
            <span style="font-size: 13px; font-weight: normal; color: #6b21a8;">
              &nbsp;|&nbsp; היום: <strong>${interviewsToday}</strong>
              ${awaitingResult > 0 ? `&nbsp;|&nbsp; ממתינים לתוצאה: <strong>${awaitingResult}</strong>` : ''}
              &nbsp;|&nbsp; החודש: <strong>${interviewsMonth}</strong>
            </span>
          </div>
        </td>
      </tr>`
          : ''
      }
    </table>
  `
}

function buildStatsSectionHtml(stats: StatusDigestStats): string {
  const sentMetric =
    stats.sentToEmployers ?? computeDigestMetric('נשלחו למעסיקים', 0, 0, 0)
  const droppedMetric =
    stats.droppedFromHired ?? computeDigestMetric('גוייסו וירדו מגיוס', 0, 0, 0)

  type TableRowSpec = {
    icon: string
    title: string
    subtitle?: string
    todayCell: string
    monthCell: string
    overallCell: string
    metric: DigestMetricComparison
    accentColor: string
    rowBg?: string
  }

  const sentTodayNote =
    stats.totals && stats.totals.sentTodaySends > sentMetric.today
      ? `<div style="font-size: 11px; color: #64748b; font-weight: normal;">(${stats.totals.sentTodaySends} שליחות)</div>`
      : ''
  const sentMonthNote =
    stats.totals && stats.totals.sentMonthSends > sentMetric.thisMonth
      ? `<div style="font-size: 11px; color: #64748b; font-weight: normal;">(${stats.totals.sentMonthSends} שליחות)</div>`
      : ''
  const droppedMonthNote =
    typeof stats.hiredAndDroppedThisMonth === 'number' && stats.hiredAndDroppedThisMonth > 0
      ? `<div style="font-size: 11px; color: #92400e; font-weight: normal;">(גוייסו החודש: ${stats.hiredAndDroppedThisMonth})</div>`
      : ''

  const tableRows: TableRowSpec[] = [
    {
      icon: '📥',
      title: 'הועלו למערכת',
      subtitle: 'מועמדים חדשים שנקלטו ב-CRM',
      todayCell: `${stats.uploaded.today}`,
      monthCell: `${stats.uploaded.thisMonth}`,
      overallCell: stats.totals ? `${stats.totals.totalCandidates}` : '—',
      metric: stats.uploaded,
      accentColor: '#6d28d9',
    },
    {
      icon: '📤',
      title: 'נשלחו למעסיקים',
      subtitle: 'מועמדים שנשלחו למשרות במייל',
      todayCell: `${sentMetric.today}${sentTodayNote}`,
      monthCell: `${sentMetric.thisMonth}${sentMonthNote}`,
      overallCell: stats.totals
        ? `${stats.totals.totalSentCandidates}<div style="font-size: 11px; color: #64748b; font-weight: normal;">(${stats.totals.totalEmployerEmailSends} שליחות)</div>`
        : '—',
      metric: sentMetric,
      accentColor: '#4338ca',
    },
    {
      icon: '🔄',
      title: 'בתהליך (היום ובכללי)',
      subtitle: 'נכנסו היום מול כלל המועמדים שבתהליך כרגע',
      todayCell: `${stats.inProcess.today}<div style="font-size: 11px; color: #1e40af; font-weight: normal;">נכנסו היום</div>`,
      monthCell: `${stats.inProcess.thisMonth}`,
      overallCell: `<span style="background: #dbeafe; color: #1e3a8a; padding: 3px 10px; border-radius: 999px; font-weight: bold;">${stats.activeInProcessTotal} פעילים</span>`,
      metric: stats.inProcess,
      accentColor: '#1d4ed8',
      rowBg: '#f8fafc',
    },
    ...(stats.pendingInterviews
      ? [
          {
            icon: '📅',
            title: 'ראיונות עבודה שממתינים',
            subtitle: 'ראיונות להיום, קרובים וממתינים לתוצאה',
            todayCell: `${stats.pendingInterviews.today}<div style="font-size: 11px; color: #6d28d9; font-weight: normal;">להיום</div>`,
            monthCell: `${stats.pendingInterviews.thisMonth}`,
            overallCell: `<span style="background: #ede9fe; color: #5b21b6; padding: 3px 10px; border-radius: 999px; font-weight: bold;">${stats.totals?.pendingInterviewsTotal ?? stats.pendingInterviews.today} ממתינים</span>${
              stats.totals?.interviewsAwaitingResult
                ? `<div style="font-size: 11px; color: #92400e; font-weight: normal; margin-top: 2px;">(${stats.totals.interviewsAwaitingResult} ממתינים לתוצאה)</div>`
                : ''
            }`,
            metric: stats.pendingInterviews,
            accentColor: '#7c3aed',
            rowBg: '#faf5ff',
          } satisfies TableRowSpec,
        ]
      : []),
    {
      icon: '🎉',
      title: 'גוייסו (התקבלו לעבודה)',
      subtitle: 'מועמדים שהתקבלו ופעילים כרגע',
      todayCell: `${stats.hired.today}`,
      monthCell: `${stats.hired.thisMonth}`,
      overallCell: stats.totals ? `${stats.totals.activeHiredTotal}` : '—',
      metric: stats.hired,
      accentColor: '#047857',
    },
    {
      icon: '⚠️',
      title: 'גוייסו וירדו מגיוס',
      subtitle: 'התקבלו בעבר וירדו / סיימו העסקה',
      todayCell: `${droppedMetric.today}`,
      monthCell: `${droppedMetric.thisMonth}${droppedMonthNote}`,
      overallCell: stats.totals ? `${stats.totals.droppedFromHiredTotal}` : '—',
      metric: droppedMetric,
      accentColor: '#b45309',
    },
    {
      icon: '❌',
      title: 'לא התקבלו',
      subtitle: 'מועמדים שנסגרו ללא קבלה',
      todayCell: `${stats.rejected.today}`,
      monthCell: `${stats.rejected.thisMonth}`,
      overallCell: stats.totals ? `${stats.totals.rejectedTotal}` : '—',
      metric: stats.rejected,
      accentColor: '#b91c1c',
    },
  ]

  const metricsForTrends = [
    stats.uploaded,
    ...(stats.sentToEmployers ? [stats.sentToEmployers] : []),
    stats.inProcess,
    ...(stats.pendingInterviews ? [stats.pendingInterviews] : []),
    stats.hired,
    ...(stats.droppedFromHired ? [stats.droppedFromHired] : []),
    stats.rejected,
  ]
  const rising = metricsForTrends.filter((m) => m.trend === 'up').map((m) => m.label)
  const falling = metricsForTrends.filter((m) => m.trend === 'down').map((m) => m.label)

  const rowsHtml = tableRows
    .map(
      (r) => `
      <tr style="border-bottom: 1px solid #e5e7eb;${r.rowBg ? ` background: ${r.rowBg};` : ''}">
        <td style="padding: 12px 14px; text-align: right;">
          <div style="font-weight: bold; color: #0f172a; font-size: 14px;">${r.icon} ${escapeHtml(r.title)}</div>
          ${r.subtitle ? `<div style="font-size: 11px; color: #64748b; margin-top: 2px;">${escapeHtml(r.subtitle)}</div>` : ''}
        </td>
        <td style="padding: 12px 10px; text-align: center; font-weight: bold; font-size: 16px; color: ${r.accentColor};">${r.todayCell}</td>
        <td style="padding: 12px 10px; text-align: center; font-weight: bold; font-size: 15px; color: #0f172a;">${r.monthCell}</td>
        <td style="padding: 12px 10px; text-align: center; font-weight: bold; font-size: 14px; color: #334155;">${r.overallCell}</td>
        <td style="padding: 12px 10px; text-align: center; color: #64748b; font-size: 13px;">${r.metric.prevMonthToDate}</td>
        <td style="padding: 12px 10px; text-align: center;">${formatTrendBadge(r.metric)}</td>
      </tr>
    `
    )
    .join('')

  return `
    <div style="margin-top: 20px;">
      <h2 style="margin: 0 0 12px 0; font-size: 18px; color: #0f172a;">📋 טבלת ריכוז מועמדים מסונכרנת — היום, החודש ובכללי</h2>
      <table style="width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; border-radius: 10px; overflow: hidden;">
        <thead>
          <tr style="background: #f1f5f9; border-bottom: 2px solid #cbd5e1;">
            <th style="padding: 11px 14px; text-align: right; color: #1e293b; font-size: 13px;">קטגוריה / סטטוס</th>
            <th style="padding: 11px 10px; text-align: center; color: #1e293b; font-size: 13px;">היום</th>
            <th style="padding: 11px 10px; text-align: center; color: #1e293b; font-size: 13px;">החודש</th>
            <th style="padding: 11px 10px; text-align: center; color: #1e293b; font-size: 13px;">בכללי במערכת</th>
            <th style="padding: 11px 10px; text-align: center; color: #475569; font-size: 12px;">חודש קודם</th>
            <th style="padding: 11px 10px; text-align: center; color: #1e293b; font-size: 13px;">מגמה</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
      <div style="margin-top: 12px; padding: 12px 16px; background: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0; font-size: 13px; color: #334155; line-height: 1.8;">
        <div><strong>כרגע בתהליך פעיל:</strong> ${stats.activeInProcessTotal} מועמדים (מתוכם נכנסו היום לתהליך: <strong>${stats.inProcess.today}</strong>)</div>
        ${
          stats.pendingInterviews || stats.totals?.pendingInterviewsTotal !== undefined
            ? `<div><strong>ראיונות עבודה שממתינים:</strong> ${stats.totals?.pendingInterviewsTotal ?? stats.pendingInterviews?.today ?? 0} ראיונות (מתוכם להיום: <strong>${stats.pendingInterviews?.today ?? 0}</strong>${
                stats.totals?.interviewsAwaitingResult
                  ? `, ממתינים לעדכון תוצאה: <strong>${stats.totals.interviewsAwaitingResult}</strong>`
                  : ''
              })</div>`
            : ''
        }
        ${typeof stats.hiredAndDroppedThisMonth === 'number' ? `<div><strong>גוייסו החודש וירדו מגיוס:</strong> ${stats.hiredAndDroppedThisMonth} מועמדים</div>` : ''}
        <div><strong>📈 בעלייה מול חודש קודם:</strong> ${rising.length > 0 ? escapeHtml(rising.join(', ')) : 'אין'}</div>
        <div><strong>📉 בירידה מול חודש קודם:</strong> ${falling.length > 0 ? escapeHtml(falling.join(', ')) : 'אין'}</div>
      </div>
    </div>
  `
}

export async function sendCandidateStatusDigestEmail({
  hired,
  rejected,
  droppedFromHired = [],
  uploadedToday = [],
  sentToday = [],
  inProcessCandidates = [],
  pendingInterviews = [],
  windowLabel,
  reportTimeLabel,
  stats,
  now = new Date(),
  forceSend = false,
}: {
  hired: StatusDigestEntry[]
  rejected: StatusDigestEntry[]
  droppedFromHired?: StatusDigestEntry[]
  uploadedToday?: StatusDigestUploadedEntry[]
  sentToday?: StatusDigestEntry[]
  inProcessCandidates?: StatusDigestInProcessEntry[]
  pendingInterviews?: StatusDigestInterviewEntry[]
  windowLabel: string
  reportTimeLabel?: string
  stats?: StatusDigestStats
  now?: Date
  forceSend?: boolean
}): Promise<{ sent: boolean; reason?: 'empty' | 'error'; recipients?: string[] }> {
  const hasTodayActivity =
    stats !== undefined &&
    (stats.uploaded.today > 0 ||
      (stats.sentToEmployers?.today ?? 0) > 0 ||
      stats.inProcess.today > 0 ||
      (stats.pendingInterviews?.today ?? 0) > 0 ||
      stats.hired.today > 0 ||
      (stats.droppedFromHired?.today ?? 0) > 0 ||
      stats.rejected.today > 0)

  const ilParts = getIsraelDateParts(now)
  const ilDayOfWeek = new Date(Date.UTC(ilParts.year, ilParts.month - 1, ilParts.day)).getUTCDay()
  const isIsraeliWorkday = ilDayOfWeek >= 0 && ilDayOfWeek <= 4
  const hasWorkdayPipeline =
    isIsraeliWorkday && (inProcessCandidates.length > 0 || pendingInterviews.length > 0)

  if (
    !forceSend &&
    hired.length === 0 &&
    rejected.length === 0 &&
    droppedFromHired.length === 0 &&
    uploadedToday.length === 0 &&
    sentToday.length === 0 &&
    pendingInterviews.length === 0 &&
    !hasTodayActivity &&
    !hasWorkdayPipeline
  ) {
    return { sent: false, reason: 'empty' }
  }

  try {
    const baseUrl = process.env.NEXTAUTH_URL || DEFAULT_CRM_BASE_URL
    const toEmails = getStatusNotifyEmails()
    const todayDate = now.toLocaleDateString('he-IL', {
      timeZone: 'Asia/Jerusalem',
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    })
    const safeWindow = escapeHtml(windowLabel)
    const safeReportTime = escapeHtml(reportTimeLabel || '')

    const moreRowNote = (total: number, filterParam?: string) =>
      total > MAX_DETAIL_ROWS
        ? `<div style="margin-top: 6px; font-size: 12px; color: #64748b; text-align: left;">
             ועוד ${total - MAX_DETAIL_ROWS} רשומות נוספות — <a href="${baseUrl}/dashboard/monthly-status${filterParam ? `?filter=${filterParam}` : ''}" style="color: #1d4ed8;">צפה ברשימה המלאה ב-CRM</a>
           </div>`
        : ''

    const uploadedSection =
      uploadedToday.length > 0
        ? `
          <div style="margin-top: 24px;">
            <h2 style="margin: 0 0 10px 0; font-size: 17px; color: #0369a1;">📄 עלו היום למערכת (${uploadedToday.length})</h2>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #bae6fd; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #f0f9ff;">
                  <th style="padding: 10px 12px; text-align: right; color: #075985; font-size: 13px;">שם מועמד</th>
                  <th style="padding: 10px 12px; text-align: right; color: #075985; font-size: 13px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #075985; font-size: 13px;">תפקיד / עיר</th>
                  <th style="padding: 10px 12px; text-align: right; color: #075985; font-size: 13px;">הועלה ע״י</th>
                  <th style="padding: 10px 12px; text-align: center; color: #075985; font-size: 13px;">שעה</th>
                </tr>
              </thead>
              <tbody>
                ${buildUploadedRowsHtml(uploadedToday, baseUrl)}
              </tbody>
            </table>
            ${moreRowNote(uploadedToday.length)}
          </div>
        `
        : ''

    const sentSection =
      sentToday.length > 0
        ? `
          <div style="margin-top: 24px;">
            <h2 style="margin: 0 0 10px 0; font-size: 17px; color: #3730a3;">📤 נשלחו היום למעסיקים (${sentToday.length})</h2>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #c7d2fe; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #eef2ff;">
                  <th style="padding: 10px 12px; text-align: right; color: #312e81; font-size: 13px;">שם מועמד</th>
                  <th style="padding: 10px 12px; text-align: right; color: #312e81; font-size: 13px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #312e81; font-size: 13px;">משרה / מעסיק שנשלח אליו</th>
                  <th style="padding: 10px 12px; text-align: center; color: #312e81; font-size: 13px;">שעה</th>
                </tr>
              </thead>
              <tbody>
                ${buildDigestRowsHtml(sentToday, baseUrl, false)}
              </tbody>
            </table>
            ${moreRowNote(sentToday.length)}
          </div>
        `
        : ''

    const hiredSection =
      hired.length > 0
        ? `
          <div style="margin-top: 24px;">
            <h2 style="margin: 0 0 10px 0; font-size: 17px; color: #047857;">🎉 גוייסו — התקבלו לעבודה (${hired.length})</h2>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #d1fae5; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #ecfdf5;">
                  <th style="padding: 10px 12px; text-align: right; color: #065f46; font-size: 13px;">שם מועמד</th>
                  <th style="padding: 10px 12px; text-align: right; color: #065f46; font-size: 13px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #065f46; font-size: 13px;">משרה / מעסיק</th>
                  <th style="padding: 10px 12px; text-align: center; color: #065f46; font-size: 13px;">שעה</th>
                </tr>
              </thead>
              <tbody>
                ${buildDigestRowsHtml(hired, baseUrl, false)}
              </tbody>
            </table>
            ${moreRowNote(hired.length, 'hired')}
          </div>
        `
        : ''

    const droppedSection =
      droppedFromHired.length > 0
        ? `
          <div style="margin-top: 24px;">
            <h2 style="margin: 0 0 10px 0; font-size: 17px; color: #b45309;">⚠️ גוייסו וירדו מגיוס (${droppedFromHired.length})</h2>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #fde68a; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #fffbeb;">
                  <th style="padding: 10px 12px; text-align: right; color: #92400e; font-size: 13px;">שם מועמד</th>
                  <th style="padding: 10px 12px; text-align: right; color: #92400e; font-size: 13px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #92400e; font-size: 13px;">משרה / מעסיק</th>
                  <th style="padding: 10px 12px; text-align: center; color: #92400e; font-size: 13px;">שעה</th>
                </tr>
              </thead>
              <tbody>
                ${buildDigestRowsHtml(droppedFromHired, baseUrl, false)}
              </tbody>
            </table>
            ${moreRowNote(droppedFromHired.length, 'ended')}
          </div>
        `
        : ''

    const rejectedSection =
      rejected.length > 0
        ? `
          <div style="margin-top: 24px;">
            <h2 style="margin: 0 0 10px 0; font-size: 17px; color: #b91c1c;">❌ לא התקבלו (${rejected.length})</h2>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #fee2e2; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #fef2f2;">
                  <th style="padding: 10px 12px; text-align: right; color: #991b1b; font-size: 13px;">שם מועמד</th>
                  <th style="padding: 10px 12px; text-align: right; color: #991b1b; font-size: 13px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #991b1b; font-size: 13px;">משרה / מעסיק</th>
                  <th style="padding: 10px 12px; text-align: right; color: #991b1b; font-size: 13px;">סיבת דחייה</th>
                  <th style="padding: 10px 12px; text-align: center; color: #991b1b; font-size: 13px;">שעה</th>
                </tr>
              </thead>
              <tbody>
                ${buildDigestRowsHtml(rejected, baseUrl, true)}
              </tbody>
            </table>
            ${moreRowNote(rejected.length, 'rejected')}
          </div>
        `
        : ''

    const todayInterviewsCount = pendingInterviews.filter((iv) => iv.interviewState === 'today').length
    const awaitingInterviewsCount = pendingInterviews.filter((iv) => iv.interviewState === 'awaiting_result').length
    const pendingInterviewsSection =
      pendingInterviews.length > 0
        ? `
          <div style="margin-top: 24px;">
            <h2 style="margin: 0 0 10px 0; font-size: 17px; color: #6d28d9;">
              📅 ראיונות עבודה שממתינים (${pendingInterviews.length} בכללי${todayInterviewsCount > 0 ? ` | ${todayInterviewsCount} היום` : ''}${awaitingInterviewsCount > 0 ? ` | ${awaitingInterviewsCount} ממתינים לתוצאה` : ''})
            </h2>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #d8b4fe; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #f5f3ff;">
                  <th style="padding: 10px 12px; text-align: right; color: #5b21b6; font-size: 13px;">שם מועמד</th>
                  <th style="padding: 10px 12px; text-align: right; color: #5b21b6; font-size: 13px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #5b21b6; font-size: 13px;">משרה / מעסיק</th>
                  <th style="padding: 10px 12px; text-align: right; color: #5b21b6; font-size: 13px;">סוג / מיקום</th>
                  <th style="padding: 10px 12px; text-align: center; color: #5b21b6; font-size: 13px;">מועד ראיון</th>
                </tr>
              </thead>
              <tbody>
                ${buildPendingInterviewsRowsHtml(pendingInterviews, baseUrl)}
              </tbody>
            </table>
            ${moreRowNote(pendingInterviews.length, 'interviews')}
          </div>
        `
        : ''

    const enteredTodayCount = inProcessCandidates.filter((c) => c.enteredToday).length
    const inProcessSection =
      inProcessCandidates.length > 0
        ? `
          <div style="margin-top: 24px;">
            <h2 style="margin: 0 0 10px 0; font-size: 17px; color: #1d4ed8;">
              🔄 מועמדים בתהליך פעיל כרגע (${inProcessCandidates.length} בכללי${enteredTodayCount > 0 ? ` | ${enteredTodayCount} היום` : ''})
            </h2>
            <table style="width: 100%; border-collapse: collapse; border: 1px solid #bfdbfe; border-radius: 8px; overflow: hidden;">
              <thead>
                <tr style="background: #eff6ff;">
                  <th style="padding: 10px 12px; text-align: right; color: #1e40af; font-size: 13px;">שם מועמד</th>
                  <th style="padding: 10px 12px; text-align: right; color: #1e40af; font-size: 13px;">טלפון</th>
                  <th style="padding: 10px 12px; text-align: right; color: #1e40af; font-size: 13px;">משרה / מעסיק</th>
                  <th style="padding: 10px 12px; text-align: center; color: #1e40af; font-size: 13px;">ותק בתהליך</th>
                  <th style="padding: 10px 12px; text-align: center; color: #1e40af; font-size: 13px;">ראיון</th>
                </tr>
              </thead>
              <tbody>
                ${buildInProcessRowsHtml(inProcessCandidates, baseUrl)}
              </tbody>
            </table>
            ${moreRowNote(inProcessCandidates.length, 'in-process')}
          </div>
        `
        : ''

    const topSummaryHtml = stats
      ? buildKpiSummaryGridHtml(stats)
      : `
        <table role="presentation" style="width: 100%; border-collapse: separate; border-spacing: 8px; margin: 0 -8px 8px -8px;">
          <tr>
            <td style="width: 50%; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; padding: 14px; text-align: center;">
              <div style="font-size: 24px; font-weight: bold; color: #047857;">${hired.length}</div>
              <div style="font-size: 13px; color: #065f46;">גוייסו</div>
            </td>
            <td style="width: 50%; background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 14px; text-align: center;">
              <div style="font-size: 24px; font-weight: bold; color: #b91c1c;">${rejected.length}</div>
              <div style="font-size: 13px; color: #991b1b;">לא התקבלו</div>
            </td>
          </tr>
        </table>
      `

    const html = `
      <!DOCTYPE html>
      <html dir="rtl" lang="he">
      <head><meta charset="UTF-8"></head>
      <body style="font-family: Arial, sans-serif; padding: 20px; background: #f3f4f6; direction: rtl;">
        <div style="max-width: 820px; margin: 0 auto; background: white; border-radius: 14px; overflow: hidden; box-shadow: 0 2px 12px rgba(15,23,42,0.08);">
          <div style="background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); color: white; padding: 26px 28px; text-align: center;">
            <h1 style="margin: 0; font-size: 23px;">📊 סיכום מועמדים מסונכרן — 22JOBS${safeReportTime ? ` (${safeReportTime})` : ''}</h1>
            <p style="margin: 8px 0 0 0; opacity: 0.9; font-size: 13px;">${todayDate} | חלון עדכון: ${safeWindow} | מסונכרן עם סטטוס חודשי ולוח הבקרה</p>
          </div>
          <div style="padding: 24px 26px;">
            ${topSummaryHtml}
            ${stats ? buildStatsSectionHtml(stats) : ''}
            ${pendingInterviewsSection}
            ${uploadedSection}
            ${sentSection}
            ${hiredSection}
            ${droppedSection}
            ${rejectedSection}
            ${inProcessSection}
            <div style="margin-top: 28px; text-align: center;">
              <a href="${baseUrl}/dashboard/monthly-status"
                 style="display: inline-block; background: #0f172a; color: white; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-size: 15px; font-weight: bold;">
                פתח סטטוס גיוס ב-CRM
              </a>
            </div>
          </div>
        </div>
      </body>
      </html>
    `

    const pendingTotalForSubject = stats?.totals?.pendingInterviewsTotal ?? pendingInterviews.length
    const subject = stats
      ? `📊 סיכום מועמדים${reportTimeLabel ? ` (${reportTimeLabel})` : ''} | הועלו: ${stats.uploaded.today} | נשלחו: ${stats.sentToEmployers?.today ?? 0} | בתהליך: ${stats.inProcess.today}/${stats.activeInProcessTotal} | ראיונות: ${pendingTotalForSubject} | גוייסו: ${stats.hired.today} | לא התקבלו: ${stats.rejected.today}`
      : `📊 דוח ${reportTimeLabel ? `${reportTimeLabel} ` : ''}- התקבלו (${hired.length}) / לא התקבלו (${rejected.length})`

    await sendEmail({
      from: `"דוחות Twenty2CRM" <${process.env.SMTP_USER || CRM_NOTIFY_DEFAULT_EMAIL}>`,
      to: toEmails,
      subject,
      html,
    })

    console.log(
      `📧 Synchronized candidate summary sent to ${toEmails.join(', ')}: uploadedToday=${uploadedToday.length}, hired=${hired.length}, rejected=${rejected.length}, sentToday=${sentToday.length}, inProcess=${inProcessCandidates.length} (${windowLabel})`
    )
    return { sent: true, recipients: toEmails }
  } catch (err) {
    console.error('❌ Failed to send status digest email:', err)
    return { sent: false, reason: 'error' }
  }
}
