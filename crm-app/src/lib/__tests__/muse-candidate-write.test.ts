import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  prisma: {
    candidate: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    document: { create: vi.fn() },
    activityLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  ensureCandidateStory: vi.fn(),
  getCandidateMatchScan: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/candidate-story', () => ({
  ensureCandidateStory: mocks.ensureCandidateStory,
  parseStoredStory: (raw: string | null) => {
    try { return JSON.parse(raw || '{}').story ?? null } catch { return null }
  },
}))
vi.mock('@/lib/matching-api', () => ({ getCandidateMatchScan: mocks.getCandidateMatchScan }))
vi.mock('@/lib/crm-campaign-intelligence', () => ({
  sanitizeEmployerNamesFromText: (text: string, names: string[]) =>
    names.reduce((t, n) => t.split(n).join('חברה מובילה'), text),
}))

import { createCandidate, createCandidateSchema, normalizeCandidatePhone } from '@/lib/muse-candidate-write'

const CV = 'מחסנאי באשדוד שלוש שנים, ליקוט וקליטת סחורה, רישיון מלגזה, משמרות בוקר.'
const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'cand-1', name: 'ישראל ישראלי', phone: '0501234567', email: 'a@example.com',
  city: 'אשדוד', source: 'muse_team', sourceChannel: 'muse_chat', currentTitle: null,
  resumeUrl: null, aiProfile: null, employmentStatus: null, inProcessPositionId: null,
  hiredAt: null, unsubscribed: false,
  createdAt: new Date('2026-12-24'), updatedAt: new Date('2026-12-24'),
  ...overrides,
})
const base = {
  action: 'create_candidate', approved: true, name: 'ישראל ישראלי',
  phone: '050-1234567', email: 'A@Example.com', city: 'אשדוד',
  source: 'facebook_group', resumeText: CV,
} as const

beforeEach(() => {
  vi.resetAllMocks()
  mocks.prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mocks.prisma))
  mocks.prisma.candidate.findFirst.mockResolvedValue(null)
  mocks.prisma.candidate.findUnique.mockResolvedValue(row())
  mocks.prisma.candidate.create.mockResolvedValue(row())
  mocks.prisma.candidate.update.mockResolvedValue(row())
  mocks.prisma.activityLog.create.mockResolvedValue({ id: 'log-1' })
  mocks.ensureCandidateStory.mockResolvedValue({ summaryHe: 'מחסנאי מאשדוד' })
  mocks.getCandidateMatchScan.mockResolvedValue({
    suggested: [{
      position: { id: 'job-1', title: 'מחסנאי בחברת סוד', location: 'אשדוד', salaryRange: '50', employer: { name: 'חברת סוד' } },
      match: { score: 80, status: 'SUGGESTED', strengths: ['ניסיון מחסן'], weaknesses: [] },
      isBlocked: false, hasApplied: false,
    }],
    scored: [],
  })
})

describe('create_candidate schema', () => {
  it('requires approved=true, phone-or-email and CV', () => {
    expect(createCandidateSchema.safeParse({ ...base, approved: false }).success).toBe(false)
    expect(createCandidateSchema.safeParse({ ...base, phone: undefined, email: undefined }).success).toBe(false)
    expect(createCandidateSchema.safeParse({ ...base, resumeText: undefined }).success).toBe(false)
    expect(createCandidateSchema.safeParse(base).success).toBe(true)
  })
  it('normalizes Israeli phone variants for dedupe', () => {
    expect(normalizeCandidatePhone('+972-50-123-4567')?.localPhone).toBe('0501234567')
    expect(normalizeCandidatePhone('050-1234567')?.lookupVariants).toContain('972501234567')
    expect(normalizeCandidatePhone('123')).toBeNull()
  })
})

describe('create_candidate', () => {
  it('creates candidate, audits actor without CV text, builds story and returns matches without employer name', async () => {
    const res = await createCandidate(createCandidateSchema.parse(base), 'team')
    expect(res).toMatchObject({ ok: true, httpStatus: 201, created: true, deduped: false, candidateId: 'cand-1', storyStatus: 'ready' })
    expect(mocks.prisma.candidate.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ phone: '0501234567', email: 'a@example.com', resume: CV, source: 'facebook_group' }),
    }))
    const audit = mocks.prisma.activityLog.create.mock.calls[0][0]
    expect(audit.data.type).toBe('MUSE_CREATE_CANDIDATE')
    expect(JSON.parse(audit.data.metadata)).toMatchObject({ actor: 'team', approved: true, candidateId: 'cand-1' })
    expect(audit.data.metadata).not.toContain('רישיון מלגזה')
    expect(mocks.ensureCandidateStory).toHaveBeenCalledWith('cand-1')
    if (res.ok) {
      expect(res.matches[0].title).not.toContain('חברת סוד')
      expect(res.matches[0].score).toBe(80)
    }
  })

  it('dedupes by phone/email without creating or updating', async () => {
    mocks.prisma.candidate.findFirst.mockResolvedValue(row())
    const res = await createCandidate(createCandidateSchema.parse(base), 'team')
    expect(res).toMatchObject({ ok: true, created: false, updated: false, deduped: true, candidateId: 'cand-1' })
    expect(mocks.prisma.candidate.create).not.toHaveBeenCalled()
    expect(mocks.prisma.candidate.update).not.toHaveBeenCalled()
  })

  it('updates existing only with updateExisting=true', async () => {
    mocks.prisma.candidate.findFirst.mockResolvedValue(row())
    const res = await createCandidate(createCandidateSchema.parse({ ...base, updateExisting: true }), 'aviran')
    expect(res).toMatchObject({ ok: true, created: false, updated: true })
    expect(mocks.prisma.candidate.update).toHaveBeenCalled()
  })

  it('accepts txt resume file base64 and extracts text', async () => {
    const res = await createCandidate(createCandidateSchema.parse({
      ...base, resumeText: undefined,
      resumeFile: { fileName: 'cv.txt', mimeType: 'text/plain', contentBase64: Buffer.from(CV).toString('base64') },
    }), 'team')
    expect(res).toMatchObject({ ok: true, created: true })
    expect(mocks.prisma.candidate.create.mock.calls[0][0].data.resume).toContain('מחסנאי')
  })

  it('rejects unsupported file and invalid phone', async () => {
    expect(await createCandidate(createCandidateSchema.parse({
      ...base, resumeText: undefined,
      resumeFile: { fileName: 'cv.exe', contentBase64: Buffer.from(CV).toString('base64') },
    }), 'team')).toMatchObject({ ok: false, code: 'UNSUPPORTED_CV_FILE_TYPE' })
    expect(await createCandidate(createCandidateSchema.parse({ ...base, phone: 'abcdefghi' }), 'team'))
      .toMatchObject({ ok: false, code: 'INVALID_PHONE' })
  })
})
