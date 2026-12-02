import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getResendApiKey } from '@/lib/env'
import { sendCrmEmail } from '@/lib/email-sender'
import { sendWeeklyProcessCheckEmail, getNotifyEmails } from '@/lib/process-notifications'

async function sendEmail(options: { from: string, to: string | string[], subject: string, html: string }) {
  await sendCrmEmail(options)
}

// API לשליחת תזכורות ראיונות ומועמדים בתהליך
// GET - בדיקה ושליחת תזכורות
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') || 'both' // 'interviews', 'in-process', 'weekly-process', 'both'
    
    const results: {
      interviewReminders: Array<{ id: string; name: string }>
      inProcessReminders: Array<{ id: string; name: string }>
      weeklyProcessReminders?: Array<{ id: string; name: string }>
    } = {
      interviewReminders: [],
      inProcessReminders: [],
    }

    // בדיקת הגדרות מייל
    const smtpPassword = process.env.SMTP_PASSWORD || process.env.SMTP_PASS
    if (!getResendApiKey() && (!process.env.SMTP_USER || !smtpPassword)) {
      return NextResponse.json({ error: "Email not configured - set RESEND_API_KEY or SMTP credentials" }, { status: 500 })
    }

    // 📅 תזכורות לראיונות היום
    if (type === 'interviews' || type === 'both') {
      const today = new Date()
      today.setHours(0, 0, 0, 0)
      const tomorrow = new Date(today)
      tomorrow.setDate(tomorrow.getDate() + 1)

      const interviewsToday = await prisma.candidate.findMany({
        where: {
          interviewDate: {
            gte: today,
            lt: tomorrow,
          },
          interviewReminderSent: false,
          employmentStatus: 'IN_PROCESS',
        },
        include: {
          inProcessPosition: {
            include: { employer: true }
          }
        }
      })

      if (interviewsToday.length > 0) {
        // יצירת רשימת ראיונות להיום
        const interviewList = interviewsToday.map(c => 
          `• ${c.name} - ${c.phone || 'אין טלפון'} - ${c.inProcessPosition?.title || 'משרה לא ידועה'} (${c.inProcessPosition?.employer?.name || ''})`
        ).join('\n')

        const emailHtml = `
          <!DOCTYPE html>
          <html dir="rtl" lang="he">
          <head><meta charset="UTF-8"></head>
          <body style="font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5;">
            <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
              <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; text-align: center;">
                <h1 style="margin: 0; font-size: 24px;">📅 תזכורת ראיונות להיום</h1>
                <p style="margin: 10px 0 0 0; opacity: 0.9;">${today.toLocaleDateString('he-IL', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
              </div>
              <div style="padding: 30px;">
                <h2 style="color: #333; margin-top: 0;">יש לך ${interviewsToday.length} ראיונות היום:</h2>
                <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
                  <pre style="margin: 0; font-family: Arial; white-space: pre-wrap; line-height: 1.8;">${interviewList}</pre>
                </div>
                <a href="${process.env.NEXTAUTH_URL || 'https://twenty2crm-production-7997.up.railway.app'}/dashboard/monthly-status" 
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
          subject: `📅 ${interviewsToday.length} ראיונות היום - ${today.toLocaleDateString('he-IL')}`,
          html: emailHtml,
        })

        // סימון שהתזכורת נשלחה
        await prisma.candidate.updateMany({
          where: {
            id: { in: interviewsToday.map(c => c.id) }
          },
          data: { interviewReminderSent: true }
        })

        results.interviewReminders = interviewsToday.map(c => ({ id: c.id, name: c.name }))
      }
    }

    // 🔄 סיכום מועמדים בתהליך (נשלח ב-09:00, 12:00 ו-15:00 שעון ישראל)
    if (type === 'in-process' || type === 'both') {
      const inProcessCandidates = await prisma.candidate.findMany({
        where: {
          employmentStatus: 'IN_PROCESS',
        },
        include: {
          inProcessPosition: {
            include: { employer: true }
          }
        },
        orderBy: { inProcessAt: 'desc' }
      })

      if (inProcessCandidates.length > 0) {
        const nowIsrael = new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
        const todayDateStr = new Date().toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' })
        const enteredTodayCount = inProcessCandidates.filter(
          (c) => c.inProcessAt && new Date(c.inProcessAt).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' }) === todayDateStr
        ).length

        const candidateList = inProcessCandidates.map(c => {
          const isNewToday =
            c.inProcessAt &&
            new Date(c.inProcessAt).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' }) === todayDateStr
          const daysInProcess = c.inProcessAt 
            ? Math.floor((Date.now() - new Date(c.inProcessAt).getTime()) / (1000 * 60 * 60 * 24))
            : 0
          const interviewInfo = c.interviewDate 
            ? `📅 ראיון: ${new Date(c.interviewDate).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' })}`
            : '⚠️ אין תאריך ראיון'
          const badge = isNewToday ? '🆕 נכנס היום | ' : ''
          return `• ${badge}${c.name} | ${c.phone || ''} | ${c.inProcessPosition?.title || 'משרה לא ידועה'} | ${daysInProcess} ימים בתהליך | ${interviewInfo}`
        }).join('\n')

        const emailHtml = `
          <!DOCTYPE html>
          <html dir="rtl" lang="he">
          <head><meta charset="UTF-8"></head>
          <body style="font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5;">
            <div style="max-width: 700px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
              <div style="background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%); color: white; padding: 30px; text-align: center;">
                <h1 style="margin: 0; font-size: 24px;">🔄 סיכום מועמדים בתהליך</h1>
                <p style="margin: 10px 0 0 0; opacity: 0.9;">סיכום יומי (09:00 / 12:00 / 15:00) - ${nowIsrael}</p>
              </div>
              <div style="padding: 30px;">
                <h2 style="color: #333; margin-top: 0;">${inProcessCandidates.length} מועמדים בתהליך כרגע${enteredTodayCount > 0 ? ` (${enteredTodayCount} נכנסו היום)` : ''}:</h2>
                <div style="background: #f0f9ff; padding: 20px; border-radius: 8px; margin: 20px 0; border-right: 4px solid #3b82f6;">
                  <pre style="margin: 0; font-family: Arial; white-space: pre-wrap; line-height: 2; font-size: 14px;">${candidateList}</pre>
                </div>
                <div style="display: flex; gap: 10px; margin-top: 20px;">
                  <a href="${process.env.NEXTAUTH_URL || 'https://twenty2crm-production-7997.up.railway.app'}/dashboard/monthly-status?filter=in-process" 
                     style="display: inline-block; background: #3b82f6; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none;">
                    צפה במועמדים בתהליך
                  </a>
                </div>
              </div>
            </div>
          </body>
          </html>
        `

        await sendEmail({
          from: `"מעקב Twenty2CRM" <${process.env.SMTP_USER || getNotifyEmails()[0]}>`,
          to: getNotifyEmails(),
          subject: `🔄 סיכום מועמדים בתהליך (${inProcessCandidates.length}${enteredTodayCount > 0 ? `, ${enteredTodayCount} חדשים היום` : ''})`,
          html: emailHtml,
        })

        results.inProcessReminders = inProcessCandidates.map(c => ({ id: c.id, name: c.name }))
      }
    }

    // ⏰ מעקב שבועי - מועמדים שבתהליך כבר 7+ ימים
    if (type === 'weekly-process') {
      const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

      const weeklyProcessCandidates = await prisma.candidate.findMany({
        where: {
          employmentStatus: 'IN_PROCESS',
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

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      ...results,
      message: `נשלחו ${results.interviewReminders.length} תזכורות ראיונות, ${results.inProcessReminders.length} עדכוני מועמדים בתהליך`
    })

  } catch (error) {
    console.error("Error sending reminders:", error)
    return NextResponse.json(
      { error: "Failed to send reminders", details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

// POST - הפעלה ידנית של תזכורות
export async function POST(request: NextRequest) {
  return GET(request)
}
