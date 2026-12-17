/**
 * "הפעל את הרשימה": מכניס לידים קיימים (שנבחרו בטבלה, או כל הרשימה) לתור המיילים
 * המתוזמן ולתור החיוג האוטומטי. לא שולח ולא מחייג בעצמו - רק מתזמן, והמתזמנים
 * הקבועים ממשיכים לפי הכללים (שעות, תקרה יומית, מרווחים).
 */
import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { buildClientOutreachEmailBody, buildClientOutreachEmailSubject, isValidEmail } from './client-outreach'
import { enqueueClientEmailOutreachTargets } from './client-email-outreach-queue'
import { emailOutreachPriority, evaluateLeadRelevance } from './client-lead-filter'

export const MAX_RUN_LEADS = 5000

export interface RunLead {
  id: string
  name?: string | null
  jobType?: string | null
  notes?: string | null
  email: string | null
  phone: string | null
  status: string
  emailSentAt: Date | null
  lastContactedAt: Date | null
  voiceCallAttemptedAt: Date | null
  voiceCallAt: Date | null
  autoCallEnabled: boolean
}

export interface RunPlan {
  /** מיילים שייכנסו לתור (לפני בדיקת "כבר בתור") */
  emailTargets: string[]
  /** לידים שייכנסו לתור החיוג */
  callIds: string[]
  alreadyEmailed: number
  alreadyCalled: number
  alreadyInCallQueue: number
  notRelevant: number
}

/** מחליט מה מותר להפעיל לכל ליד. בלי גישה למסד הנתונים, כדי שאפשר לבדוק את הכללים. */
export function planOutreachRun(leads: RunLead[], options: { email: boolean; call: boolean }): RunPlan {
  const plan: RunPlan = {
    emailTargets: [],
    callIds: [],
    alreadyEmailed: 0,
    alreadyCalled: 0,
    alreadyInCallQueue: 0,
    notRelevant: 0,
  }
  const seenEmails = new Set<string>()
  const prioritizedEmails: Array<{ email: string; priority: number }> = []

  for (const lead of leads) {
    if (lead.status === 'not_relevant') {
      plan.notRelevant += 1
      continue
    }
    const relevance = evaluateLeadRelevance({
      name: lead.name,
      email: lead.email,
      jobType: lead.jobType,
      notes: lead.notes,
    })
    if (!relevance.relevant) {
      plan.notRelevant += 1
      continue
    }
    // ליד ישן שנוצר איתו קשר בלי תיעוד מייל (כנראה שיחה ידנית): לא פונים אליו שוב אוטומטית
    const legacyContact = Boolean(lead.lastContactedAt && !lead.emailSentAt)

    if (options.email && lead.email && isValidEmail(lead.email)) {
      const email = lead.email.toLowerCase()
      if (lead.emailSentAt || legacyContact) plan.alreadyEmailed += 1
      else if (!seenEmails.has(email)) {
        seenEmails.add(email)
        prioritizedEmails.push({ email, priority: emailOutreachPriority(relevance) })
      }
    }

    if (options.call && lead.phone) {
      if (lead.voiceCallAttemptedAt || lead.voiceCallAt || legacyContact) plan.alreadyCalled += 1
      else if (lead.autoCallEnabled) plan.alreadyInCallQueue += 1
      else plan.callIds.push(lead.id)
    }
  }

  prioritizedEmails.sort((a, b) => a.priority - b.priority)
  plan.emailTargets = prioritizedEmails.map((item) => item.email)

  return plan
}

export interface RunResult {
  selected: number
  emailQueued: number
  emailAlreadyQueued: number
  emailAlreadySent: number
  callQueued: number
  callAlreadyQueued: number
  callAlreadyDone: number
  notRelevant: number
  firstEmailAt: Date | null
  lastEmailAt: Date | null
  truncated: boolean
}

export async function startOutreachForLeads(
  where: Prisma.ClientLeadWhereInput,
  options: { email: boolean; call: boolean }
): Promise<RunResult> {
  const rows = await prisma.clientLead.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    take: MAX_RUN_LEADS + 1,
    select: {
      id: true,
      name: true,
      jobType: true,
      notes: true,
      email: true,
      phone: true,
      status: true,
      emailSentAt: true,
      lastContactedAt: true,
      voiceCallAttemptedAt: true,
      voiceCallAt: true,
      autoCallEnabled: true,
    },
  })
  const truncated = rows.length > MAX_RUN_LEADS
  const leads = truncated ? rows.slice(0, MAX_RUN_LEADS) : rows
  const plan = planOutreachRun(leads, options)

  let callQueued = 0
  for (let i = 0; i < plan.callIds.length; i += 500) {
    const result = await prisma.clientLead.updateMany({
      // התנאים חוזרים כאן כדי שליד שחויג בינתיים לא ייכנס שוב לתור
      where: {
        id: { in: plan.callIds.slice(i, i + 500) },
        voiceCallAttemptedAt: null,
        voiceCallAt: null,
        status: { not: 'not_relevant' },
      },
      data: { autoCallEnabled: true },
    })
    callQueued += result.count
  }

  let emailQueued = 0
  let emailAlreadyQueued = 0
  let firstEmailAt: Date | null = null
  let lastEmailAt: Date | null = null

  if (plan.emailTargets.length > 0) {
    const inQueue = new Set<string>()
    for (let i = 0; i < plan.emailTargets.length; i += 500) {
      const found = await prisma.clientEmailOutreachQueueItem.findMany({
        where: {
          targetEmail: { in: plan.emailTargets.slice(i, i + 500) },
          status: { in: ['QUEUED', 'PROCESSING', 'SENT'] },
        },
        select: { targetEmail: true },
      })
      for (const item of found) inQueue.add(item.targetEmail)
    }
    const targets = plan.emailTargets.filter((email) => !inQueue.has(email)).map((email) => ({ name: null, email }))
    emailAlreadyQueued = plan.emailTargets.length - targets.length

    if (targets.length > 0) {
      // נוסח כללי בלי שם, כמו בקליטת לידים: השם ברשימה לא תמיד שם של חברה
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
    selected: leads.length,
    emailQueued,
    emailAlreadyQueued,
    emailAlreadySent: plan.alreadyEmailed,
    callQueued,
    callAlreadyQueued: plan.alreadyInCallQueue,
    callAlreadyDone: plan.alreadyCalled,
    notRelevant: plan.notRelevant,
    firstEmailAt,
    lastEmailAt,
    truncated,
  }
}
