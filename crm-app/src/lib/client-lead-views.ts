/**
 * תצוגות מוכנות של טבלת הלידים (לחזור היום, מחכים לטיפול, תור חיוג וכו').
 * אותו תנאי סינון משמש גם את הטבלה וגם את המונים בלוח, כדי שהמספר בקובייה
 * תמיד יתאים לרשימה שנפתחת ממנה.
 */
import type { Prisma } from '@prisma/client'
import { AUTO_CALL_QUEUE_WHERE, CALL_RESULT_GRACE_MINUTES, UNANSWERED_CALL_RESULTS } from './client-lead-calls'
import { startOfIsraelDay } from './client-email-outreach-queue'

export const LEAD_VIEWS = [
  'all',
  'has_email',
  'followup_today',
  'needs_handling',
  'interested',
  'call_queue',
  'called',
  'answered',
  'no_answer',
  'email_sent',
  'recruited',
  'not_relevant',
] as const

export type LeadView = (typeof LEAD_VIEWS)[number]

export function isLeadView(value: string | null): value is LeadView {
  return Boolean(value) && (LEAD_VIEWS as readonly string[]).includes(value as string)
}

/** סוף היום הנוכחי בשעון ישראל (תחילת מחר). */
export function endOfIsraelDay(now: Date = new Date()): Date {
  const start = startOfIsraelDay(now)
  return startOfIsraelDay(new Date(start.getTime() + 36 * 60 * 60 * 1000))
}

export function leadViewWhere(view: LeadView, now: Date = new Date()): Prisma.ClientLeadWhereInput {
  const interested: Prisma.ClientLeadWhereInput = {
    OR: [{ voiceCallInterested: true }, { seekingWorkers: true }],
  }

  switch (view) {
    case 'has_email':
      return { email: { not: null } }
    case 'followup_today':
      return { followUpAt: { lt: endOfIsraelDay(now) }, handled: false }
    case 'needs_handling':
      return {
        handled: false,
        status: { not: 'not_relevant' },
        OR: [{ voiceCallInterested: true }, { seekingWorkers: true }, { status: 'responded' }],
      }
    case 'interested':
      return interested
    case 'call_queue':
      return { ...AUTO_CALL_QUEUE_WHERE }
    case 'called':
      return { OR: [{ voiceCallAttemptedAt: { not: null } }, { voiceCallAt: { not: null } }] }
    case 'answered':
      return { OR: [{ voiceCallResult: 'answered' }, { voiceCallAt: { not: null } }] }
    case 'no_answer': {
      // תוצאה מפורשת (אין מענה/תפוס/נכשל) או חיוג ישן בלי שום דיווח אחרי זמן ההמתנה
      const graceCutoff = new Date(now.getTime() - CALL_RESULT_GRACE_MINUTES * 60000)
      return {
        voiceCallAt: null,
        OR: [
          { voiceCallResult: { in: [...UNANSWERED_CALL_RESULTS] } },
          { voiceCallResult: null, voiceCallAttemptedAt: { not: null, lt: graceCutoff } },
        ],
      }
    }
    case 'email_sent':
      return { emailSentAt: { not: null } }
    case 'recruited':
      return { recruitedAt: { not: null } }
    case 'not_relevant':
      return { status: 'not_relevant' }
    default:
      return {}
  }
}
