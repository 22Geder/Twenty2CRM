import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  loadActiveEnrichedCrmPositions: vi.fn(),
  prisma: {
    candidate: { findMany: vi.fn(), findUnique: vi.fn() },
    position: { findMany: vi.fn() },
    employerEmailHistory: { findMany: vi.fn() },
    whatsAppLog: { findMany: vi.fn() },
    activityLog: { findMany: vi.fn(), create: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/crm-campaign-intelligence', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/crm-campaign-intelligence')>()),
  loadActiveEnrichedCrmPositions: mocks.loadActiveEnrichedCrmPositions,
}))

import { POST } from '@/app/api/muse/bridge/route'
import { museBridgeRateLimiter } from '@/lib/muse-crm-bridge'
import { clearMusePoolCache } from '@/lib/muse-candidate-pool'
import { clearMuseReadCache } from '@/lib/muse-read-api'
import { buildScrubber } from '@/lib/muse-privacy'

const KEY = 'muse-bridge-test-key-9876543210'
const BRAND = 'סלע לוגיסטיקה בע"מ'

const jobRow = {
  id: 'job-1', title: 'מחסנאי לסלע לוגיסטיקה', location: 'אשדוד', description: 'עבודה במחסן של סלע. טלפון 052-9999999, hr@sela.invalid',
  requirements: 'ניסיון במחסן', salaryRange: '48 ש"ח', employmentType: 'מלאה', workHours: '07:00-16:00', benefits: null,
  transportation: 'הסעות מאשקלון', keywords: null, openings: 3, priority: 2, contactName: null, active: true, closedAt: null,
  createdAt: new Date('2026-12-01'), employerId: 'emp-sela', employer: { id: 'emp-sela', name: BRAND, email: 'x@y.invalid' }, tags: [{ name: 'מחסן' }, { name: 'אשדוד' }],
}

const enriched = {
  id: 'job-1', title: jobRow.title, sanitizedTitle: jobRow.title, rawLocation: 'אשדוד', primaryCity: 'אשדוד', siteCities: ['אשדוד'],
  shuttleCities: ['אשקלון'], macroRegion: 'שפלה ודרום-מרכז', nationwide: false, remote: false, primaryDomain: 'warehouse_logistics',
  primaryDomainLabelHe: 'מחסן', matchedDomains: ['warehouse_logistics'], openings: 3, priority: 2, applicationsCount: 1,
  salaryRange: '48 ש"ח', hourlyMinIls: 48, hourlyMaxIls: 48, monthlyMinIls: null, monthlyMaxIls: null, workHours: '07:00-16:00',
  employmentType: 'מלאה', benefits: null, transportation: 'הסעות מאשקלון', description: jobRow.description, requirements: 'ניסיון במחסן\nרישיון מלגזה יתרון',
  searchFields: { title: jobRow.title, description: '', requirements: '', location: 'אשדוד', keywords: '', employerName: '', tagNames: [] },
}

const candidate = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, name: `${id} כהן-ישראלי`, city: 'אשדוד', phone: '052-1234567', alternatePhone: null, currentTitle: 'מחסנאי', currentCompany: null,
  yearsOfExperience: 3, skills: null, resume: 'ניסיון כמחסנאי במחסן SECRET_CV', notes: null, manualSummary: null, unsubscribed: false,
  unsubscribedAt: null, hiredAt: null, hiredToEmployerId: null, employmentStatus: null, inProcessPositionId: null, inProcessAt: null,
  employmentEndAt: null, interviewDate: null, source: null, createdAt: new Date('2026-12-10'), lastWhatsAppSentAt: null, tags: [],
  applications: [], interviews: [], whatsAppLogs: [], communications: [], candidateNotes: [], ...overrides,
})

const rows = [
  candidate('a-new', { createdAt: new Date('2026-12-20') }),
  candidate('b-process', { employmentStatus: 'IN_PROCESS', inProcessPositionId: 'job-1', inProcessAt: new Date('2026-12-15') }),
  candidate('c-fork', { resume: 'מחסנאי עם רישיון מלגזה', city: 'אשקלון' }),
  candidate('d-haifa', { city: 'חיפה', resume: 'מחסנאי' }),
]

beforeEach(() => {
  vi.resetAllMocks()
  museBridgeRateLimiter.reset()
  clearMusePoolCache()
  clearMuseReadCache()
  vi.stubEnv('MUSE_API_KEY', KEY)
  mocks.loadActiveEnrichedCrmPositions.mockResolvedValue({ positions: [enriched], knownEmployerNames: [BRAND], totalActivePositions: 1, domainSummary: [] })
  mocks.prisma.candidate.findMany.mockResolvedValue(rows)
  mocks.prisma.position.findMany.mockResolvedValue([jobRow])
  mocks.prisma.employerEmailHistory.findMany.mockResolvedValue([
    { candidateId: 'a-new', positionId: 'job-1', positionTitle: 'מחסנאי בסלע לוגיסטיקה', employerId: 'emp-sela', sentAt: new Date('2026-12-18') },
  ])
  mocks.prisma.whatsAppLog.findMany.mockResolvedValue([])
  mocks.prisma.activityLog.findMany.mockResolvedValue([
    { type: 'CANDIDATE_DROPPED_FROM_IN_PROCESS', metadata: JSON.stringify({ candidateId: 'a-new', positionId: 'job-1' }), createdAt: new Date('2026-12-19') },
  ])
  mocks.prisma.activityLog.create.mockResolvedValue({})
})

async function call(body: Record<string, unknown>) {
  const res = await POST(new NextRequest('https://crm.example.test/api/muse/bridge', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
  const json = await res.json()
  return { status: res.status, body: json, raw: JSON.stringify(json) }
}

const expectNoLeak = (raw: string) => {
  for (const secret of ['סלע', 'SECRET_CV', '052-1234567', '0521234567', '052-9999999', '@sela', 'כהן-ישראלי']) {
    expect(raw).not.toContain(secret)
  }
}

describe('Muse read-only actions', () => {
  it('scrubber removes brand variants, phones and emails but keeps cities', () => {
    const scrub = buildScrubber(['אשדוד לוגיסטיקה', BRAND])
    expect(scrub('עבודה בסלע באשדוד 052-1111111\na@b.com')).toBe('עבודה חברה מובילה באשדוד')
  })

  it('list_candidates pages, filters and keeps PII masked', async () => {
    const all = await call({ action: 'list_candidates', limit: 2 })
    expect(all.status).toBe(200)
    expect(all.body).toMatchObject({ total: 4, returned: 2, hasMore: true, nextOffset: 2 })
    expect(all.body.candidates[0].candidateId).toBe('a-new')
    expect(all.body.candidates[0]).toMatchObject({ phone: null, phoneMasked: '****4567', name: 'a-new כ.' })
    expectNoLeak(all.raw)

    const ids = async (body: Record<string, unknown>) =>
      (await call({ action: 'list_candidates', ...body })).body.candidates.map((c: { candidateId: string }) => c.candidateId)
    expect(await ids({ city: 'אשדוד' })).toEqual(['a-new', 'b-process'])
    expect(await ids({ city: 'אשדוד', radiusKm: 30 })).not.toContain('d-haifa')
    expect(await ids({ status: 'בתהליך' })).toEqual(['b-process'])
    expect(await ids({ forkliftLicense: true })).toEqual(['c-fork'])
  })

  it('list_candidates narrows full contact to the listed ids and audits it', async () => {
    const res = await call({ action: 'list_candidates', candidateIds: ['a-new', 'b-process'], includeContact: true, contactCandidateIds: ['b-process'] })
    const phones = Object.fromEntries(res.body.candidates.map((c: { candidateId: string; phone: string | null }) => [c.candidateId, c.phone]))
    expect(phones).toEqual({ 'a-new': null, 'b-process': '052-1234567' })
    expect(mocks.prisma.activityLog.create).toHaveBeenCalledTimes(1)
  })

  it.each([
    { action: 'list_candidates' },
    { action: 'recruiter_report_data', city: 'אשדוד' },
    { action: 'job_pipeline' },
    { action: 'candidate_history', candidateIds: ['a-new', 'b-process'] },
  ])('$action returns full contact details only with includeContact=true', async body => {
    mocks.prisma.candidate.findMany.mockResolvedValue([candidate('b-process', { email: 'b@example.com', employmentStatus: 'IN_PROCESS', inProcessPositionId: 'job-1' })])
    const pick = (json: any) => (json.jobs?.[0]?.candidates ?? json.candidates).find((c: any) => c.candidateId === 'b-process')

    const masked = await call({ ...body })
    expect(pick(masked.body)).toMatchObject({ fullName: null, phone: null, email: null })
    expect(masked.raw).not.toContain('b@example.com')

    clearMusePoolCache()
    const full = await call({ ...body, includeContact: true })
    expect(pick(full.body)).toMatchObject({ fullName: 'b-process כהן-ישראלי', phone: '052-1234567', whatsappPhone972: '972521234567', email: 'b@example.com' })
    expect(mocks.prisma.activityLog.create).toHaveBeenCalled()
  })

  it('single-candidate evaluate returns contact details with includeContact=true', async () => {
    const row = candidate('11111111-2222-4333-8444-555555555555', { email: 'one@example.com', applications: [] })
    mocks.prisma.candidate.findUnique.mockResolvedValue(row)
    mocks.prisma.candidate.findMany.mockResolvedValue([row])
    const res = await call({ action: 'evaluate_candidate_matches', candidateId: row.id, includeContact: true })
    expect(res.body).toMatchObject({ ok: true, phone: '052-1234567', email: 'one@example.com' })
    expect(res.body.fullName).toContain('כהן-ישראלי')
  })

  it('list_jobs returns openings, salary, requirements, shuttles and internal employer identity', async () => {
    const res = await call({ action: 'list_jobs', city: 'אשדוד' })
    expect(res.body.jobs[0]).toMatchObject({
      jobId: 'job-1', openings: 3, salaryRange: '48 ש"ח', shuttleCities: ['אשקלון'], transportation: 'הסעות מאשקלון',
      requirements: 'ניסיון במחסן\nרישיון מלגזה יתרון',
    })
    expect(res.body.jobs[0].employerRef).toMatch(/^emp_[a-f0-9]{10}$/)
    // employerName/employerId פנימיים ל-Muse בלבד; שאר הטקסט עדיין מנוקה משם מעסיק/טלפון/מייל
    expect(res.body.jobs[0]).toMatchObject({ employerId: 'emp-sela', employerName: BRAND })
    expect(res.body.jobs[0].tags).toEqual(['אשדוד', 'מחסן'])
    expect(res.body.jobs[0].title).not.toContain('סלע')
    expect(res.body.jobs[0].description).not.toContain('052-9999999')
    expect(res.raw).not.toContain('@sela')
  })

  it('candidate_history lists events with anonymous employer only', async () => {
    const res = await call({ action: 'candidate_history', candidateIds: ['a-new', 'missing'] })
    expect(res.body.notFoundCandidateIds).toEqual(['missing'])
    const events = res.body.candidates[0].events
    expect(events.map((e: { type: string }) => e.type)).toEqual(['dropped', 'sent_to_employer'])
    expect(events[1].employerRef).toMatch(/^emp_/)
    expectNoLeak(res.raw)
  })

  it('job_pipeline shows who is already in process per job', async () => {
    const res = await call({ action: 'job_pipeline' })
    const job = res.body.jobs[0]
    expect(job.counts).toMatchObject({ active: 2 })
    expect(job.candidates.map((c: { candidateId: string; stage: string }) => `${c.candidateId}:${c.stage}`).sort())
      .toEqual(['a-new:sent_to_employer', 'b-process:in_process'])
    expectNoLeak(res.raw)
  })

  it('recruiter_report_data returns availability, process history and recommended jobs', async () => {
    const res = await call({ action: 'recruiter_report_data', city: 'אשדוד', domain: 'warehouse_logistics' })
    expect(res.status).toBe(200)
    expect(res.body.summary).toMatchObject({ total: 3, available: 2, in_process: 1 })
    expect(res.body.jobs[0]).toMatchObject({ jobId: 'job-1', openings: 3, pipeline: { active: 2 } })
    const byId = Object.fromEntries(res.body.candidates.map((c: { candidateId: string }) => [c.candidateId, c]))
    expect(byId['b-process']).toMatchObject({ availability: 'in_process', recommendedJobs: [] })
    expect(byId['b-process'].processHistory[0]).toMatchObject({ type: 'in_process', jobId: 'job-1' })
    expect(byId['c-fork'].recommendedJobs.map((j: { jobId: string }) => j.jobId)).toEqual(['job-1'])
    expectNoLeak(res.raw)
    expect((await call({ action: 'recruiter_report_data' })).status).toBe(400)
  })
})
