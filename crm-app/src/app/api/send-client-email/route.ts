import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { z } from "zod"
import { sendCrmEmail, isCrmEmailConfigured } from "@/lib/email-sender"
import { getActiveGmailSenderAddress, sendViaGmailApi } from "@/lib/gmail-send"
import { requireAdminSession } from "@/lib/require-admin"
import {
  CLIENT_OUTREACH_MAX_RECIPIENTS,
  buildClientOutreachEmailBody,
  buildClientOutreachEmailSubject,
  isValidEmail,
  maskEmail,
} from "@/lib/client-outreach"

export const runtime = "nodejs"
export const maxDuration = 60

const TargetSchema = z.object({
  name: z.string().trim().optional().nullable(),
  value: z.string().trim().min(1),
})

const POST_SCHEMA = z.object({
  approved: z.literal(true),
  subject: z.string().trim().min(1).max(200).optional(),
  message: z.string().trim().min(1).max(5000).optional(),
  targets: z.array(TargetSchema).min(1).max(CLIENT_OUTREACH_MAX_RECIPIENTS),
})

const rateBuckets = new Map<string, { count: number; resetAt: number }>()
const RATE_LIMIT = 50
const RATE_WINDOW_MS = 60 * 60 * 1000

function checkRateLimit(key: string): boolean {
  const now = Date.now()
  const bucket = rateBuckets.get(key)
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return true
  }
  if (bucket.count >= RATE_LIMIT) return false
  bucket.count += 1
  return true
}

// GET - סטטוס הגדרות (האם חשבון מייל מוגדר), והודעת ברירת מחדל
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const gmailSenderAddress = await getActiveGmailSenderAddress()
    const emailConfigured = Boolean(gmailSenderAddress) || isCrmEmailConfigured()

    return NextResponse.json({
      emailConfigured,
      sendingMethod: gmailSenderAddress ? "gmail" : isCrmEmailConfigured() ? "smtp" : null,
      gmailSenderAddress,
      maxRecipients: CLIENT_OUTREACH_MAX_RECIPIENTS,
      defaultSubject: buildClientOutreachEmailSubject(),
      defaultMessage: buildClientOutreachEmailBody(),
    })
  } catch {
    console.error("[send-client-email] status error")
    return NextResponse.json({ error: "Failed to load status" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const userKey = session.user?.email || session.user?.id || "unknown"
    if (!checkRateLimit(userKey)) {
      return NextResponse.json(
        { error: "יותר מדי שליחות. נסה שוב בעוד שעה." },
        { status: 429 }
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = POST_SCHEMA.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "בקשה לא תקינה. יש לאשר שליחה (approved=true) ולצרף יעדים." },
        { status: 400 }
      )
    }

    const { targets } = parsed.data

    const gmailSenderAddress = await getActiveGmailSenderAddress()
    if (!gmailSenderAddress && !isCrmEmailConfigured()) {
      return NextResponse.json(
        { error: "חשבון מייל לא מוגדר ב-CRM (לא מחובר Gmail ואין RESEND_API_KEY/SMTP)." },
        { status: 500 }
      )
    }

    const results: Array<{
      targetMasked: string
      name: string | null
      status: "sent" | "failed" | "skipped"
      reason?: string
    }> = []

    const batchSize = 10
    for (let i = 0; i < targets.length; i += batchSize) {
      const batch = targets.slice(i, i + batchSize)

      await Promise.all(
        batch.map(async (target) => {
          const email = target.value.trim()
          if (!isValidEmail(email)) {
            results.push({
              targetMasked: maskEmail(email),
              name: target.name ?? null,
              status: "skipped",
              reason: "כתובת מייל לא תקינה",
            })
            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "email",
                  targetName: target.name || null,
                  targetValue: maskEmail(email),
                  status: "skipped",
                  errorReason: "כתובת מייל לא תקינה",
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
            return
          }

          const emailLower = email.toLowerCase()
          const existingLead = await prisma.clientLead
            .findUnique({ where: { email: emailLower } })
            .catch(() => null)

          if (existingLead?.status === "not_relevant") {
            results.push({
              targetMasked: maskEmail(email),
              name: target.name ?? null,
              status: "skipped",
              reason: "סומן כ'לא רלוונטי' ברשימת הלידים - לא נשלח",
            })
            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "email",
                  targetName: target.name || null,
                  targetValue: maskEmail(email),
                  status: "skipped",
                  errorReason: "ליד מסומן כלא רלוונטי",
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
            return
          }

          const subject = parsed.data.subject || buildClientOutreachEmailSubject(target.name)
          const text = parsed.data.message || buildClientOutreachEmailBody(target.name)
          const html = `
            <div dir="rtl" style="font-family: Arial, sans-serif; font-size: 16px; line-height: 1.6;">
              ${text.replace(/\n/g, "<br>")}
            </div>
          `

          try {
            if (gmailSenderAddress) {
              await sendViaGmailApi({ to: email, subject, html, text, fromName: "22JOBS" })
            } else {
              await sendCrmEmail({
                from: `"22JOBS" <${process.env.SMTP_USER || process.env.EMAIL_FROM || "noreply@22jobs.co.il"}>`,
                to: email,
                subject,
                html,
                text,
              })
            }

            await prisma.clientLead
              .upsert({
                where: { email: emailLower },
                create: {
                  name: target.name || null,
                  email: emailLower,
                  source: "email_send",
                  status: "contacted",
                  lastContactedAt: new Date(),
                },
                update: {
                  name: existingLead?.name || target.name || null,
                  status: !existingLead || existingLead.status === "new" ? "contacted" : existingLead.status,
                  lastContactedAt: new Date(),
                },
              })
              .catch(() => {})

            results.push({
              targetMasked: maskEmail(email),
              name: target.name ?? null,
              status: "sent",
            })

            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "email",
                  targetName: target.name || null,
                  targetValue: maskEmail(email),
                  status: "sent",
                  messageSnapshot: `${subject}\n\n${text}`,
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
          } catch (error) {
            const reason = error instanceof Error ? error.message : "שגיאה לא ידועה"
            results.push({
              targetMasked: maskEmail(email),
              name: target.name ?? null,
              status: "failed",
              reason,
            })

            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "email",
                  targetName: target.name || null,
                  targetValue: maskEmail(email),
                  status: "failed",
                  errorReason: reason,
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
          }
        })
      )

      if (i + batchSize < targets.length) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }

    return NextResponse.json({
      total: targets.length,
      sent: results.filter((r) => r.status === "sent").length,
      failed: results.filter((r) => r.status === "failed").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      results,
    })
  } catch (error) {
    console.error("[send-client-email] error", error)
    return NextResponse.json({ error: "שליחת המיילים נכשלה" }, { status: 500 })
  }
}
