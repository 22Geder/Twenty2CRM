// פרטיות ל-bridge של Muse: ניקוי שמות לקוחות, מזהה מעסיק אנונימי וחשיפת טלפון מבוקרת.
import crypto from 'node:crypto'
import { extractMentionedCities } from './matching-location'
import { prisma } from './prisma'

const COMPANY_SUFFIX = /\s*(?:בע["״'׳]?מ|בעמ|ltd\.?|inc\.?)\s*$/i
const GENERIC_COMPANY_WORDS = new Set(['לוגיסטיקה', 'שירותים', 'קבוצת', 'חברת', 'רשת', 'תעשיות', 'שיווק', 'הפצה', 'ישראל', 'בית', 'מערכות', 'פתרונות', 'אחזקות'])

function brandVariants(name: string): string[] {
  const full = name.trim()
  const noSuffix = full.replace(COMPANY_SUFFIX, '').trim()
  const short = noSuffix.split(/\s+/).filter(word => !GENERIC_COMPANY_WORDS.has(word)).join(' ')
  // שם מקוצר שהוא שם יישוב ("אשדוד") היה מוחק ערים מהטקסט.
  const safeShort = short.length >= 3 && extractMentionedCities(short).length === 0 ? short : ''
  return [full, noSuffix, safeShort].filter(item => item.length >= 2)
}

export type Scrubber = (text: string | null | undefined) => string

/** מוחק שמות לקוחות, מיילים, טלפונים וקישורים; שומר על שבירת שורות. */
export function buildScrubber(employerNames: readonly (string | null | undefined)[]): Scrubber {
  const variants = [...new Set(employerNames.flatMap(name => (name ? brandVariants(name) : [])))]
    .sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const brands = variants.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:של\\s+)?[ולבמשה]{0,2}(?:${variants.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
    : null
  return text => {
    if (!text) return ''
    let result = text
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, ' ')
      .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
      .replace(/(?<!\d)(?:\+?972[\s-]?|0)(?:\d[\s-]?){7,8}\d(?!\d)/g, ' ')
    if (brands) result = result.replace(brands, 'חברה מובילה')
    return result
      .split('\n')
      .map(line => line.replace(/[^\S\n]{2,}/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
  }
}

/** מזהה יציב ולא הפיך: מאפשר לזהות "אותו מעסיק" בלי לדעת מי הוא. */
export function employerRef(employerId: string | null | undefined): string | null {
  if (!employerId) return null
  const secret = process.env.MUSE_API_KEY?.trim() || 'muse-bridge'
  return `emp_${crypto.createHmac('sha256', secret).update(employerId).digest('hex').slice(0, 10)}`
}

/** טלפון מלא רק למזהים שנמסרו במפורש, ולעולם לא למי שביקש הסרה. */
export function canRevealContact(
  request: { includeContact?: boolean; contactCandidateIds?: readonly string[] },
  candidateId: string,
  unsubscribed: boolean
): boolean {
  return Boolean(request.includeContact && !unsubscribed && request.contactCandidateIds?.includes(candidateId))
}

export function contactNoticeHe(request: { includeContact?: boolean; contactCandidateIds?: readonly string[] }): string {
  if (!request.includeContact) return 'פרטי קשר ממוסכים. ללא קורות חיים או מסמכים.'
  if (!request.contactCandidateIds?.length) {
    return 'לא נחשפו טלפונים: יש לשלוח contactCandidateIds עם המועמדים הספציפיים שאבירן אישר.'
  }
  return 'טלפון מלא הוחזר רק למועמדים שב-contactCandidateIds. שום הודעה לא נשלחת אוטומטית.'
}

/** רישום ביקורת ללא PII בכל בקשת חשיפה. */
export async function auditContactReveal(action: string, requestedIds: readonly string[], revealedPhones: number) {
  await Promise.resolve()
    .then(() =>
      prisma.activityLog?.create({
        data: {
          type: 'MUSE_BRIDGE_CONTACT_REVEAL',
          description: `Muse bridge ${action}: revealed ${revealedPhones} phones`,
          metadata: JSON.stringify({ action, requestedCandidateIds: requestedIds, revealedPhones }),
        },
      })
    )
    .catch(() => null)
}
