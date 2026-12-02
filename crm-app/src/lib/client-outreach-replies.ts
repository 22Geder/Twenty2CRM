/**
 * סורק תשובות נכנסות בתיבת office@hr22group.com (דרך Gmail API) ומזהה אם ליד קיים
 * ענה למייל שלנו. כשיש תשובה: מסמן את הליד כ-"הגיב" (מחכה לטיפול), מתעד בהערות,
 * ושולח התראה מיידית למנהל קשרי הלקוחות.
 */
import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { createGmailClient } from './gmail-mailboxes'
import { getOutreachSenderEmail } from './gmail-send'
import { notifyHotLead } from './client-outreach-alerts'

const BOUNCE_OR_AUTO_PATTERN =
  /mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply|autoresponder|bounce/i

export function extractEmailAddress(headerValue: string | null | undefined): string | null {
  if (!headerValue) return null
  const bracketMatch = /<([^<>@\s]+@[^<>@\s]+)>/.exec(headerValue)
  const raw = bracketMatch ? bracketMatch[1] : headerValue
  const emailMatch = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(raw)
  return emailMatch ? emailMatch[0].toLowerCase() : null
}

export function isAutomatedBounceOrReply(fromEmail: string, autoSubmittedHeader?: string | null): boolean {
  if (BOUNCE_OR_AUTO_PATTERN.test(fromEmail)) return true
  const auto = (autoSubmittedHeader || '').trim().toLowerCase()
  if (auto && auto !== 'no') return true
  return false
}

export interface ReplyScanResult {
  checked: number
  matched: number
  updated: number
  skippedReason?: string
}

export async function scanClientOutreachEmailReplies(now: Date = new Date()): Promise<ReplyScanResult> {
  const senderEmail = getOutreachSenderEmail()
  const mailbox = await prisma.gmailMailbox.findFirst({
    where: { active: true, email: senderEmail },
  })
  if (!mailbox) {
    return { checked: 0, matched: 0, updated: 0, skippedReason: 'mailbox not connected' }
  }

  const gmail = createGmailClient(mailbox.refreshToken)
  const listRes = await gmail.users.messages.list({
    userId: 'me',
    q: 'in:inbox newer_than:7d -from:me',
    maxResults: 30,
  })
  const messages = listRes.data.messages || []
  if (messages.length === 0) {
    return { checked: 0, matched: 0, updated: 0 }
  }

  // טוענים כותרות + snippet עבור ההודעות האחרונות
  const parsedMessages: Array<{
    id: string
    fromEmail: string
    subject: string
    snippet: string
  }> = []

  for (const msg of messages) {
    if (!msg.id) continue
    try {
      const full = await gmail.users.messages.get({
        userId: 'me',
        id: msg.id,
        format: 'metadata',
        metadataHeaders: ['From', 'Subject', 'Auto-Submitted'],
      })
      const headers = full.data.payload?.headers || []
      const header = (name: string) =>
        headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || null

      const fromEmail = extractEmailAddress(header('From'))
      if (!fromEmail || fromEmail === senderEmail) continue
      if (isAutomatedBounceOrReply(fromEmail, header('Auto-Submitted'))) continue

      parsedMessages.push({
        id: msg.id,
        fromEmail,
        subject: header('Subject') || '(ללא נושא)',
        snippet: (full.data.snippet || '').trim(),
      })
    } catch {
      // הודעה בודדת שנכשלה לא עוצרת את הסריקה
    }
  }

  if (parsedMessages.length === 0) {
    return { checked: messages.length, matched: 0, updated: 0 }
  }

  const senderEmails = [...new Set(parsedMessages.map((m) => m.fromEmail))]
  const matchingLeads = await prisma.clientLead.findMany({
    where: { email: { in: senderEmails } },
  })
  const leadByEmail = new Map(
    matchingLeads.filter((l) => l.email).map((l) => [l.email!.toLowerCase(), l])
  )

  let matched = 0
  let updated = 0
  const timestamp = now.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })

  for (const msg of parsedMessages) {
    const lead = leadByEmail.get(msg.fromEmail)
    if (!lead || lead.status === 'not_relevant') continue
    matched += 1

    const markerKey = `reply:${msg.id}`
    try {
      await prisma.clientOutreachSetting.create({ data: { key: markerKey, value: now.toISOString() } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        continue // ההודעה הזו כבר עובדה בעבר
      }
      throw error
    }

    const noteLine = `[${timestamp} - תשובה במייל] ${msg.subject}${msg.snippet ? `: ${msg.snippet.slice(0, 300)}` : ''}`
    const combinedNotes = [lead.notes, noteLine].filter(Boolean).join('\n')

    await prisma.clientLead.update({
      where: { id: lead.id },
      data: {
        status: 'responded',
        handled: false,
        lastContactedAt: now,
        notes: combinedNotes,
      },
    })
    updated += 1

    await notifyHotLead({
      leadId: lead.id,
      name: lead.name,
      email: lead.email,
      phone: lead.phone,
      channel: 'email',
      summary: `${msg.subject}\n${msg.snippet}`.trim(),
    })
  }

  return { checked: messages.length, matched, updated }
}
