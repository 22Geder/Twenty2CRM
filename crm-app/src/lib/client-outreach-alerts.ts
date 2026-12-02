/**
 * התראה מיידית במייל כשליד מביע עניין (ענה "כן" לבוט הקולי או הגיב למייל יוצא).
 * נשלחת אל כתובת הדוחות (CLIENT_OUTREACH_REPORT_EMAIL / office@hr22group.com).
 */
import { sendViaGmailApi } from './gmail-send'
import { dashboardUrl, getReportRecipient } from './client-outreach-report'

export interface HotLeadAlertInput {
  leadId: string
  name: string | null
  email: string | null
  phone: string | null
  channel: 'voice' | 'email'
  summary?: string | null
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export async function notifyHotLead(input: HotLeadAlertInput): Promise<void> {
  const to = getReportRecipient()
  const leadLabel = input.name || input.phone || input.email || input.leadId
  const channelLabel = input.channel === 'voice' ? 'שיחת בוט קולי' : 'תשובה במייל'
  const leadsLink = `${dashboardUrl()}/leads?view=needs_handling`
  const subject = `🔥 ליד חם מבקש חזרה (${channelLabel}): ${leadLabel}`

  const textLines = [
    `ליד חדש ממתין לטיפול (${channelLabel})`,
    `שם: ${input.name || '—'}`,
    `טלפון: ${input.phone || '—'}`,
    `מייל: ${input.email || '—'}`,
    ...(input.summary ? ['', `תקציר / הודעה:`, input.summary] : []),
    '',
    `לטיפול בטבלת הלידים: ${leadsLink}`,
  ]

  const html = `
    <div dir="rtl" style="font-family: Arial, sans-serif; font-size: 15px; line-height: 1.6; color:#0f172a; max-width:560px;">
      <h2 style="margin:0 0 8px;color:#0f172a;">ליד חם ממתין לטיפול</h2>
      <p style="margin:0 0 14px;color:#475569;">מקור: <strong>${escapeHtml(channelLabel)}</strong></p>
      <table style="border-collapse:collapse;width:100%;margin-bottom:14px;">
        <tr><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;">שם</td><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-weight:bold;">${escapeHtml(input.name || '—')}</td></tr>
        <tr><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;">טלפון</td><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;" dir="ltr" align="left">${escapeHtml(input.phone || '—')}</td></tr>
        <tr><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;">מייל</td><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;" dir="ltr" align="left">${escapeHtml(input.email || '—')}</td></tr>
      </table>
      ${
        input.summary
          ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 14px;margin-bottom:16px;">
               <strong>פרטים:</strong><br/>${escapeHtml(input.summary).replace(/\n/g, '<br/>')}
             </div>`
          : ''
      }
      <p><a href="${escapeHtml(leadsLink)}" style="display:inline-block;background:#0f172a;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">פתח בטבלת הלידים</a></p>
    </div>
  `

  try {
    await sendViaGmailApi({ to, subject, html, text: textLines.join('\n'), fromName: '22JOBS CRM' })
  } catch (error) {
    console.error('[client-outreach-alerts] failed to send hot lead alert:', error instanceof Error ? error.message : 'unknown')
  }
}
