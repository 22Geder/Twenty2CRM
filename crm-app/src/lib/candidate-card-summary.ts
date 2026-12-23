// תקציר כרטיס מועמד למגייס — קריאת story שמור והיסטוריית תהליך.
// בלי ייבוא שרת (prisma/crypto) כדי שרכיב client יוכל להשתמש. הגנה מלאה על JSON פגום.

export interface CandidateCardStory {
  mainRole: string | null
  domains: Array<{ name: string; years: number | null }>
  physicalWork: 'yes' | 'no' | 'unknown'
  licenses: Array<{ name: string; evidenceQuote: string }>
  shifts: string | null
  summaryHe: string
  needsReview: boolean
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

export function parseCandidateCardStory(aiProfile: string | null | undefined): CandidateCardStory | null {
  if (!aiProfile) return null
  try {
    const story = JSON.parse(aiProfile)?.story
    if (!story || typeof story !== 'object') return null
    const summaryHe = str(story.summaryHe) ?? ''
    const mainRole = str(story.mainRole?.value)
    const domains = Array.isArray(story.domains)
      ? story.domains
          .map((d: any) => ({ name: str(d?.name) ?? '', years: typeof d?.years === 'number' ? d.years : null }))
          .filter((d: { name: string }) => d.name)
          .slice(0, 4)
      : []
    const licenses = Array.isArray(story.licenses)
      ? story.licenses
          .map((l: any) => ({ name: str(l?.name) ?? '', evidenceQuote: str(l?.evidenceQuote) ?? '' }))
          .filter((l: { name: string; evidenceQuote: string }) => l.name && l.evidenceQuote)
          .slice(0, 4)
      : []
    if (!summaryHe && !mainRole && !domains.length && !licenses.length) return null
    return {
      mainRole,
      domains,
      physicalWork: story.physicalWork?.value === 'yes' || story.physicalWork?.value === 'no' ? story.physicalWork.value : 'unknown',
      licenses,
      shifts: str(story.shifts?.value),
      summaryHe,
      needsReview: Array.isArray(story.needsReview) && story.needsReview.length > 0,
    }
  } catch {
    return null
  }
}

const STATUS_HE: Record<string, string> = {
  NEW: 'חדש',
  SCREENING: 'בסינון',
  PHONE_INTERVIEW: 'ראיון טלפוני',
  ONSITE_INTERVIEW: 'ראיון',
  OFFER: 'הצעה',
  ACCEPTED: 'התקבל',
  REJECTED: 'לא התקבל',
  WITHDRAWN: 'הסיר מועמדות',
}

export interface CandidateHistoryItem {
  id: string
  title: string
  employer: string | null
  statusHe: string
  appliedAt: string | null
  doNotReoffer: boolean
}

export function candidateHistory(applications: any[] | null | undefined, limit = 5): CandidateHistoryItem[] {
  if (!Array.isArray(applications)) return []
  return applications.slice(0, limit).map((app: any) => ({
    id: String(app?.id ?? ''),
    title: str(app?.position?.title) ?? 'משרה',
    employer: str(app?.position?.employer?.name),
    statusHe: STATUS_HE[String(app?.status ?? '')] ?? str(app?.status) ?? 'בתהליך',
    appliedAt: str(app?.appliedAt),
    doNotReoffer: app?.status === 'REJECTED' || app?.status === 'WITHDRAWN',
  }))
}
