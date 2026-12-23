// סריקת מאגר המועמדים מול משרות פתוחות עבור Muse: סינון, מיון יציב ועימוד. קריאה בלבד.
import { z } from 'zod'
import { prisma } from './prisma'
import {
  CRM_CAMPAIGN_DOMAINS,
  filterAndRankEnrichedPositions,
  loadActiveEnrichedCrmPositions,
  type CrmCampaignDomainKey,
  type EnrichedCrmPosition,
} from './crm-campaign-intelligence'
import { getDistanceKm } from './israel-distance'
import { normalizeLocalityComplete } from './israel-locations-complete'
import { matchingPositionSelect } from './matching-api'
import {
  compareEvidenceMatches,
  evaluatePreparedLocation,
  evaluatePreparedMatch,
  isSuggestedMatch,
  prepareMatchingCandidate,
  prepareMatchingPosition,
  type EvidenceMatch,
  type PreparedMatchingPosition,
} from './matching-engine'
import { evaluateMatchingLocation } from './matching-location'
import { isCurrentStory, parseStoredStory } from './candidate-story'
import { normalizeMatchingText } from './matching-text'
import { maskPhone, normalizeMobileForWhatsApp } from './recontact-whatsapp'
import {
  NO_ANSWER_EVIDENCE_RE,
  UNSUBSCRIBE_EVIDENCE_RE,
  buildShortMuseMatchReasons,
  extractDrivingLicenseSummary,
  extractForkliftLicenseSummary,
  extractWarehouseExperienceYears,
  formatCandidatePrivacyName,
  inferCandidateDomainAndRoles,
  isCityInTargetPriorityBelt,
  resolveCandidateCrmStatusForMuse,
  type MuseCrmCandidateStatusCode,
} from './muse-candidate-profile'
import {
  auditContactReveal,
  buildScrubber,
  canRevealContact,
  contactNoticeHe,
  maskEmailAddress,
  realEmail,
  type Scrubber,
} from './muse-privacy'

export const DOMAIN_KEYS = CRM_CAMPAIGN_DOMAINS.map(d => d.key) as [CrmCampaignDomainKey, ...CrmCampaignDomainKey[]]

export const MUSE_PAGE_LIMITS = { max: 500, defaultLimit: 50 } as const

const STATUS_ALIASES: Record<string, MuseCrmCandidateStatusCode> = {
  new: 'new', in_process: 'in_process', dropped: 'dropped', placed: 'placed',
  'חדש': 'new', 'בתהליך': 'in_process', 'נפל': 'dropped', 'הושם': 'placed',
}
const statusValue = z.enum(['new', 'in_process', 'dropped', 'placed', 'חדש', 'בתהליך', 'נפל', 'הושם'])
const forkliftValue = z.enum(['yes', 'no', 'operator_unverified', 'unknown'])
const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}(?:T.*)?$/, 'ISO date YYYY-MM-DD')
  .refine(value => !Number.isNaN(Date.parse(value)), 'ISO date YYYY-MM-DD')

export const pageShape = {
  offset: z.number().int().min(0).max(100_000).optional().default(0),
  limit: z.number().int().min(1).max(MUSE_PAGE_LIMITS.max).optional(),
}

export const candidateFilterShape = {
  onlyCity: z.union([z.boolean(), z.string().trim().min(1).max(80)]).optional(),
  onlyNew: z.boolean().optional(),
  status: z.union([statusValue, z.array(statusValue).min(1).max(8)]).optional(),
  forkliftLicense: z.union([z.boolean(), forkliftValue]).optional(),
  enteredFrom: isoDate.optional(),
  enteredTo: isoDate.optional(),
  excludeUnsubscribed: z.boolean().optional().default(false),
}

export const contactShape = {
  includeContact: z.boolean().optional().default(false),
  contactCandidateIds: z.array(z.string().trim().min(1).max(128)).min(1).max(500).optional(),
}

export const scopeShape = {
  city: z.string().trim().min(1).max(80).optional(),
  domain: z.enum(DOMAIN_KEYS).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  jobIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100).optional(),
}

export type CandidateFilters = {
  city?: string
  onlyCity?: boolean | string
  onlyNew?: boolean
  status?: string | string[]
  forkliftLicense?: boolean | string
  enteredFrom?: string
  enteredTo?: string
  excludeUnsubscribed?: boolean
}

export function requestedStatuses(filters: CandidateFilters): Set<MuseCrmCandidateStatusCode> | null {
  const raw = filters.status === undefined ? [] : Array.isArray(filters.status) ? filters.status : [filters.status]
  const wanted = new Set(raw.map(value => STATUS_ALIASES[value]).filter(Boolean))
  if (filters.onlyNew) return new Set<MuseCrmCandidateStatusCode>(!wanted.size || wanted.has('new') ? ['new'] : [])
  return wanted.size ? wanted : null
}

export function onlyCityTarget(filters: CandidateFilters): string | null {
  if (typeof filters.onlyCity === 'string') return filters.onlyCity
  return filters.onlyCity ? (filters.city ?? null) : null
}

export function enteredRange(filters: CandidateFilters): { gte?: Date; lte?: Date } | null {
  const range: { gte?: Date; lte?: Date } = {}
  if (filters.enteredFrom) range.gte = new Date(filters.enteredFrom)
  if (filters.enteredTo) {
    range.lte = new Date(filters.enteredTo)
    // תאריך בלי שעה כולל את כל היום.
    if (filters.enteredTo.length === 10) range.lte.setUTCHours(23, 59, 59, 999)
  }
  return range.gte || range.lte ? range : null
}

export function matchesForkliftFilter(filter: boolean | string | undefined, status: string): boolean {
  if (filter === undefined) return true
  if (typeof filter === 'boolean') return filter ? status === 'yes' : status !== 'yes'
  return status === filter
}

export function sameCity(a: string | null | undefined, b: string): boolean {
  return Boolean(a) && normalizeLocalityComplete(a!) === normalizeLocalityComplete(b)
}

/** עוצר לרגע את הסריקה כדי ששאר בקשות ה-CRM לא ייחסמו. */
export const yieldToEventLoop = () => new Promise<void>(resolve => setImmediate(resolve))

export async function readInPages<T extends { id: string }>(
  read: (cursor: string | undefined, take: number) => Promise<T[]>,
  take = 500
): Promise<T[]> {
  const rows: T[] = []
  let cursor: string | undefined
  while (true) {
    const page = await read(cursor, take)
    if (!page?.length) break
    rows.push(...page)
    if (page.length < take) break
    cursor = page[page.length - 1].id
  }
  return rows
}

export async function readInBatches<T extends { id: string }>(
  ids: readonly string[],
  read: (batch: string[]) => Promise<T[]>,
  size = 250,
  concurrency = 3
): Promise<Map<string, T>> {
  const byId = new Map<string, T>()
  const batches: string[][] = []
  for (let i = 0; i < ids.length; i += size) batches.push(ids.slice(i, i + size))
  for (let i = 0; i < batches.length; i += concurrency) {
    const pages = await Promise.all(batches.slice(i, i + concurrency).map(read))
    for (const page of pages) for (const row of page ?? []) byId.set(row.id, row)
  }
  return byId
}

/** משרות פעילות לפי עיר/תחום/חיפוש/מזהים, באותה לוגיקה של שאר ה-bridge. */
export async function loadScopedPositions(scope: { city?: string; domain?: CrmCampaignDomainKey; search?: string; jobIds?: string[] }) {
  const crmData = await loadActiveEnrichedCrmPositions(false)
  let pool: EnrichedCrmPosition[] =
    scope.city || scope.domain || scope.search
      ? filterAndRankEnrichedPositions(crmData.positions, {
          query: scope.search,
          city: scope.city,
          domain: scope.domain,
          radiusKm: 15,
        }).map(item => item.position)
      : [...crmData.positions]
  if (scope.jobIds?.length) {
    const wanted = new Set(scope.jobIds)
    pool = pool.filter(position => wanted.has(position.id))
  }
  return { crmData, positions: pool }
}

export const candidateProfileSelect = {
  id: true, name: true, city: true, phone: true, alternatePhone: true, email: true,
  currentTitle: true, currentCompany: true, yearsOfExperience: true, skills: true,
  resume: true, aiProfile: true, notes: true, manualSummary: true, unsubscribed: true, unsubscribedAt: true,
  hiredAt: true, employmentStatus: true, inProcessPositionId: true, inProcessAt: true,
  interviewDate: true, source: true, createdAt: true, lastWhatsAppSentAt: true,
  tags: { select: { id: true, name: true, color: true } },
  applications: { select: { id: true, positionId: true, status: true, position: { select: { employerId: true } } } },
  interviews: { select: { status: true, createdAt: true, notes: true, feedback: true }, orderBy: { createdAt: 'desc' as const }, take: 10 },
  whatsAppLogs: { select: { positionId: true, sentAt: true }, orderBy: { sentAt: 'desc' as const }, take: 20 },
  communications: { select: { type: true, body: true, createdAt: true }, orderBy: { createdAt: 'desc' as const }, take: 10 },
  candidateNotes: { select: { content: true, createdAt: true }, orderBy: { createdAt: 'desc' as const }, take: 10 },
} as const

export async function readProfiles(ids: readonly string[]) {
  return readInBatches(ids, batch => prisma.candidate.findMany({ where: { id: { in: batch } }, select: candidateProfileSelect }))
}
export type ProfileRow = Awaited<ReturnType<typeof readProfiles>> extends Map<string, infer T> ? T : never

export const candidateLightSelect = {
  id: true, city: true, createdAt: true, hiredAt: true, employmentStatus: true,
  inProcessPositionId: true, inProcessAt: true, unsubscribed: true, unsubscribedAt: true,
  applications: { select: { positionId: true, status: true } },
  interviews: { select: { status: true } },
} as const

export async function readLightCandidates(where: Record<string, unknown>) {
  return readInPages((cursor, take) =>
    prisma.candidate.findMany({
      where,
      take,
      orderBy: { id: 'asc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: candidateLightSelect,
    })
  )
}

function toTime(value: unknown): number | null {
  return value instanceof Date ? value.getTime() : null
}

/** פרופיל מקצועי ופרטיות של מועמד, ללא ציוני התאמה. */
export function buildCandidateProfile(cand: ProfileRow, scrub: Scrubber, extraContactMs: readonly number[] = [], now = new Date()) {
  const apps = cand.applications ?? []
  const interviews = cand.interviews ?? []
  const waLogs = cand.whatsAppLogs ?? []
  const comms = cand.communications ?? []
  const lifecycle = resolveCandidateCrmStatusForMuse({
    hiredAt: cand.hiredAt,
    employmentStatus: cand.employmentStatus,
    inProcessPositionId: cand.inProcessPositionId,
    inProcessAt: cand.inProcessAt,
    applications: apps,
    interviews,
  })

  const internalNotes = [
    cand.notes ?? '',
    cand.manualSummary ?? '',
    ...(cand.tags ?? []).map(tag => tag.name),
    ...(cand.candidateNotes ?? []).map(note => note.content),
    ...comms.map(comm => comm.body),
    ...interviews.flatMap(iv => [iv.notes ?? '', iv.feedback ?? '']),
  ].join('\n')

  const contacts = [
    toTime(cand.lastWhatsAppSentAt),
    ...waLogs.map(log => toTime(log.sentAt)),
    ...comms.filter(comm => comm.type !== 'NOTE').map(comm => toTime(comm.createdAt)),
    ...interviews.map(iv => toTime(iv.createdAt)),
    cand.source?.toUpperCase().includes('WHATSAPP') ? toTime(cand.createdAt) : null,
    ...extraContactMs,
  ].filter((value): value is number => value !== null)

  // story v2 מאומת־ציטוטים בלבד רשאי להשפיע על הציון (±5 במנוע).
  const story = parseStoredStory(cand.aiProfile)
  const prepared = prepareMatchingCandidate({ ...cand, story: isCurrentStory(story) ? story : null })
  const { domain, domainLabelHe, detectedRolesHe } = inferCandidateDomainAndRoles(prepared)
  const rawTitle = cand.currentTitle?.trim()
  const company = cand.currentCompany?.trim()
  const lastRole = rawTitle ? scrub(company ? rawTitle.split(company).join(' ') : rawTitle) || null : null

  return {
    prepared,
    lifecycle,
    requestedUnsubscribe: Boolean(cand.unsubscribed || cand.unsubscribedAt || UNSUBSCRIBE_EVIDENCE_RE.test(internalNotes)),
    didNotAnswerPreviously: Boolean(
      interviews.some(iv => (iv.status || '').toUpperCase() === 'NO_SHOW') || NO_ANSWER_EVIDENCE_RE.test(internalNotes)
    ),
    rawPhone: cand.phone?.trim() || cand.alternatePhone?.trim() || null,
    email: realEmail(cand.email),
    fullName: (scrub.person ?? scrub)(cand.name?.trim()) || 'מועמד',
    enteredMs: toTime(cand.createdAt) ?? 0,
    profile: {
      candidateId: cand.id,
      maskedName: formatCandidatePrivacyName(cand.name, []),
      city: prepared.resolvedCity,
      domain,
      domainLabelHe,
      lastRole,
      detectedRolesHe: detectedRolesHe.slice(0, 5),
      warehouseExperienceYears: extractWarehouseExperienceYears(cand, prepared, domain, now),
      totalExperienceYears: cand.yearsOfExperience ?? null,
      forkliftLicense: extractForkliftLicenseSummary(prepared),
      drivingLicense: extractDrivingLicenseSummary(prepared),
      crmStatus: lifecycle.statusHe,
      crmStatusCode: lifecycle.statusCode,
      enteredAt: cand.createdAt instanceof Date ? cand.createdAt.toISOString() : null,
      lastContactAt: contacts.length ? new Date(Math.max(...contacts)).toISOString() : null,
    },
  }
}

export type ContactInfo = { rawPhone: string | null; email: string | null; fullName: string; requestedUnsubscribe: boolean }

/** מוסיף שם, טלפון ומייל (ממוסכים או מלאים) לפי מדיניות החשיפה. */
export function withContact<T extends { candidateId: string; maskedName: string }>(
  record: T,
  contact: ContactInfo,
  request: { includeContact?: boolean; contactCandidateIds?: readonly string[] }
) {
  const reveal = canRevealContact(request, record.candidateId, contact.requestedUnsubscribe)
  return {
    ...record,
    name: reveal ? contact.fullName : record.maskedName,
    fullName: reveal ? contact.fullName : null,
    phoneMasked: contact.rawPhone ? maskPhone(contact.rawPhone) : null,
    phone: reveal ? contact.rawPhone : null,
    whatsappPhone972: reveal && contact.rawPhone ? normalizeMobileForWhatsApp(contact.rawPhone) : null,
    emailMasked: contact.email ? maskEmailAddress(contact.email) : null,
    email: reveal ? contact.email : null,
  }
}

export function contactOf(info: { rawPhone: string | null; email: string | null; fullName: string; requestedUnsubscribe: boolean }): ContactInfo {
  return { rawPhone: info.rawPhone, email: info.email, fullName: info.fullName, requestedUnsubscribe: info.requestedUnsubscribe }
}

export type PoolRequest = CandidateFilters & {
  action: string
  candidateId?: string
  domain?: CrmCampaignDomainKey
  search?: string
  jobIds?: string[]
  radiusKm?: number
  offset?: number
  limit?: number
  sortBy?: 'score' | 'enteredAt'
  includeContact?: boolean
  contactCandidateIds?: string[]
  includeInProcess?: boolean
  includeHired?: boolean
  includeActiveOrHired?: boolean
  refresh?: boolean
}

type PoolJob = {
  id: string
  title: string
  city: string | null
  employerId: string | null
  employerName: string
  priority: number
  openings: number
  prepared: PreparedMatchingPosition
}

const POOL_CACHE_TTL_MS = 120_000
const POOL_CACHE_MAX_ENTRIES = 12
type PoolScan = Awaited<ReturnType<typeof scanPool>>
const poolCache = new Map<string, { expiresAt: number; scan: Promise<PoolScan> }>()

export function clearMusePoolCache() {
  poolCache.clear()
}

/** תוצאות סריקה נשמרות לזמן קצר, כך שעמודים נוספים מהירים והסדר נשאר זהה ביניהם. */
export async function getPoolScan(request: PoolRequest) {
  const { offset: _o, limit: _l, includeContact: _i, contactCandidateIds: _c, refresh, ...scope } = request
  const key = JSON.stringify(scope, Object.keys(scope).sort())
  const now = Date.now()
  for (const [cacheKey, entry] of poolCache) if (entry.expiresAt <= now) poolCache.delete(cacheKey)
  const cached = refresh ? undefined : poolCache.get(key)
  if (cached) return { scan: await cached.scan, fromCache: true }
  const scan = scanPool(request)
  if (poolCache.size >= POOL_CACHE_MAX_ENTRIES) poolCache.delete(poolCache.keys().next().value!)
  poolCache.set(key, { expiresAt: now + POOL_CACHE_TTL_MS, scan })
  scan.catch(() => poolCache.delete(key))
  return { scan: await scan, fromCache: false }
}

async function loadPoolJobs(request: PoolRequest) {
  const { crmData, positions } = await loadScopedPositions(request)
  const ids = positions.map(position => position.id)
  const rows = ids.length
    ? await prisma.position.findMany({
        where: { id: { in: ids }, active: true, closedAt: null },
        select: { ...matchingPositionSelect, priority: true },
      })
    : []
  const rowById = new Map(rows.map(row => [row.id, row]))
  const scrub = buildScrubber([...crmData.knownEmployerNames, ...rows.map(row => row.employer?.name)])
  const jobs: PoolJob[] = []
  const openJobs = []
  for (const enriched of positions) {
    const row = rowById.get(enriched.id)
    if (!row) continue
    const title = scrub(enriched.sanitizedTitle || row.title)
    const city = enriched.primaryCity || scrub(row.location) || null
    jobs.push({
      id: row.id, title, city,
      employerId: row.employerId ?? null,
      employerName: row.employer?.name ?? '',
      priority: row.priority ?? 0,
      openings: row.openings ?? 1,
      prepared: prepareMatchingPosition(row),
    })
    openJobs.push({
      jobId: row.id, title, city,
      shuttleCities: enriched.shuttleCities ?? [],
      openings: row.openings ?? 1,
      priority: row.priority ?? 0,
      salaryRange: row.salaryRange ? scrub(row.salaryRange) : null,
    })
  }
  return { jobs, openJobs, scrub }
}

async function loadSentHistory(jobs: readonly PoolJob[]) {
  const jobIds = jobs.map(job => job.id)
  const employerIds = [...new Set(jobs.map(job => job.employerId).filter((id): id is string => Boolean(id)))]
  const rows = await Promise.resolve()
    .then(() =>
      prisma.employerEmailHistory?.findMany({
        where: {
          candidateId: { not: null },
          OR: [{ positionId: { in: jobIds } }, ...(employerIds.length ? [{ employerId: { in: employerIds } }] : [])],
        },
        select: { candidateId: true, positionId: true, employerId: true, sentAt: true },
      })
    )
    .catch(() => [])
  const byCandidate = new Map<string, { positions: Set<string>; employers: Set<string>; latestMs: number | null }>()
  for (const row of rows ?? []) {
    if (!row.candidateId) continue
    const entry = byCandidate.get(row.candidateId) ?? { positions: new Set(), employers: new Set(), latestMs: null }
    if (row.positionId) entry.positions.add(row.positionId)
    if (row.employerId) entry.employers.add(row.employerId)
    const sentMs = toTime(row.sentAt)
    if (sentMs !== null) entry.latestMs = Math.max(entry.latestMs ?? 0, sentMs)
    byCandidate.set(row.candidateId, entry)
  }
  return byCandidate
}

async function scanPool(request: PoolRequest) {
  const startedAt = Date.now()
  const now = new Date()
  const radiusKm = request.radiusKm ?? 20
  const wantedStatuses = requestedStatuses(request)
  const allowPlaced = wantedStatuses ? wantedStatuses.has('placed') : Boolean(request.includeHired || request.includeActiveOrHired)
  const allowInProcess = wantedStatuses ? wantedStatuses.has('in_process') : Boolean(request.includeInProcess || request.includeActiveOrHired)
  const cityOnly = onlyCityTarget(request)

  const { jobs, openJobs, scrub } = await loadPoolJobs(request)
  const excluded = { placed: 0, inActiveProcess: 0, unsubscribed: 0 }
  const targetCity = request.city?.trim() || openJobs[0]?.city || null
  const empty = { jobs, openJobs, excluded, totalScanned: 0, records: [] as PoolRecord[], allowPlaced, allowInProcess, radiusKm, targetCity, generatedAt: now.toISOString(), tookMs: 0 }
  if (!jobs.length) return empty

  const sent = await loadSentHistory(jobs)
  const range = enteredRange(request)
  const where = {
    ...(range ? { createdAt: range } : {}),
    ...(request.candidateId ? { id: request.candidateId } : {}),
  }
  const light = await readLightCandidates(where)

  // שלב 1: סינון לפי נתונים קלים בלבד, לפני טעינת קורות חיים.
  const farCities = new Map<string, boolean>()
  const isFarFromAllJobs = (city: string) => {
    let far = farCities.get(city)
    if (far === undefined) {
      far = jobs.every(job => evaluatePreparedLocation(city, job.prepared, radiusKm).eligible === false)
      farCities.set(city, far)
    }
    return far
  }
  const survivors: string[] = []
  for (const row of light) {
    if (request.candidateId && row.id !== request.candidateId) continue
    const createdMs = toTime(row.createdAt)
    if (range && createdMs !== null) {
      if (range.gte && createdMs < range.gte.getTime()) continue
      if (range.lte && createdMs > range.lte.getTime()) continue
    }
    const lifecycle = resolveCandidateCrmStatusForMuse({ ...row, applications: row.applications ?? [], interviews: row.interviews ?? [] })
    if (wantedStatuses && !wantedStatuses.has(lifecycle.statusCode)) continue
    if (lifecycle.statusCode === 'placed' && !allowPlaced) { excluded.placed += 1; continue }
    if (lifecycle.statusCode === 'in_process' && !allowInProcess) { excluded.inActiveProcess += 1; continue }
    if (request.excludeUnsubscribed && (row.unsubscribed || row.unsubscribedAt)) { excluded.unsubscribed += 1; continue }
    // עיר מגורים חד-משמעית בכרטיס היא בדיוק מה שהמנוע ישתמש בו.
    const cardCity = row.city ? evaluateMatchingLocation({ candidateCity: row.city }).candidateCity : null
    if (cardCity) {
      if (cityOnly && !sameCity(cardCity, cityOnly)) continue
      if (isFarFromAllJobs(cardCity)) continue
    }
    survivors.push(row.id)
  }

  // שלב 2: טעינת קורות חיים רק למי שנותר, והרצת מנוע ההתאמה המשותף.
  const profiles = await readProfiles(survivors)
  const records: PoolRecord[] = []
  let processed = 0
  for (const id of survivors) {
    const cand = profiles.get(id)
    if (!cand) continue
    if (++processed % 25 === 0) await yieldToEventLoop()
    const record = evaluateCandidate(cand, jobs, sent.get(id), scrub, { radiusKm, targetCity, cityOnly, forklift: request.forkliftLicense, excludeUnsubscribed: request.excludeUnsubscribed, excluded, now })
    if (record) records.push(record)
  }

  const byDate = request.sortBy === 'enteredAt'
  records.sort((a, b) => {
    if (byDate) return b.enteredMs - a.enteredMs || a.candidateId.localeCompare(b.candidateId)
    // מי שביקש הסרה תמיד בסוף; אחר כך ציון ואז מזהה (סדר יציב בין עמודים).
    return (
      Number(a.requestedUnsubscribe) - Number(b.requestedUnsubscribe) ||
      b.data.matchScore - a.data.matchScore ||
      a.candidateId.localeCompare(b.candidateId)
    )
  })

  return { ...empty, totalScanned: light.length, records, tookMs: Date.now() - startedAt }
}

type PoolRecord = NonNullable<ReturnType<typeof evaluateCandidate>>

function evaluateCandidate(
  cand: ProfileRow,
  jobs: readonly PoolJob[],
  sent: { positions: Set<string>; employers: Set<string>; latestMs: number | null } | undefined,
  scrub: Scrubber,
  options: {
    radiusKm: number
    targetCity: string | null
    cityOnly: string | null
    forklift?: boolean | string
    excludeUnsubscribed?: boolean
    excluded: { unsubscribed: number }
    now: Date
  }
) {
  const info = buildCandidateProfile(cand, scrub, sent?.latestMs ? [sent.latestMs] : [], options.now)
  const { profile, prepared, lifecycle } = info
  if (options.excludeUnsubscribed && info.requestedUnsubscribe) {
    options.excluded.unsubscribed += 1
    return null
  }
  if (options.cityOnly && !sameCity(profile.city, options.cityOnly)) return null
  if (!matchesForkliftFilter(options.forklift, profile.forkliftLicense.status)) return null

  const apps = cand.applications ?? []
  const waLogs = cand.whatsAppLogs ?? []
  const company = normalizeMatchingText(cand.currentCompany ?? '')
  const evaluated: Array<{ job: PoolJob; match: EvidenceMatch; alreadySentToJob: boolean; sameEmployerHistory: boolean }> = []
  for (const job of jobs) {
    const match = evaluatePreparedMatch(prepared, job.prepared, { maxDistanceKm: options.radiusKm, asOf: options.now })
    if (!isSuggestedMatch(match)) continue
    const alreadySentToJob = Boolean(
      cand.inProcessPositionId === job.id ||
        sent?.positions.has(job.id) ||
        apps.some(a => a.positionId === job.id) ||
        waLogs.some(w => w.positionId === job.id)
    )
    const sameEmployerHistory = Boolean(
      (job.employerId && (sent?.employers.has(job.employerId) || apps.some(a => a.position?.employerId === job.employerId))) ||
        (company && normalizeMatchingText(job.employerName) === company)
    )
    evaluated.push({ job, match, alreadySentToJob, sameEmployerHistory })
  }
  if (!evaluated.length) return null

  evaluated.sort((a, b) => {
    const blocked = Number(a.alreadySentToJob || a.sameEmployerHistory) - Number(b.alreadySentToJob || b.sameEmployerHistory)
    return blocked || compareEvidenceMatches(a.match, b.match) || b.job.priority - a.job.priority || b.job.openings - a.job.openings
  })

  const jobIdSet = new Set(jobs.map(job => job.id))
  const sentJobIds = [
    ...new Set(
      [
        ...evaluated.filter(item => item.alreadySentToJob).map(item => item.job.id),
        ...(sent ? [...sent.positions] : []),
        ...apps.map(a => a.positionId),
        ...waLogs.map(w => w.positionId),
      ].filter((id): id is string => Boolean(id && jobIdSet.has(id)))
    ),
  ]

  let distanceKm: number | null = null
  if (profile.city && options.targetCity) {
    distanceKm = sameCity(profile.city, options.targetCity) ? 0 : getDistanceKm(profile.city, options.targetCity)
  }
  const primary = evaluated[0]

  return {
    candidateId: cand.id,
    enteredMs: info.enteredMs,
    requestedUnsubscribe: info.requestedUnsubscribe,
    contact: contactOf(info),
    data: {
      ...profile,
      distanceToTargetCityKm: distanceKm,
      estimatedTravelMinutes: null,
      distanceSummaryHe:
        distanceKm === 0 ? `אותה עיר (${options.targetCity})` : distanceKm !== null ? `~${distanceKm} ק"מ אווירי מ${options.targetCity}` : null,
      inPriorityBelt: isCityInTargetPriorityBelt(profile.city, options.targetCity, distanceKm),
      matchScore: primary.match.score,
      bestMatchStatus: primary.match.status === 'matched' ? ('matched' as const) : ('review' as const),
      matchingJobs: evaluated.slice(0, 6).map(item => ({
        jobId: item.job.id,
        title: item.job.title,
        city: item.job.city,
        score: item.match.score,
        matchStatus: item.match.status === 'matched' ? ('matched' as const) : ('review' as const),
        reasons: buildShortMuseMatchReasons(item.match, []).map(reason => scrub(reason)),
        storyAdjustment: item.match.storyAdjustment,
        alreadySentToJob: item.alreadySentToJob,
        sameEmployerHistory: item.sameEmployerHistory,
      })),
      flags: {
        alreadySentToJob: sentJobIds.length > 0,
        sentJobIds,
        alreadyInProcessWithEmployer: lifecycle.statusCode === 'in_process' || evaluated.some(item => item.sameEmployerHistory),
        didNotAnswerPreviously: info.didNotAnswerPreviously,
        requestedUnsubscribe: info.requestedUnsubscribe,
      },
    },
  }
}

export async function evaluateMuseCandidatePoolMatches(request: PoolRequest) {
  const requestStartedAt = Date.now()
  const { scan, fromCache } = await getPoolScan(request)
  const offset = request.offset ?? 0
  const limit = request.limit ?? MUSE_PAGE_LIMITS.defaultLimit
  const candidates = scan.records.slice(offset, offset + limit).map(record => withContact(record.data, record.contact, request))
  const total = scan.records.length
  const hasMore = offset + candidates.length < total

  if (request.includeContact) {
    await auditContactReveal(request.action, candidates.filter(c => c.fullName).map(c => c.candidateId))
  }

  return {
    ok: true,
    httpStatus: 200,
    action: request.action,
    mode: 'pool' as const,
    filters: {
      city: request.city ?? null,
      domain: request.domain ?? null,
      search: request.search ?? null,
      jobIds: request.jobIds ?? null,
      radiusKm: scan.radiusKm,
      onlyCity: onlyCityTarget(request),
      onlyNew: Boolean(request.onlyNew),
      status: request.status ?? null,
      forkliftLicense: request.forkliftLicense ?? null,
      enteredFrom: request.enteredFrom ?? null,
      enteredTo: request.enteredTo ?? null,
      includeContact: Boolean(request.includeContact),
      includeInProcess: scan.allowInProcess,
      includeHired: scan.allowPlaced,
    },
    sortBy: request.sortBy ?? 'score',
    offset,
    limit,
    returnedCandidates: candidates.length,
    totalMatchedCandidates: total,
    hasMore,
    nextOffset: hasMore ? offset + candidates.length : null,
    snapshotGeneratedAt: scan.generatedAt,
    fromCache,
    tookMs: Date.now() - requestStartedAt,
    privacyNoticeHe: contactNoticeHe(request),
    openJobsCount: scan.openJobs.length,
    totalOpenings: scan.openJobs.reduce((sum, job) => sum + job.openings, 0),
    openJobs: scan.openJobs,
    totalScannedCandidates: scan.totalScanned,
    excludedCounts: scan.excluded,
    candidates,
  }
}
