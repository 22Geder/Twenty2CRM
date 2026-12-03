import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { sendCrmEmail } from '@/lib/email-sender'
import { sendViaGmailApi } from '@/lib/gmail-send'
import { CANDIDATE_IN_PROCESS_WHERE } from '@/lib/candidate-status'
import {
  sendWeeklyProcessCheckEmail,
  getNotifyEmails,
  getStatusDigestPeriodBounds,
} from '@/lib/process-notifications'
import { runCandidateStatusDigest } from '@/lib/status-digest'

async function sendEmail(options: { from: string, to: string | string[], subject: string, html: string }) {
  const recipients = Array.isArray(options.to) ? options.to.filter(Boolean) : [options.to].filter(Boolean)
  if (recipients.length === 0) {
    throw new Error('No email recipients')
  }

  // ניסיון ראשון: שליחה ישירה דרך תיבת ה-Gmail המחוברת (office@hr22group.com) - פעם אחת בלבד
  try {
    await sendViaGmailApi({
      to: recipients.join(', '),
      subject: options.subject,
      html: options.html,
      fromName: 'מעקב Twenty2CRM',
    })
    return
  } catch (gmailErr) {
    console.warn('⚠️ Gmail API summary send skipped/failed, falling back to sendCrmEmail:', gmailErr instanceof Error ? gmailErr.message : 'unknown')
  }

  // גיבוי בלבד (אם Gmail API נכשל) דרך Resend או SMTP
  await sendCrmEmail(options)
}

// API לשליחת תזכורות ראיונות וסיכום מועמדים מסונכרן (09:00, 12:00, 15:00)
// GET / POST - בדיקה ושליחת תזכורות ודוח מועמדים
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') || 'both' // 'interviews', 'in-process', 'status-digest', 'weekly-process', 'both'
    const forceSend = request.method === 'POST' || searchParams.get('force') === '1'
    const now = new Date()

    const results: Record<string, unknown> = {
      interviewReminders: [],
      inProcessReminders: [],
    }

    // 📅 תזכורות לראיונות היום (לפי שעון ישראל ומסונכרן עם סטטוס בתהליך)
    if (type === 'interviews' || type === 'both') {
      const { todayStart } = getStatusDigestPeriodBounds(now)
      const tomorrowStart = new Date(todayStart.getTime() + 86_400_000)

      const interviewsToday = await prisma.candidate.findMany({
        where: {
          ...CANDIDATE_IN_PROCESS_WHERE,
          interviewDate: {
            gte: todayStart,
            lt: tomorrowStart,
          },
          interviewReminderSent: false,
        },
        include: {
          inProcessPosition: {
            include: { employer: true }
          }
        }
      })

      if (interviewsToday.length > 0) {
        const interviewList = interviewsToday.map(c => 
          `• ${c.name} - ${c.phone || 'אין טלפון'} - ${c.inProcessPosition?.title || 'משרה לא ידועה'} (${c.inProcessPosition?.employer?.name || ''})`
        ).join('\n')
        const todayLabel = now.toLocaleDateString('he-IL', {
          timeZone: 'Asia/Jerusalem',
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })

        const emailHtml = `
          <!DOCTYPE html>
          <html dir="rtl" lang="he">
          <head><meta charset="UTF-8"></head>
          <body style="font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5;">
            <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
              <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; text-align: center;">
                <h1 style="margin: 0; font-size: 24px;">📅 תזכורת ראיונות להיום</h1>
                <p style="margin: 10px 0 0 0; opacity: 0.9;">${todayLabel}</p>
              </div>
              <div style="padding: 30px;">
                <h2 style="color: #333; margin-top: 0;">יש לך ${interviewsToday.length} ראיונות היום:</h2>
                <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
                  <pre style="margin: 0; font-family: Arial; white-space: pre-wrap; line-height: 1.8;">${interviewList}</pre>
                </div>
                <a href="${process.env.NEXTAUTH_URL || 'https://twenty2crm-production.up.railway.app'}/dashboard/monthly-status" 
                   style="display: inline-block; background: #667eea; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; margin-top: 10px;">
                  צפה בסטטוס חודשי
                </a>
              </div>
            </div>
          </body>
          </html>
        `

        await sendEmail({
          from: `"תזכורות Twenty2CRM" <${process.env.SMTP_USER || getNotifyEmails()[0]}>`,
          to: getNotifyEmails(),
          subject: `📅 ${interviewsToday.length} ראיונות היום - ${now.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' })}`,
          html: emailHtml,
        })

        await prisma.candidate.updateMany({
          where: {
            id: { in: interviewsToday.map(c => c.id) }
          },
          data: { interviewReminderSent: true }
        })

        results.interviewReminders = interviewsToday.map(c => ({ id: c.id, name: c.name }))
      }
    }

    // ⏰ מעקב שבועי - מועמדים שבתהליך כבר 7+ ימים
    if (type === 'weekly-process') {
      const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

      const weeklyProcessCandidates = await prisma.candidate.findMany({
        where: {
          ...CANDIDATE_IN_PROCESS_WHERE,
          inProcessAt: { lte: oneWeekAgo },
        },
        include: {
          inProcessPosition: {
            include: { employer: true }
          }
        },
        orderBy: { inProcessAt: 'asc' }
      })

      await sendWeeklyProcessCheckEmail(weeklyProcessCandidates)
      results.weeklyProcessReminders = weeklyProcessCandidates.map(c => ({ id: c.id, name: c.name }))
    }

    // 📊 סיכום מועמדים מסונכרן (09:00, 12:00, 15:00) - מאחד ?type=in-process ו-?type=status-digest
    if (type === 'status-digest' || type === 'in-process' || type === 'both') {
      results.statusDigest = await runCandidateStatusDigest(now, { forceSend })
    }

    const interviewCount = Array.isArray(results.interviewReminders) ? results.interviewReminders.length : 0
    return NextResponse.json({
      success: true,
      timestamp: now.toISOString(),
      ...results,
      message: `נשלחו ${interviewCount} תזכורות ראיונות${results.statusDigest ? ', הופק סיכום מועמדים מסונכרן' : ''}`
    })

  } catch (error) {
    console.error("Error sending reminders:", error)
    return NextResponse.json(
      { error: "Failed to send reminders", details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

// POST - הפעלה ידנית של תזכורות / סיכום מועמדים
export async function POST(request: NextRequest) {
  return GET(request)
}
