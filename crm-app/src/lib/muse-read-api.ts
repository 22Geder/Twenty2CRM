// פעולות קריאה בלבד עבור Muse: מועמדים, משרות, היסטוריית תהליכים ותהליכים פעילים לפי משרה.
import { z } from 'zod'
import { prisma } from './prisma'
import { getDistanceKm } from './israel-distance'
import { evaluateMatchingLocation } from './matching-location'
import { resolveCandidateCrmStatusForMuse, formatCandidatePrivacyName, UNSUBSCRIBE_EVIDENCE_RE } from './muse-candidate-profile'
import {
  DOMAIN_KEYS,
  buildCandidateProfile,
  candidateFilterShape,
  contactOf,
  contactShape,
  enteredRange,
  evaluateMuseCandidatePoolMatches,
  getPoolScan,
  loadScopedPositions,
  matchesForkliftFilter,
  onlyCityTarget,
  pageShape,
  readInBatches,
  readLightCandidates,
  readProfiles,
  requestedStatuses,
  sameCity,
  scopeShape,
  withContact,
  yieldToEventLoop,
} from './muse-candidate-pool'
import { auditContactReveal, buildScrubber, contactNoticeHe, employerRef, realEmail, type Scrubber } from './muse-privacy'
import { loadCandidateStories } from './candidate-story'

const LIST_DEFAULT_LIMIT = 100

const contactColumns = {
  name: true, phone: true, alternatePhone: true, email: true, unsubscribed: true, unsubscribedAt: true,
  notes: true, manualSummary: true, candidateNotes: { select: { content: true } },
} as const

type ContactRow = {
  name: string | null; phone?: string | null; alternatePhone?: string | null; email?: string | null
  unsubscribed?: boolean | null; unsubscribedAt?: Date | null; notes?: string | null; manualSummary?: string | null
  candidateNotes?: Array<{ content: string }>
}

function contactFromRow(row: ContactRow, scrub: Scrubber) {
  const notes = [row.notes, row.manualSummary, ...(row.candidateNotes ?? []).map(note => note.content)].join('\n')
  return {
    rawPhone: row.phone?.trim() || row.alternatePhone?.trim() || null,
    email: realEmail(row.email),
    fullName: (scrub.person ?? scrub)(row.name?.trim()) || 'מועמד',
    requestedUnsubscribe: Boolean(row.unsubscribed || row.unsubscribedAt || UNSUBSCRIBE_EVIDENCE_RE.test(notes)),
  }
}

export const listCandidatesSchema = z.object({
  action: z.literal('list_candidates'),
  candidateIds: z.array(z.string().trim().min(1).max(128)).min(1).max(500).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  radiusKm: z.number().int().min(1).max(100).optional(),
  domain: z.enum(DOMAIN_KEYS).optional(),
  ...pageShape,
  sortBy: z.enum(['enteredAt', 'candidateId']).optional().default('enteredAt'),
  ...candidateFilterShape,
  ...contactShape,
  refresh: z.boolean().optional(),
})

export const listJobsSchema = z.object({
  action: z.literal('list_jobs'),
  ...scopeShape,
  ...pageShape,
})

export const candidateHistorySchema = z.object({
  action: z.literal('candidate_history'),
  candidateIds: z.array(z.string().trim().min(1).max(128)).min(1).max(200),
  ...contactShape,
})

export const jobPipelineSchema = z.object({
  action: z.literal('job_pipeline'),
  ...scopeShape,
  ...pageShape,
  ...contactShape,
})

function page<T>(items: readonly T[], offset = 0, limit = LIST_DEFAULT_LIMIT) {
  const slice = items.slice(offset, offset + limit)
  const hasMore = offset + slice.length < items.length
  return { slice, meta: { offset, limit, returned: slice.length, total: items.length, hasMore, nextOffset: hasMore ? offset + slice.length : null } }
}

const ok = <T extends object>(action: string, body: T) => ({ ok: true, httpStatus: 200, action, ...body })

// ───── list_candidates ─────

type ListRequest = z.infer<typeof listCandidatesSchema>

const LIST_CACHE_TTL_MS = 120_000
const listCache = new Map<string, { expiresAt: number; ids: string[] }>()

export function clearMuseReadCache() {
  listCache.clear()
}

async function findCandidateIds(request: ListRequest): Promise<string[]> {
  const wanted = requestedStatuses(request)
  const range = enteredRange(request)
  const cityOnly = onlyCityTarget(request) ?? (request.radiusKm ? null : request.city ?? null)
  const center = request.radiusKm ? request.city ?? null : null
  const rows = await readLightCandidates({
    ...(range ? { createdAt: range } : {}),
    ...(request.candidateIds ? { id: { in: request.candidateIds } } : {}),
  })
  const idSet = request.candidateIds ? new Set(request.candidateIds) : null

  const inArea = (city: string | null) => {
    if (cityOnly) return sameCity(city, cityOnly)
    if (!center) return true
    if (!city) return false
    if (sameCity(city, center)) return true
    const km = getDistanceKm(city, center)
    return km !== null && km <= request.radiusKm!
  }

  const light: Array<{ id: string; enteredMs: number; cityKnown: boolean }> = []
  for (const row of rows) {
    if (idSet && !idSet.has(row.id)) continue
    const enteredMs = row.createdAt instanceof Date ? row.createdAt.getTime() : 0
    if (range && ((range.gte && enteredMs < range.gte.getTime()) || (range.lte && enteredMs > range.lte.getTime()))) continue
    if (request.excludeUnsubscribed && (row.unsubscribed || row.unsubscribedAt)) continue
    if (wanted) {
      const status = resolveCandidateCrmStatusForMuse({ ...row, applications: row.applications ?? [], interviews: row.interviews ?? [] })
      if (!wanted.has(status.statusCode)) continue
    }
    let cityKnown = true
    if (cityOnly || center) {
      const cardCity = row.city ? evaluateMatchingLocation({ candidateCity: row.city }).candidateCity : null
      if (cardCity && !inArea(cardCity)) continue
      cityKnown = Boolean(cardCity)
    }
    light.push({ id: row.id, enteredMs, cityKnown })
  }
  light.sort(
    request.sortBy === 'candidateId'
      ? (a, b) => a.id.localeCompare(b.id)
      : (a, b) => b.enteredMs - a.enteredMs || a.id.localeCompare(b.id)
  )

  const needsText = Boolean(request.domain || request.forkliftLicense !== undefined)
  const toRead = light.filter(row => needsText || !row.cityKnown).map(row => row.id)
  if (!toRead.length) return light.map(row => row.id)

  // רק סינונים שתלויים בטקסט קורות החיים דורשים קריאה שלו.
  const profiles = await readProfiles(toRead)
  const keep = new Set<string>()
  const scrub: Scrubber = text => text ?? ''
  const forkliftTextOnly = request.forkliftLicense === true || request.forkliftLicense === 'yes' || request.forkliftLicense === 'operator_unverified'
  let processed = 0
  for (const id of toRead) {
    const cand = profiles.get(id)
    if (!cand) continue
    if (forkliftTextOnly) {
      const text = [cand.resume, cand.skills, cand.currentTitle, ...(cand.tags ?? []).map(tag => tag.name)].join(' ')
      if (!/מלגז|היגש|צריח|חבק|forklift|reach[ -]truck/i.test(text)) continue
    }
    if (++processed % 25 === 0) await yieldToEventLoop()
    const { profile } = buildCandidateProfile(cand, scrub)
    if ((cityOnly || center) && !inArea(profile.city)) continue
    if (request.domain && profile.domain !== request.domain) continue
    if (!matchesForkliftFilter(request.forkliftLicense, profile.forkliftLicense.status)) continue
    keep.add(id)
  }
  const readSet = new Set(toRead)
  return light.filter(row => !readSet.has(row.id) || keep.has(row.id)).map(row => row.id)
}

async function cachedCandidateIds(request: ListRequest) {
  const { offset: _o, limit: _l, includeContact: _i, contactCandidateIds: _c, refresh, ...scope } = request
  const key = JSON.stringify(scope, Object.keys(scope).sort())
  const now = Date.now()
  for (const [cacheKey, entry] of listCache) if (entry.expiresAt <= now) listCache.delete(cacheKey)
  const cached = refresh ? undefined : listCache.get(key)
  if (cached) return cached.ids
  const ids = await findCandidateIds(request)
  if (listCache.size >= 20) listCache.delete(listCache.keys().next().value!)
  listCache.set(key, { expiresAt: now + LIST_CACHE_TTL_MS, ids })
  return ids
}

async function employerScrubber(): Promise<Scrubber> {
  const { crmData } = await loadScopedPositions({})
  return buildScrubber(crmData.knownEmployerNames)
}

export async function listCandidates(request: ListRequest) {
  const startedAt = Date.now()
  const [ids, scrub] = await Promise.all([cachedCandidateIds(request), employerScrubber()])
  const { slice, meta } = page(ids, request.offset, request.limit)
  const profiles = await readProfiles(slice)
  const candidates = []
  for (const id of slice) {
    const cand = profiles.get(id)
    if (!cand) continue
    const info = buildCandidateProfile(cand, scrub)
    const record = {
      ...info.profile,
      flags: { requestedUnsubscribe: info.requestedUnsubscribe, didNotAnswerPreviously: info.didNotAnswerPreviously },
    }
    candidates.push(withContact(record, contactOf(info), request))
  }
  if (request.includeContact) {
    await auditContactReveal(request.action, candidates.filter(c => c.fullName).map(c => c.candidateId))
  }
  return ok(request.action, { ...meta, tookMs: Date.now() - startedAt, privacyNoticeHe: contactNoticeHe(request), candidates })
}

// ───── list_jobs ─────

export async function listJobs(request: z.infer<typeof listJobsSchema>) {
  const startedAt = Date.now()
  const { crmData, positions } = await loadScopedPositions(request)
  const sorted = [...positions].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
  const { slice, meta } = page(sorted, request.offset, request.limit)
  const rows = slice.length
    ? await prisma.position.findMany({
        where: { id: { in: slice.map(position => position.id) } },
        select: { id: true, employerId: true, createdAt: true, employer: { select: { name: true } }, tags: { select: { name: true } } },
      })
    : []
  const rowById = new Map((rows ?? []).map(row => [row.id, row]))
  const scrub = buildScrubber([...crmData.knownEmployerNames, ...(rows ?? []).map(row => row.employer?.name)])
  const clean = (text: string | null | undefined) => scrub(text) || null

  return ok(request.action, {
    ...meta,
    tookMs: Date.now() - startedAt,
    totalOpenings: positions.reduce((sum, position) => sum + position.openings, 0),
    jobs: slice.map(position => ({
      jobId: position.id,
      title: scrub(position.sanitizedTitle || position.title),
      city: position.primaryCity || clean(position.rawLocation),
      siteCities: position.siteCities,
      shuttleCities: position.shuttleCities,
      nationwide: position.nationwide,
      remote: position.remote,
      domain: position.primaryDomain,
      domainLabelHe: position.primaryDomainLabelHe,
      openings: position.openings,
      priority: position.priority,
      salaryRange: clean(position.salaryRange),
      hourlyMinIls: position.hourlyMinIls,
      hourlyMaxIls: position.hourlyMaxIls,
      monthlyMinIls: position.monthlyMinIls,
      monthlyMaxIls: position.monthlyMaxIls,
      workHours: clean(position.workHours),
      employmentType: clean(position.employmentType),
      description: clean(position.description),
      requirements: clean(position.requirements),
      benefits: clean(position.benefits),
      transportation: clean(position.transportation),
      applicationsCount: position.applicationsCount,
      tags: (rowById.get(position.id)?.tags ?? []).map(tag => tag.name).sort((a, b) => a.localeCompare(b, 'he')),
      employerRef: employerRef(rowById.get(position.id)?.employerId),
      // פנימי ל-Muse בלבד (bridge מאומת), אסור לפרסום חיצוני
      employerId: rowById.get(position.id)?.employerId ?? null,
      employerName: rowById.get(position.id)?.employer?.name ?? null,
      createdAt: rowById.get(position.id)?.createdAt?.toISOString() ?? null,
    })),
  })
}

// ───── candidate_history ─────

export type ProcessEvent = {
  type: 'in_process' | 'application' | 'interview' | 'sent_to_employer' | 'whatsapp_sent' | 'placed' | 'dropped'
  date: string | null
  jobId: string | null
  jobTitle: string | null
  city: string | null
  employerRef: string | null
  status: string | null
  note: string | null
}

const DROPPED_LOG_TYPES = ['CANDIDATE_DROPPED_FROM_IN_PROCESS', 'CANDIDATE_REJECTED', 'CANDIDATE_DROPPED_FROM_HIRED']
const iso = (date: Date | null | undefined) => (date instanceof Date ? date.toISOString() : null)

/** אירועי תהליך לכל מועמד; מעסיקים מוחלפים במזהה אנונימי. */
export async function loadCandidateHistories(ids: readonly string[]) {
  const idSet = new Set(ids)
  const [candidates, emails, logs, scrubBase] = await Promise.all([
    readInBatches(ids, batch =>
      prisma.candidate.findMany({
        where: { id: { in: batch } },
        select: {
          id: true, ...contactColumns, inProcessPositionId: true, inProcessAt: true, hiredAt: true, hiredToEmployerId: true,
          employmentStatus: true, employmentEndAt: true,
          applications: { select: { positionId: true, status: true, appliedAt: true, updatedAt: true, rejectionReason: true } },
          interviews: { select: { positionId: true, type: true, status: true, scheduledAt: true } },
          whatsAppLogs: { select: { positionId: true, positionTitle: true, sentAt: true }, orderBy: { sentAt: 'desc' }, take: 30 },
        },
      })
    ),
    Promise.resolve()
      .then(() =>
        prisma.employerEmailHistory?.findMany({
          where: { candidateId: { in: [...ids] } },
          select: { candidateId: true, positionId: true, positionTitle: true, employerId: true, sentAt: true },
        })
      )
      .catch(() => []),
    Promise.resolve()
      .then(() =>
        prisma.activityLog?.findMany({
          where: { type: { in: DROPPED_LOG_TYPES } },
          select: { type: true, metadata: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 3000,
        })
      )
      .catch(() => []),
    loadScopedPositions({}),
  ])

  const dropped = new Map<string, Array<{ date: Date; type: string; positionId: string | null; positionTitle: string | null }>>()
  for (const log of logs ?? []) {
    try {
      const meta = JSON.parse(log.metadata || '{}') as Record<string, unknown>
      const candidateId = String(meta.candidateId || '')
      if (!idSet.has(candidateId)) continue
      const list = dropped.get(candidateId) ?? []
      list.push({
        date: log.createdAt,
        type: log.type,
        positionId: typeof meta.positionId === 'string' ? meta.positionId : null,
        positionTitle: typeof meta.positionTitle === 'string' ? meta.positionTitle : null,
      })
      dropped.set(candidateId, list)
    } catch {
      // מטא-דאטה פגום אינו מפיל את ההיסטוריה
    }
  }

  const positionIds = new Set<string>()
  for (const cand of candidates.values()) {
    if (cand.inProcessPositionId) positionIds.add(cand.inProcessPositionId)
    for (const item of [...(cand.applications ?? []), ...(cand.interviews ?? []), ...(cand.whatsAppLogs ?? [])]) {
      if (item.positionId) positionIds.add(item.positionId)
    }
  }
  for (const row of emails ?? []) positionIds.add(row.positionId)
  for (const list of dropped.values()) for (const item of list) if (item.positionId) positionIds.add(item.positionId)

  const positions = await readInBatches([...positionIds], batch =>
    prisma.position.findMany({
      where: { id: { in: batch } },
      select: { id: true, title: true, location: true, employerId: true, employer: { select: { name: true } } },
    })
  )
  const scrub = buildScrubber([...scrubBase.crmData.knownEmployerNames, ...[...positions.values()].map(p => p.employer?.name)])

  const histories = new Map<string, ProcessEvent[]>()
  for (const id of ids) {
    const cand = candidates.get(id)
    if (!cand) continue
    const events: ProcessEvent[] = []
    const add = (
      type: ProcessEvent['type'],
      date: Date | null | undefined,
      positionId: string | null | undefined,
      extra: { title?: string | null; employerId?: string | null; status?: string | null; note?: string | null } = {}
    ) => {
      const position = positionId ? positions.get(positionId) : undefined
      events.push({
        type,
        date: iso(date),
        jobId: positionId ?? null,
        jobTitle: scrub(position?.title ?? extra.title) || null,
        city: scrub(position?.location) || null,
        employerRef: employerRef(extra.employerId ?? position?.employerId),
        status: extra.status ?? null,
        note: scrub(extra.note) || null,
      })
    }
    if (cand.inProcessPositionId) add('in_process', cand.inProcessAt, cand.inProcessPositionId)
    for (const app of cand.applications ?? []) {
      add('application', app.updatedAt ?? app.appliedAt, app.positionId, { status: app.status, note: app.rejectionReason })
    }
    for (const iv of cand.interviews ?? []) add('interview', iv.scheduledAt, iv.positionId, { status: iv.status })
    for (const row of emails ?? []) {
      if (row.candidateId !== id) continue
      add('sent_to_employer', row.sentAt, row.positionId, { title: row.positionTitle, employerId: row.employerId })
    }
    for (const log of cand.whatsAppLogs ?? []) {
      if (log.positionId) add('whatsapp_sent', log.sentAt, log.positionId, { title: log.positionTitle })
    }
    if (cand.hiredAt || cand.employmentStatus === 'EMPLOYED') {
      add('placed', cand.hiredAt, cand.inProcessPositionId, { employerId: cand.hiredToEmployerId, status: cand.employmentStatus })
    }
    for (const item of dropped.get(id) ?? []) add('dropped', item.date, item.positionId, { title: item.positionTitle, status: item.type })
    events.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    histories.set(id, events)
  }
  return { histories, candidates, scrub }
}

export async function candidateHistory(request: z.infer<typeof candidateHistorySchema>) {
  const startedAt = Date.now()
  const ids = [...new Set(request.candidateIds)]
  const { histories, candidates, scrub } = await loadCandidateHistories(ids)
  const people = ids
    .filter(id => candidates.has(id))
    .map(id => {
      const row = candidates.get(id)!
      const record = { candidateId: id, maskedName: formatCandidatePrivacyName(row.name), events: histories.get(id) ?? [] }
      return withContact(record, contactFromRow(row, scrub), request)
    })
  if (request.includeContact) {
    await auditContactReveal(request.action, people.filter(c => c.fullName).map(c => c.candidateId))
  }
  return ok(request.action, {
    tookMs: Date.now() - startedAt,
    privacyNoticeHe: contactNoticeHe(request),
    notFoundCandidateIds: ids.filter(id => !candidates.has(id)),
    candidates: people,
  })
}

// ───── job_pipeline ─────

export type PipelineStage = 'placed' | 'interview' | 'in_process' | 'sent_to_employer' | 'rejected' | 'contacted'
export const ACTIVE_STAGES: readonly PipelineStage[] = ['interview', 'in_process', 'sent_to_employer']

/** לכל משרה: מי כבר בתהליך, מי נשלח למעסיק ומי נדחה או הושם. */
export async function loadJobPipelines(
  jobIds: readonly string[],
  scrub: Scrubber,
  contactRequest: { includeContact?: boolean; contactCandidateIds?: readonly string[] } = {}
) {
  const toEntry = (
    record: { candidateId: string; maskedName: string; city: string | null; stage: PipelineStage; since: string | null },
    row: ContactRow
  ) => withContact(record, contactFromRow(row, scrub), contactRequest)
  const pipelines = new Map<string, Array<ReturnType<typeof toEntry>>>(jobIds.map(id => [id, []]))
  if (!jobIds.length) return pipelines
  const ids = [...jobIds]
  const [emails, waLogs] = await Promise.all([
    Promise.resolve()
      .then(() => prisma.employerEmailHistory?.findMany({ where: { positionId: { in: ids }, candidateId: { not: null } }, select: { candidateId: true, positionId: true, sentAt: true } }))
      .catch(() => []),
    Promise.resolve()
      .then(() => prisma.whatsAppLog?.findMany({ where: { positionId: { in: ids } }, select: { candidateId: true, positionId: true, sentAt: true } }))
      .catch(() => []),
  ])
  const contactedIds = [...new Set([...(emails ?? []).map(e => e.candidateId), ...(waLogs ?? []).map(w => w.candidateId)].filter((id): id is string => Boolean(id)))]
  const candidates = await prisma.candidate.findMany({
    where: {
      OR: [
        { inProcessPositionId: { in: ids } },
        { applications: { some: { positionId: { in: ids } } } },
        { interviews: { some: { positionId: { in: ids } } } },
        ...(contactedIds.length ? [{ id: { in: contactedIds } }] : []),
      ],
    },
    select: {
      id: true, ...contactColumns, city: true, inProcessPositionId: true, inProcessAt: true, hiredAt: true, employmentStatus: true,
      applications: { where: { positionId: { in: ids } }, select: { positionId: true, status: true, updatedAt: true } },
      interviews: { where: { positionId: { in: ids } }, select: { positionId: true, status: true, scheduledAt: true } },
    },
  })

  for (const cand of candidates ?? []) {
    for (const jobId of ids) {
      const app = (cand.applications ?? []).find(a => a.positionId === jobId)
      const interview = (cand.interviews ?? []).find(i => i.positionId === jobId)
      const current = cand.inProcessPositionId === jobId
      const email = (emails ?? []).find(e => e.candidateId === cand.id && e.positionId === jobId)
      const wa = (waLogs ?? []).find(w => w.candidateId === cand.id && w.positionId === jobId)
      const appStatus = (app?.status || '').toUpperCase()
      const rejected = ['REJECTED', 'WITHDRAWN'].includes(appStatus) || (current && cand.employmentStatus === 'REJECTED')
      let stage: PipelineStage
      let since: Date | null | undefined
      if (['HIRED', 'ACCEPTED'].includes(appStatus) || (current && (cand.hiredAt || cand.employmentStatus === 'EMPLOYED'))) {
        stage = 'placed'; since = cand.hiredAt ?? app?.updatedAt
      } else if (rejected) {
        stage = 'rejected'; since = app?.updatedAt
      } else if ((interview?.status || '').toUpperCase() === 'SCHEDULED') {
        stage = 'interview'; since = interview!.scheduledAt
      } else if (current || app) {
        stage = 'in_process'; since = current ? cand.inProcessAt : app?.updatedAt
      } else if (email) {
        stage = 'sent_to_employer'; since = email.sentAt
      } else if (wa || interview) {
        stage = 'contacted'; since = wa?.sentAt ?? interview?.scheduledAt
      } else continue
      pipelines.get(jobId)!.push(toEntry({
        candidateId: cand.id,
        maskedName: formatCandidatePrivacyName(cand.name),
        city: scrub(cand.city) || null,
        stage,
        since: iso(since),
      }, cand))
    }
  }
  for (const list of pipelines.values()) list.sort((a, b) => (b.since ?? '').localeCompare(a.since ?? '') || a.candidateId.localeCompare(b.candidateId))
  return pipelines
}

export function summarizePipeline(entries: ReadonlyArray<{ stage: PipelineStage }>) {
  return {
    active: entries.filter(e => ACTIVE_STAGES.includes(e.stage)).length,
    placed: entries.filter(e => e.stage === 'placed').length,
    rejected: entries.filter(e => e.stage === 'rejected').length,
    contacted: entries.filter(e => e.stage === 'contacted').length,
  }
}

export async function jobPipeline(request: z.infer<typeof jobPipelineSchema>) {
  const startedAt = Date.now()
  const { crmData, positions } = await loadScopedPositions(request)
  const sorted = [...positions].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
  const { slice, meta } = page(sorted, request.offset, request.limit)
  const scrub = buildScrubber(crmData.knownEmployerNames)
  const pipelines = await loadJobPipelines(slice.map(position => position.id), scrub, request)
  if (request.includeContact) {
    const revealed = [...pipelines.values()].flat().filter(c => c.fullName).map(c => c.candidateId)
    await auditContactReveal(request.action, [...new Set(revealed)])
  }
  return ok(request.action, {
    ...meta,
    privacyNoticeHe: contactNoticeHe(request),
    tookMs: Date.now() - startedAt,
    jobs: slice.map(position => {
      const entries = pipelines.get(position.id) ?? []
      return {
        jobId: position.id,
        title: scrub(position.sanitizedTitle || position.title),
        city: position.primaryCity || scrub(position.rawLocation) || null,
        openings: position.openings,
        counts: summarizePipeline(entries),
        candidates: entries,
      }
    }),
  })
}

// ───── recruiter_report_data ─────

export const recruiterReportSchema = z.object({
  action: z.literal('recruiter_report_data'),
  ...scopeShape,
  radiusKm: z.number().int().min(1).max(50).optional().default(20),
  ...pageShape,
  sortBy: z.enum(['score', 'enteredAt']).optional().default('score'),
  ...candidateFilterShape,
  ...contactShape,
  includeHired: z.boolean().optional().default(false),
  refresh: z.boolean().optional(),
})

/** חבילת נתונים מוכנה לדוח/אקסל: משרות, מי פנוי, מי בתהליך ולאן, ומשרות מומלצות לכל מועמד. */
export async function recruiterReportData(request: z.infer<typeof recruiterReportSchema>) {
  const startedAt = Date.now()
  const poolRequest = { ...request, includeInProcess: true, limit: request.limit ?? LIST_DEFAULT_LIMIT }
  const pool = await evaluateMuseCandidatePoolMatches(poolRequest)
  const { scan } = await getPoolScan({ ...poolRequest, refresh: false })

  const availabilityOf = (status: string, unsubscribed: boolean) =>
    unsubscribed ? 'do_not_contact' : status === 'placed' ? 'placed' : status === 'in_process' ? 'in_process' : 'available'
  const summary = { total: scan.records.length, available: 0, in_process: 0, placed: 0, do_not_contact: 0 }
  for (const record of scan.records) summary[availabilityOf(record.data.crmStatusCode, record.requestedUnsubscribe)] += 1

  const jobIds = scan.openJobs.map(job => job.jobId)
  const [{ histories }, pipelines, { positions }, stories] = await Promise.all([
    loadCandidateHistories(pool.candidates.map(c => c.candidateId)),
    loadJobPipelines(jobIds, await employerScrubber()),
    loadScopedPositions(request),
    loadCandidateStories(pool.candidates.map(c => c.candidateId)),
  ])
  const scrub = await employerScrubber()
  const enrichedById = new Map(positions.map(position => [position.id, position]))

  return ok(request.action, {
    tookMs: Date.now() - startedAt,
    snapshotGeneratedAt: pool.snapshotGeneratedAt,
    offset: pool.offset,
    limit: pool.limit,
    returned: pool.returnedCandidates,
    total: pool.totalMatchedCandidates,
    hasMore: pool.hasMore,
    nextOffset: pool.nextOffset,
    privacyNoticeHe: pool.privacyNoticeHe,
    summary,
    excludedCounts: pool.excludedCounts,
    totalOpenings: pool.totalOpenings,
    jobs: scan.openJobs.map(job => {
      const position = enrichedById.get(job.jobId)
      return {
        ...job,
        requirements: position ? scrub(position.requirements) || null : null,
        transportation: position ? scrub(position.transportation) || null : null,
        workHours: position ? scrub(position.workHours) || null : null,
        pipeline: summarizePipeline(pipelines.get(job.jobId) ?? []),
      }
    }),
    candidates: pool.candidates.map(candidate => ({
      ...candidate,
      availability: availabilityOf(candidate.crmStatusCode, candidate.flags.requestedUnsubscribe),
      processHistory: histories.get(candidate.candidateId) ?? [],
      story: stories.get(candidate.candidateId) ?? null,
      recommendedJobs: candidate.flags.requestedUnsubscribe
        ? []
        : candidate.matchingJobs.filter(job => !job.alreadySentToJob && !job.sameEmployerHistory),
    })),
  })
}
