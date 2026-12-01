import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import twilio from "twilio"
import { z } from "zod"
import { isTwilioConfigured } from "@/lib/recontact-whatsapp"
import { requireAdminSession } from "@/lib/require-admin"
import {
  CLIENT_OUTREACH_MAX_RECIPIENTS,
  CLIENT_OUTREACH_TEST_PHONE,
  buildClientOutreachWhatsAppMessage,
  getClientOutreachContentSid,
  getClientWhatsAppFrom,
  maskPhone,
  normalizeMobileForWhatsApp,
} from "@/lib/client-outreach"

export const runtime = "nodejs"
export const maxDuration = 60

const TargetSchema = z.object({
  name: z.string().trim().optional().nullable(),
  value: z.string().trim().min(1),
})

const POST_SCHEMA = z.object({
  approved: z.literal(true),
  testMode: z.boolean().default(false),
  message: z.string().trim().min(1).max(1500).optional(),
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

// GET - סטטוס הגדרות (האם Twilio/מספר שני/תבנית מוכנים), לשימוש ה-UI
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const twilioConfigured = isTwilioConfigured(
      process.env.TWILIO_ACCOUNT_SID,
      process.env.TWILIO_AUTH_TOKEN
    )
    const clientFrom = getClientWhatsAppFrom(process.env.TWILIO_CLIENT_WHATSAPP_FROM)
    const contentSid = getClientOutreachContentSid(process.env.TWILIO_CLIENT_OUTREACH_CONTENT_SID)

    return NextResponse.json({
      twilioConfigured,
      senderConfigured: Boolean(clientFrom),
      templateApproved: Boolean(contentSid),
      maxRecipients: CLIENT_OUTREACH_MAX_RECIPIENTS,
      testPhoneMasked: maskPhone(CLIENT_OUTREACH_TEST_PHONE),
      defaultMessage: buildClientOutreachWhatsAppMessage(),
    })
  } catch {
    console.error("[send-client-whatsapp] status error")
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

    const { testMode, targets } = parsed.data
    const message = parsed.data.message || buildClientOutreachWhatsAppMessage()

    const accountSid = process.env.TWILIO_ACCOUNT_SID
    const authToken = process.env.TWILIO_AUTH_TOKEN
    if (!isTwilioConfigured(accountSid, authToken)) {
      return NextResponse.json(
        { error: "Twilio לא מוגדר ב-CRM. צריך TWILIO_ACCOUNT_SID ו-TWILIO_AUTH_TOKEN." },
        { status: 500 }
      )
    }

    const fromWhatsApp = getClientWhatsAppFrom(process.env.TWILIO_CLIENT_WHATSAPP_FROM)
    if (!fromWhatsApp) {
      return NextResponse.json(
        {
          error:
            "לא הוגדר מספר WhatsApp שני לפניות לקוחות. יש להגדיר TWILIO_CLIENT_WHATSAPP_FROM לאחר רישום sender ב-Twilio.",
        },
        { status: 500 }
      )
    }

    const contentSid = getClientOutreachContentSid(process.env.TWILIO_CLIENT_OUTREACH_CONTENT_SID)

    // ללא תבנית מאושרת ע"י Meta, וואטסאפ חוסם פתיחת שיחה עם מספר שמעולם לא כתב אלינו.
    // לכן: בלי contentSid, מאפשרים שליחה רק במצב בדיקה (למספר שלנו עצמו).
    if (!contentSid && !testMode) {
      return NextResponse.json(
        {
          error:
            "אין עדיין תבנית הודעה מאושרת ע\"י Meta (TWILIO_CLIENT_OUTREACH_CONTENT_SID). עד לאישור אפשר לשלוח רק במצב בדיקה (testMode=true) למספר שלכם עצמכם.",
          code: "TEMPLATE_NOT_APPROVED",
        },
        { status: 400 }
      )
    }

    const client = twilio(accountSid, authToken)
    const effectiveTargets = testMode
      ? [{ name: "בדיקה", value: CLIENT_OUTREACH_TEST_PHONE }]
      : targets

    const results: Array<{
      targetMasked: string
      name: string | null
      status: "sent" | "failed" | "skipped"
      reason?: string
    }> = []

    const batchSize = 10
    for (let i = 0; i < effectiveTargets.length; i += batchSize) {
      const batch = effectiveTargets.slice(i, i + batchSize)

      await Promise.all(
        batch.map(async (target) => {
          const mobile = normalizeMobileForWhatsApp(target.value)
          if (!mobile) {
            results.push({
              targetMasked: maskPhone(target.value),
              name: target.name ?? null,
              status: "skipped",
              reason: "מספר טלפון לא תקין",
            })
            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "whatsapp",
                  targetName: target.name || null,
                  targetValue: maskPhone(target.value),
                  status: "skipped",
                  errorReason: "מספר טלפון לא תקין",
                  testMode,
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
            return
          }

          const existingLead = await prisma.clientLead
            .findFirst({ where: { phone: mobile } })
            .catch(() => null)

          if (existingLead?.status === "not_relevant") {
            results.push({
              targetMasked: maskPhone(mobile),
              name: target.name ?? null,
              status: "skipped",
              reason: "סומן כ'לא רלוונטי' ברשימת הלידים - לא נשלח",
            })
            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "whatsapp",
                  targetName: target.name || null,
                  targetValue: maskPhone(mobile),
                  status: "skipped",
                  errorReason: "ליד מסומן כלא רלוונטי",
                  testMode,
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
            return
          }

          try {
            if (contentSid && !testMode) {
              await client.messages.create({
                from: fromWhatsApp,
                to: `whatsapp:+${mobile}`,
                contentSid,
                contentVariables: JSON.stringify({ 1: target.name || "" }),
              })
            } else {
              await client.messages.create({
                from: fromWhatsApp,
                to: `whatsapp:+${mobile}`,
                body: message,
              })
            }

            results.push({
              targetMasked: maskPhone(mobile),
              name: target.name ?? null,
              status: "sent",
            })

            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "whatsapp",
                  targetName: target.name || null,
                  targetValue: maskPhone(mobile),
                  status: "sent",
                  messageSnapshot: message,
                  testMode,
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
          } catch (error) {
            const reason = error instanceof Error ? error.message : "שגיאה לא ידועה"
            results.push({
              targetMasked: maskPhone(mobile),
              name: target.name ?? null,
              status: "failed",
              reason,
            })

            await prisma.clientOutreachLog
              .create({
                data: {
                  channel: "whatsapp",
                  targetName: target.name || null,
                  targetValue: maskPhone(mobile),
                  status: "failed",
                  errorReason: reason,
                  testMode,
                  sentByUserId: session.user?.id || null,
                },
              })
              .catch(() => {})
          }
        })
      )

      if (i + batchSize < effectiveTargets.length) {
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }

    return NextResponse.json({
      testMode,
      total: effectiveTargets.length,
      sent: results.filter((r) => r.status === "sent").length,
      failed: results.filter((r) => r.status === "failed").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      results,
    })
  } catch (error) {
    console.error("[send-client-whatsapp] error", error)
    return NextResponse.json({ error: "שליחת ההודעות נכשלה" }, { status: 500 })
  }
}
