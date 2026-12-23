// עזרי פרופיל מועמד ל-bridge של Muse: מיסוך שם, ניסיון, רישיונות, סטטוס וסיבות התאמה.
import {
  CRM_CAMPAIGN_DOMAINS,
  sanitizeEmployerNamesFromText,
  type CrmCampaignDomainKey,
} from './crm-campaign-intelligence'
import { normalizeLocalityComplete } from './israel-locations-complete'
import type { EvidenceMatch, PreparedMatchingCandidate } from './matching-engine'
import { getMatchingConcept, matchingEvidenceContext } from './matching-text'

const HONORIFIC_PREFIXES = new Set(['מר', 'גב', 'גברת', 'דר', 'ד״ר', 'ד"ר', 'עוד', 'עו״ד', 'עו"ד'])

const WAREHOUSE_EXPERIENCE_CONCEPTS = [
  'warehouse',
  'picking',
  'goods_receiving',
  'inventory_controller',
  'warehouse_manager',
  'forklift_operation',
  'wms_operator',
  'reach_truck',
  'turret_truck',
  'clamp_truck',
  'wms',
  'rf_scanner',
  'inventory',
] as const

const ASHDOD_PRIORITY_SURROUNDING_CITIES = new Set(
  ['אשדוד', 'אשקלון', 'גן יבנה', 'בני דרום', 'קריית מלאכי', 'קרית מלאכי'].map((c) =>
    normalizeLocalityComplete(c)
  )
)

export const NO_ANSWER_EVIDENCE_RE =
  /(?:לא ענה|לא עונה|אין מענה|לא עונים|מסנן|מסננת|ניתק בפרצוף|ניתק שיחה|לא חזר להודע|לא חזרה להודע|לא הגיע לראיון|לא הגיעה לראיון|no[\s_-]?answer|unanswered|did not answer)/i

export const UNSUBSCRIBE_EVIDENCE_RE =
  /(?:ביקש להסיר|ביקשה להסיר|להסיר מרשימת|ביקש לא לשלוח|ביקשה לא לשלוח|הסרה מרשימת התפוצה)/i

export type MuseCrmCandidateStatusHe = 'חדש' | 'בתהליך' | 'נפל' | 'הושם'
export type MuseCrmCandidateStatusCode = 'new' | 'in_process' | 'dropped' | 'placed'

export function formatCandidatePrivacyName(
  fullName?: string | null,
  knownEmployerNames: readonly string[] = []
): string {
  if (!fullName) return 'מועמד'
  const sanitized = sanitizeEmployerNamesFromText(fullName, knownEmployerNames)
    .replace(/[\w.-]+@[\w.-]+\.\w+/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[()[\]{}<>|/\\,;:+*=~`!@#$%^&?_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const tokens = sanitized
    .split(' ')
    .map((t) => t.replace(/^[-."׳״']+|[-."׳״']+$/g, '').trim())
    .filter((t) => t.length > 0 && !HONORIFIC_PREFIXES.has(t.toLowerCase()))

  if (tokens.length === 0) return 'מועמד'
  const firstName = tokens[0]
  if (tokens.length === 1) return firstName

  const familyToken = tokens[1]
  const firstLetterMatch = familyToken.match(/\p{L}/u)
  if (!firstLetterMatch) return firstName
  return `${firstName} ${firstLetterMatch[0]}.`
}

function parseExplicitYearsFromLine(text: string): number | null {
  const range = text.match(/(\d+(?:\.\d+)?)\s*[-–—]\s*\d+(?:\.\d+)?\s*(?:שנות?|שנים|years?)/i)
  if (range) return Number(range[1])
  const match = text.match(
    /(\d+(?:\.\d+)?)\s*\+?\s*(?:שנות?\s+(?:ניסיון|נסיון)|שנ(?:ה|ים)|years?\s+(?:of\s+)?experience)/i
  )
  if (match) return Number(match[1])
  if (/שנתיים\s*(?:ניסיון|נסיון)?|(?:ניסיון|נסיון)\s*(?:של\s*)?שנתיים/.test(text)) return 2
  const words: Record<string, number> = {
    אחת: 1,
    שנה: 1,
    שלוש: 3,
    ארבע: 4,
    חמש: 5,
    שש: 6,
    שבע: 7,
    שמונה: 8,
    תשע: 9,
    עשר: 10,
  }
  const spelled = text.match(/(אחת|שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר)\s+שנ(?:ים|ות)/)
  return spelled ? words[spelled[1]] : null
}

export function extractWarehouseExperienceYears(
  candidate: { currentTitle?: string | null; yearsOfExperience?: number | null },
  prepared: PreparedMatchingCandidate,
  inferredDomain: CrmCampaignDomainKey | null,
  asOf: Date
): number | null {
  const resumeSource = prepared.sources.find((s) => s.field === 'resume')
  const intervals: Array<[number, number]> = []
  let explicitMax: number | null = null
  const currentMonth = asOf.getUTCFullYear() * 12 + asOf.getUTCMonth()

  if (resumeSource && prepared.quality !== 'unreadable' && resumeSource.original.trim()) {
    for (const conceptId of WAREHOUSE_EXPERIENCE_CONCEPTS) {
      const items = resumeSource.index.byConcept.get(conceptId) ?? []
      for (const found of items) {
        if (found.assertion !== 'positive') continue
        const context = matchingEvidenceContext(resumeSource.original, found)
        if (/השכלה|לימודי|אוניברסיטה|מכללה|education|university|college/i.test(context)) {
          continue
        }
        const yrs = parseExplicitYearsFromLine(context)
        if (yrs !== null && yrs >= 0 && yrs <= 50) {
          explicitMax = Math.max(explicitMax ?? 0, yrs)
        }
        const dates = context.match(
          /(?:(\d{1,2})[/.])?((?:19|20)\d{2})\s*[-–—]\s*(?:(?:(\d{1,2})[/.])?((?:19|20)\d{2})|(היום|כיום|עד היום|present|current))/i
        )
        if (!dates) continue
        const fromMonth = dates[1] ? Number(dates[1]) : 12
        const toMonth = dates[3] ? Number(dates[3]) : 1
        if (fromMonth < 1 || fromMonth > 12 || toMonth < 1 || toMonth > 12) continue
        const from = Number(dates[2]) * 12 + fromMonth - 1
        const to = dates[5] ? currentMonth : Number(dates[4]) * 12 + toMonth - 1
        if (to > from && to <= currentMonth && from > 1900 * 12) {
          intervals.push([from, to])
        }
      }
    }
  }

  intervals.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const range of intervals) {
    const prev = merged[merged.length - 1]
    if (prev && range[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], range[1])
    } else {
      merged.push([range[0], range[1]])
    }
  }
  const intervalYears =
    merged.length > 0
      ? Math.round((merged.reduce((sum, [f, t]) => sum + (t - f), 0) / 12) * 10) / 10
      : null

  if (explicitMax !== null || intervalYears !== null) {
    return Math.max(explicitMax ?? 0, intervalYears ?? 0)
  }

  if (
    typeof candidate.yearsOfExperience === 'number' &&
    candidate.yearsOfExperience >= 0 &&
    inferredDomain === 'warehouse_logistics'
  ) {
    const titleSource = prepared.sources.find((s) => s.field === 'currentTitle')
    const titleRoleIds = titleSource
      ? [...titleSource.index.byConcept.keys()].filter(
          (id) => getMatchingConcept(id)?.kind === 'role'
        )
      : []
    const warehouseDomainDef = CRM_CAMPAIGN_DOMAINS.find((d) => d.key === 'warehouse_logistics')
    const warehouseConceptSet = new Set(warehouseDomainDef?.conceptIds ?? [])
    if (
      titleRoleIds.length === 0 ||
      titleRoleIds.some(
        (id) => warehouseConceptSet.has(id) || getMatchingConcept(id)?.family === 'logistics'
      )
    ) {
      return candidate.yearsOfExperience
    }
  }

  return null
}

export function extractForkliftLicenseSummary(prepared: PreparedMatchingCandidate): {
  status: 'yes' | 'no' | 'operator_unverified' | 'unknown'
  hasLicense: boolean | null
  types: string[]
  summaryHe: string
} {
  const usableSources = prepared.sources.filter(
    (s) => !(s.field === 'resume' && prepared.quality === 'unreadable')
  )
  const licenseEv = usableSources.flatMap((s) => s.index.byConcept.get('forklift_license') ?? [])
  const operatorEv = usableSources.flatMap((s) => s.index.byConcept.get('forklift_operation') ?? [])

  const hasPositiveLicense = licenseEv.some((e) => e.assertion === 'positive')
  const hasNegatedLicense = !hasPositiveLicense && licenseEv.some((e) => e.assertion === 'negated')
  const hasPositiveOperator = operatorEv.some((e) => e.assertion === 'positive')

  const typeSet = new Set<string>()
  const addConceptType = (conceptId: string, labelHe: string) => {
    const ev = usableSources.flatMap((s) => s.index.byConcept.get(conceptId) ?? [])
    if (ev.some((e) => e.assertion === 'positive')) typeSet.add(labelHe)
  }
  addConceptType('reach_truck', 'היגש')
  addConceptType('turret_truck', 'צריח')
  addConceptType('clamp_truck', 'חבק')

  for (const source of usableSources) {
    for (const rawLine of source.original.split(/[\r\n;|]+/)) {
      const line = rawLine.trim()
      if (!line || !/מלגז|forklift/i.test(line)) continue
      if (/(?:אין|ללא|לא מחזיק|לא מחזיקה|without|no)\s+(?:רישיון|רשיון)?\s*מלגז/i.test(line)) {
        continue
      }
      if (/מכולות/.test(line)) typeSet.add('מכולות')
      if (/ללא הגבלת משקל|ללא הגבלה/.test(line)) typeSet.add('ללא הגבלת משקל')
      const weightMatch = line.match(/עד\s*(15|16|20|30)\s*טון/)
      if (weightMatch) typeSet.add(`עד ${weightMatch[1]} טון`)
      if (/חשמלית/.test(line)) typeSet.add('חשמלית')
      if (/דיזל/.test(line)) typeSet.add('דיזל')
    }
  }

  const types = [...typeSet]
  if (hasPositiveLicense) {
    return {
      status: 'yes',
      hasLicense: true,
      types,
      summaryHe: types.length > 0 ? `כן (${types.join(', ')})` : 'כן',
    }
  }
  if (hasNegatedLicense) {
    return {
      status: 'no',
      hasLicense: false,
      types: [],
      summaryHe: 'לא',
    }
  }
  if (hasPositiveOperator || types.length > 0) {
    return {
      status: 'operator_unverified',
      hasLicense: null,
      types,
      summaryHe:
        types.length > 0
          ? `ניסיון מלגזן (${types.join(', ')}) — יש לאמת רישיון בתוקף`
          : 'ניסיון מלגזן — יש לאמת רישיון בתוקף',
    }
  }
  return {
    status: 'unknown',
    hasLicense: null,
    types: [],
    summaryHe: 'לא צוין',
  }
}

export function extractDrivingLicenseSummary(prepared: PreparedMatchingCandidate): {
  status: 'yes' | 'no' | 'unknown'
  hasLicense: boolean | null
  categories: string[]
  summaryHe: string
} {
  const usableSources = prepared.sources.filter(
    (s) => !(s.field === 'resume' && prepared.quality === 'unreadable')
  )
  const categoriesSet = new Set<string>()

  const checkConcept = (conceptId: string, cat: string) => {
    const ev = usableSources.flatMap((s) => s.index.byConcept.get(conceptId) ?? [])
    if (ev.some((e) => e.assertion === 'positive')) categoriesSet.add(cat)
  }
  checkConcept('license_b', 'B')
  checkConcept('license_c1', 'C1')
  checkConcept('license_c', 'C')

  let hasGeneralPositive = false
  let hasGeneralNegated = false

  for (const source of usableSources) {
    for (const rawLine of source.original.split(/[\r\n;|]+/)) {
      const line = rawLine.trim()
      if (!line) continue
      const negatedDriving =
        /(?:אין|ללא|לא מחזיק|לא מחזיקה|without|no)\s+(?:רישיון|רשיון)\s+נהיגה/i.test(line)
      if (negatedDriving) {
        hasGeneralNegated = true
        continue
      }
      if (/(?:רישיון|רשיון)\s+(?:נהיגה\s+)?(?:מסוג\s+)?e\b|סמיטריילר/i.test(line)) {
        categoriesSet.add('E')
      }
      if (/(?:רישיון|רשיון|נהג)[^.\n]{0,25}מעל\s*(?:12|15)\s*טון/i.test(line)) {
        categoriesSet.add('C')
      } else if (/(?:רישיון|רשיון|נהג)[^.\n]{0,25}עד\s*(?:12|15)\s*טון/i.test(line)) {
        categoriesSet.add('C1')
      }
      if (/(?:רישיון|רשיון)\s+נהיגה(?!\s*(?:ל?מלגזה))/i.test(line)) {
        hasGeneralPositive = true
      }
    }
  }

  const categories = [...categoriesSet]
  if (categories.length > 0 || hasGeneralPositive) {
    return {
      status: 'yes',
      hasLicense: true,
      categories,
      summaryHe: categories.length > 0 ? `כן (${categories.join(', ')})` : 'כן',
    }
  }
  if (hasGeneralNegated) {
    return {
      status: 'no',
      hasLicense: false,
      categories: [],
      summaryHe: 'לא',
    }
  }
  return {
    status: 'unknown',
    hasLicense: null,
    categories: [],
    summaryHe: 'לא צוין',
  }
}

export function inferCandidateDomainAndRoles(prepared: PreparedMatchingCandidate): {
  domain: CrmCampaignDomainKey | null
  domainLabelHe: string | null
  detectedRolesHe: string[]
} {
  const usableSources = prepared.sources.filter(
    (s) => !(s.field === 'resume' && prepared.quality === 'unreadable')
  )
  const roleLabels = new Set<string>()
  const weightedConcepts = new Map<string, number>()

  for (const source of usableSources) {
    const weight = source.field === 'currentTitle' ? 3 : source.field === 'resume' ? 2 : 1
    for (const [conceptId, items] of source.index.byConcept.entries()) {
      if (!items.some((i) => i.assertion === 'positive')) continue
      weightedConcepts.set(conceptId, (weightedConcepts.get(conceptId) ?? 0) + weight)
      const concept = getMatchingConcept(conceptId)
      if (concept?.kind === 'role') {
        roleLabels.add(concept.label)
      }
    }
  }

  let bestDomain: { key: CrmCampaignDomainKey; labelHe: string; score: number } | null = null
  for (const domainDef of CRM_CAMPAIGN_DOMAINS) {
    let score = 0
    for (const cid of domainDef.conceptIds) {
      score += (weightedConcepts.get(cid) ?? 0) * 2
    }
    for (const [cid, w] of weightedConcepts.entries()) {
      const fam = getMatchingConcept(cid)?.family
      if (fam && domainDef.conceptFamilies.includes(fam)) {
        score += w
      }
    }
    if (score > 0 && (!bestDomain || score > bestDomain.score)) {
      bestDomain = { key: domainDef.key, labelHe: domainDef.labelHe, score }
    }
  }

  return {
    domain: bestDomain?.key ?? null,
    domainLabelHe: bestDomain?.labelHe ?? null,
    detectedRolesHe: [...roleLabels],
  }
}

export function resolveCandidateCrmStatusForMuse(candidate: {
  hiredAt?: Date | null
  employmentStatus?: string | null
  inProcessPositionId?: string | null
  inProcessAt?: Date | null
  applications?: ReadonlyArray<{ status?: string | null }>
  interviews?: ReadonlyArray<{ status?: string | null }>
}): { statusHe: MuseCrmCandidateStatusHe; statusCode: MuseCrmCandidateStatusCode } {
  const apps = candidate.applications ?? []
  const interviews = candidate.interviews ?? []
  const empStatus = (candidate.employmentStatus || '').trim().toUpperCase()

  const isEnded = empStatus === 'ENDED'
  const isPlaced =
    !isEnded &&
    (empStatus === 'EMPLOYED' ||
      candidate.hiredAt != null ||
      apps.some((a) => {
        const st = (a.status || '').toUpperCase()
        return st === 'HIRED' || st === 'ACCEPTED'
      }))

  if (isPlaced) {
    return { statusHe: 'הושם', statusCode: 'placed' }
  }

  const TERMINAL_APP_STATUSES = new Set(['REJECTED', 'WITHDRAWN', 'HIRED', 'ACCEPTED'])
  const hasActiveApplication = apps.some(
    (a) => !TERMINAL_APP_STATUSES.has((a.status || '').trim().toUpperCase())
  )
  const hasScheduledInterview = interviews.some(
    (iv) => (iv.status || '').trim().toUpperCase() === 'SCHEDULED'
  )

  const isInActiveProcess =
    !isEnded &&
    empStatus !== 'REJECTED' &&
    (empStatus === 'IN_PROCESS' ||
      candidate.inProcessPositionId != null ||
      hasActiveApplication ||
      hasScheduledInterview)

  if (isInActiveProcess) {
    return { statusHe: 'בתהליך', statusCode: 'in_process' }
  }

  const wasDropped =
    isEnded ||
    empStatus === 'REJECTED' ||
    candidate.inProcessAt != null ||
    apps.length > 0 ||
    interviews.some((iv) =>
      ['CANCELLED', 'NO_SHOW', 'COMPLETED'].includes((iv.status || '').trim().toUpperCase())
    )

  if (wasDropped) {
    return { statusHe: 'נפל', statusCode: 'dropped' }
  }

  return { statusHe: 'חדש', statusCode: 'new' }
}

export function buildShortMuseMatchReasons(
  match: EvidenceMatch,
  knownEmployerNames: readonly string[]
): string[] {
  const reasons: string[] = []

  const positiveRoles = [
    ...new Set(
      match.evidence
        .filter(
          (e) => e.assertion === 'positive' && getMatchingConcept(e.concept)?.kind === 'role'
        )
        .map((e) => e.term)
    ),
  ]
  if (match.roleMatch === 'direct' && positiveRoles.length > 0) {
    reasons.push(`ניסיון מתועד: ${positiveRoles.slice(0, 3).join(', ')}`)
  } else if (match.roleMatch === 'related') {
    reasons.push('רקע מתועד בתחום לוגיסטי קרוב')
  } else if (match.roleMatch === 'metadata') {
    reasons.push('תגית מקצועית תואמת בכרטיס המועמד')
  }

  const metCredentialsAndSkills = [
    ...new Set(
      match.evidence
        .filter((e) => {
          if (e.assertion !== 'positive') return false
          const kind = getMatchingConcept(e.concept)?.kind
          return kind === 'credential' || kind === 'skill'
        })
        .map((e) => e.term)
    ),
  ]
  if (metCredentialsAndSkills.length > 0) {
    reasons.push(`יתרונות מזוהים: ${metCredentialsAndSkills.slice(0, 3).join(', ')}`)
  }

  if (match.storyAdjustment?.points) {
    reasons.push(...match.storyAdjustment.reasons)
  }

  if (match.location.eligible === true) {
    if (match.location.matchType === 'exact' && match.location.matchedCity) {
      reasons.push(`מגורים ב${match.location.matchedCity}`)
    } else if (match.location.matchType === 'transport' && match.location.matchedCity) {
      reasons.push(
        match.location.distanceKm && match.location.distanceKm > 0
          ? `קרוב להסעה מ${match.location.matchedCity} (~${match.location.distanceKm} ק"מ)`
          : `הסעה מפורשת מ${match.location.matchedCity}`
      )
    } else if (match.location.distanceKm !== null && match.location.matchedCity) {
      reasons.push(`קרבה גיאוגרפית (~${match.location.distanceKm} ק"מ מ${match.location.matchedCity})`)
    } else {
      reasons.push(sanitizeEmployerNamesFromText(match.location.reason, knownEmployerNames))
    }
  } else if (match.location.candidateCity === null) {
    reasons.push('עיר מגורים לא מזוהה — נדרש אימות')
  }

  const unverifiedMandatory = match.requirements
    .filter((r) => r.importance !== 'preferred' && r.status === 'unknown')
    .map((r) => sanitizeEmployerNamesFromText(r.text, knownEmployerNames).trim())
    .filter(Boolean)

  if (unverifiedMandatory.length > 0) {
    const shortReq =
      unverifiedMandatory[0].length > 52
        ? `${unverifiedMandatory[0].slice(0, 49).trim()}...`
        : unverifiedMandatory[0]
    reasons.push(`לבירור: ${shortReq}`)
  }

  return reasons.slice(0, 5)
}

export function isCityInTargetPriorityBelt(
  candidateCity: string | null,
  targetCity: string | null,
  distanceToTargetKm: number | null
): boolean {
  if (!candidateCity) return false
  const candNorm = normalizeLocalityComplete(candidateCity)
  if (targetCity) {
    const targetNorm = normalizeLocalityComplete(targetCity)
    if (candNorm === targetNorm) return true
    if (targetNorm === normalizeLocalityComplete('אשדוד')) {
      if (ASHDOD_PRIORITY_SURROUNDING_CITIES.has(candNorm)) return true
    }
  }
  return distanceToTargetKm !== null && distanceToTargetKm <= 17
}
