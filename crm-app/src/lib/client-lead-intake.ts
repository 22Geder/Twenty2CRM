/**
 * קליטת רשימת לידים אחת לכל הערוצים: שומר/מעדכן לידים (בלי כפילויות לפי מייל או
 * טלפון), מסמן אותם לחיוג אוטומטי, ומכניס את בעלי המייל לתור המיילים המתוזמן.
 */
import { prisma } from './prisma'
import {
  buildClientOutreachEmailBody,
  buildClientOutreachEmailSubject,
  isValidEmail,
} from './client-outreach'
import { enqueueClientEmailOutreachTargets } from './client-email-outreach-queue'
import { toE164Israel } from './client-lead-calls'
import { normalizeLeadJobType } from './client-lead-job-types'
import { emailOutreachPriority, evaluateLeadRelevance } from './client-lead-filter'
import type { ParsedLeadRow } from './client-lead-import'

export interface IntakeOptions {
  source: 'manual' | 'csv' | 'excel'
  jobType: string | null
  autoEmail: boolean
  autoCall: boolean
}

export interface IntakeResult {
  found: number
  created: number
  updated: number
  emailQueued: number
  emailSkipped: number
  callQueued: number
  firstEmailAt: Date | null
  lastEmailAt: Date | null
}

/** צורה אחידה למספר טלפון (ספרות בלבד עם קידומת 972), כדי שאותו מספר בפורמטים שונים יזוהה כליד אחד. */
export function canonicalPhone(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  const e164 = toE164Israel(value)
  return e164 ? e164.slice(1) : value
}

export async function intakeClientLeads(rows: ParsedLeadRow[], options: IntakeOptions): Promise<IntakeResult> {
  let created = 0
  let updated = 0
  let callQueued = 0
  const emailCandidates: Array<{ email: string; alreadySent: boolean; notRelevant: boolean; priority: number }> = []

  for (const row of rows) {
    const email = row.email && isValidEmail(row.email) ? row.email.toLowerCase() : null
    let phone = canonicalPhone(row.phone)
    const name = row.name?.trim() || null
    // תחום שנבחר בטופס גובר; אחרת התחום שכתוב בקובץ לאותה שורה (מנורמל לעברית)
    const jobType = normalizeLeadJobType(options.jobType || row.jobType)
    if (!email && !phone) continue

    let existing = email ? await prisma.clientLead.findUnique({ where: { email } }) : null
    if (!existing && phone) {
      const samePhone = await prisma.clientLead.findFirst({ where: { phone } })
      if (samePhone && email && samePhone.email && samePhone.email !== email) {
        // אותו טלפון (מרכזייה של חברה) אבל איש קשר אחר עם מייל אחר: ליד נפרד למייל בלבד,
        // כדי לא לאבד את המייל וגם לא לחייג לאותו מספר פעמיים.
        phone = null
      } else {
        existing = samePhone
      }
    }

    const effectiveName =
      existing?.name && /[A-Za-z\u0590-\u05FF]/.test(existing.name) ? existing.name : name || existing?.name || null
    const effectiveJobType = existing?.jobType || jobType
    const effectiveEmail = existing?.email || email
    const relevance = evaluateLeadRelevance({
      name: effectiveName,
      email: effectiveEmail,
      jobType: effectiveJobType,
      notes: existing?.notes,
    })

    // ליד ישן שכבר נוצר איתו קשר שלא דרך מייל מתועד (כנראה שיחה ידנית) לא נכנס לחיוג אוטומטי.
    const legacyContact = Boolean(existing?.lastContactedAt && !existing.emailSentAt)
    const neverCalled =
      !existing || (!existing.voiceCallAttemptedAt && !existing.voiceCallAt && !legacyContact)
    const wantsCall = relevance.relevant && options.autoCall && Boolean(existing?.phone || phone) && neverCalled

    const filterNote = !relevance.relevant
      ? `סונן אוטומטית: ${relevance.reason || 'לא רלוונטי'}`
      : null
    const appendFilterNote = (prev: string | null | undefined) => {
      if (!filterNote) return prev ?? undefined
      if (prev && prev.includes(filterNote)) return prev
      return prev ? `${prev}\n${filterNote}` : filterNote
    }

    if (existing) {
      const lead = await prisma.clientLead.update({
        where: { id: existing.id },
        data: {
          // שם בלי אותיות (מספר סידורי שנקלט בטעות כשם) מוחלף בשם האמיתי מהקובץ
          name: effectiveName,
          phone: existing.phone || phone,
          // מייל נוסף רק אם לליד הקיים אין מייל (email ייחודי - לא דורסים)
          ...(email && !existing.email ? { email } : {}),
          jobType: effectiveJobType,
          ...(!relevance.relevant
            ? {
                status: 'not_relevant',
                autoCallEnabled: false,
                notes: appendFilterNote(existing.notes),
              }
            : wantsCall && existing.status !== 'not_relevant'
              ? { autoCallEnabled: true }
              : {}),
        },
      })
      updated += 1
      if (relevance.relevant && wantsCall && lead.autoCallEnabled && !existing.autoCallEnabled) callQueued += 1
      if (lead.email) {
        emailCandidates.push({
          email: lead.email,
          // ליד ישן שנוצר איתו קשר לפני שנוסף תיעוד המייל נחשב כמי שכבר קיבל פנייה
          alreadySent: Boolean(lead.emailSentAt) || legacyContact,
          notRelevant: !relevance.relevant || lead.status === 'not_relevant',
          priority: emailOutreachPriority(relevance),
        })
      }
    } else {
      await prisma.clientLead.create({
        data: {
          name,
          email,
          phone,
          source: options.source,
          jobType,
          status: relevance.relevant ? 'new' : 'not_relevant',
          autoCallEnabled: wantsCall,
          ...(filterNote ? { notes: filterNote } : {}),
        },
      })
      created += 1
      if (wantsCall) callQueued += 1
      if (email) {
        emailCandidates.push({
          email,
          alreadySent: false,
          notRelevant: !relevance.relevant,
          priority: emailOutreachPriority(relevance),
        })
      }
    }
  }

  let emailQueued = 0
  let emailSkipped = 0
  let firstEmailAt: Date | null = null
  let lastEmailAt: Date | null = null

  if (options.autoEmail && emailCandidates.length > 0) {
    // ממיינים לפי עדיפות (נהגי שטח + HR ראשונים) כדי שיתוזמנו מוקדם יותר בתור
    const sortedCandidates = [...emailCandidates].sort((a, b) => a.priority - b.priority)
    const emails = [...new Set(sortedCandidates.map((c) => c.email))]
    const alreadyInQueue = await prisma.clientEmailOutreachQueueItem.findMany({
      where: { targetEmail: { in: emails }, status: { in: ['QUEUED', 'PROCESSING', 'SENT'] } },
      select: { targetEmail: true },
    })
    const blocked = new Set(alreadyInQueue.map((q) => q.targetEmail))
    for (const c of sortedCandidates) {
      if (c.alreadySent || c.notRelevant) blocked.add(c.email)
    }

    const targets = emails.filter((e) => !blocked.has(e)).map((email) => ({ name: null, email }))
    emailSkipped = emails.length - targets.length

    if (targets.length > 0) {
      // נוסח כללי בלי שם: השם שמזוהה מקובץ לא תמיד שם חברה, ולא רוצים פנייה עם שם שגוי.
      const queued = await enqueueClientEmailOutreachTargets(
        targets,
        buildClientOutreachEmailSubject(),
        buildClientOutreachEmailBody()
      )
      emailQueued = queued.queued
      firstEmailAt = queued.firstScheduledAt
      lastEmailAt = queued.lastScheduledAt
    }
  }

  return {
    found: rows.length,
    created,
    updated,
    emailQueued,
    emailSkipped,
    callQueued,
    firstEmailAt,
    lastEmailAt,
  }
}
