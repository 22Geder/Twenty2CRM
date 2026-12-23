import { describe, expect, it, vi } from 'vitest'

vi.mock('../prisma', () => ({ prisma: { candidate: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() } } }))
vi.mock('../matching-semantic', () => ({ maskSemanticInput: (t: string) => t }))

import {
  backfillCandidateStories,
  isStoryEligible,
  mergeStoryIntoAiProfile,
  needsStoryBackfill,
  normalizeStoryBackfillLimit,
  parseStoredStory,
  resumeHash,
  selectStoryBackfillCandidates,
  verifyStoryQuotes,
} from '../candidate-story'
import { prisma } from '../prisma'

const now = new Date('2026-12-23T00:00:00Z')

describe('candidate story eligibility', () => {
  it('only new Ashdod candidates with a resume', () => {
    expect(isStoryEligible({ city: 'אשדוד', createdAt: '2026-12-20', resume: 'מחסנאי' }, now)).toBe(true)
    expect(isStoryEligible({ city: 'חיפה', createdAt: '2026-12-20', resume: 'מחסנאי' }, now)).toBe(false)
    expect(isStoryEligible({ city: 'אשדוד', createdAt: '2026-01-01', resume: 'מחסנאי' }, now)).toBe(false)
    expect(isStoryEligible({ city: 'אשדוד', createdAt: '2026-12-20', resume: '' }, now)).toBe(false)
  })
})

describe('quote verification', () => {
  it('drops claims without a verbatim quote', () => {
    const source = 'עבדתי כמחסנאי ומלגזן 5 שנים, רישיון מלגזה בתוקף, משמרות לילה'
    const verified = verifyStoryQuotes({
      mainRole: { value: 'מחסנאי', quote: 'עבדתי כמחסנאי ומלגזן 5 שנים' },
      domains: [{ name: 'מחסן', years: 5, quote: 'ציטוט מומצא' }],
      physicalWork: { value: 'yes', quote: 'לא קיים' },
      licenses: [{ name: 'מלגזה', evidenceQuote: 'רישיון מלגזה בתוקף' }],
      shifts: { value: 'לילה', quote: 'משמרות לילה' },
      summaryHe: 'מחסנאי',
    }, source)
    expect(verified.mainRole?.value).toBe('מחסנאי')
    expect(verified.domains).toEqual([])
    expect(verified.physicalWork.value).toBe('unknown')
    expect(verified.licenses).toHaveLength(1)
    expect(verified.shifts?.value).toBe('לילה')
  })
})

describe('storage', () => {
  it('merges into aiProfile without dropping existing fields and parses back', () => {
    const story = {
      mainRole: null, domains: [], physicalWork: { value: 'unknown' as const, quote: '' },
      licenses: [], shifts: null, summaryHe: '',
      version: 'story-v1' as const, resumeHash: resumeHash('cv'), generatedAt: now.toISOString(),
    }
    const merged = mergeStoryIntoAiProfile(JSON.stringify({ role: 'ישן' }), story)
    expect(JSON.parse(merged).role).toBe('ישן')
    expect(parseStoredStory(merged)?.resumeHash).toBe(story.resumeHash)
    expect(parseStoredStory('not json')).toBeNull()
  })
})


describe('story backfill filtering and limits', () => {
  const storyFor = (resume: string) => mergeStoryIntoAiProfile(null, {
    mainRole: null, domains: [], physicalWork: { value: 'unknown' as const, quote: '' },
    licenses: [], shifts: null, summaryHe: '',
    version: 'story-v1' as const, resumeHash: resumeHash(resume), generatedAt: now.toISOString(),
  })
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, city: 'אשדוד', createdAt: '2026-12-20', resume: `קורות חיים ${id}`, aiProfile: null, ...over,
  })

  it('needs backfill only for Ashdod, last 90 days, with CV, missing or stale story', () => {
    expect(needsStoryBackfill(row('a'), now)).toBe(true)
    expect(needsStoryBackfill(row('b', { city: 'חיפה' }), now)).toBe(false)
    expect(needsStoryBackfill(row('c', { createdAt: '2026-01-01' }), now)).toBe(false)
    expect(needsStoryBackfill(row('d', { createdAt: '2026-12-24' }), now)).toBe(false)
    expect(needsStoryBackfill(row('e', { resume: '  ' }), now)).toBe(false)
    expect(needsStoryBackfill(row('f', { aiProfile: storyFor('קורות חיים f') }), now)).toBe(false)
    expect(needsStoryBackfill(row('g', { aiProfile: storyFor('קורות חיים ישנים') }), now)).toBe(true)
    expect(needsStoryBackfill(row('h', { aiProfile: 'not json' }), now)).toBe(true)
  })

  it('defaults to 20 and caps at 50', () => {
    expect(normalizeStoryBackfillLimit()).toBe(20)
    expect(normalizeStoryBackfillLimit(null)).toBe(20)
    expect(normalizeStoryBackfillLimit(0)).toBe(20)
    expect(normalizeStoryBackfillLimit(7)).toBe(7)
    expect(normalizeStoryBackfillLimit(51)).toBe(50)
    expect(normalizeStoryBackfillLimit(500)).toBe(50)
    const rows = Array.from({ length: 60 }, (_, i) => row(String(i)))
    expect(selectStoryBackfillCandidates(rows, undefined, now).batch).toHaveLength(20)
    const capped = selectStoryBackfillCandidates(rows, 500, now)
    expect(capped.eligible).toHaveLength(60)
    expect(capped.batch).toHaveLength(50)
  })

  it('runs serially and returns eligible/processed/filled/skipped/failed', async () => {
    const rows = [row('1'), row('2'), row('3'), row('4', { city: 'חיפה' })]
    vi.mocked(prisma.candidate.findMany).mockResolvedValue(rows as never)
    const order: string[] = []
    let active = 0
    let maxActive = 0
    const ensure = vi.fn(async (id: string) => {
      active++; maxActive = Math.max(maxActive, active)
      await new Promise((r) => setTimeout(r, 1))
      order.push(id); active--
      return id === '2' ? null : ({} as never)
    })
    const result = await backfillCandidateStories(2, { now, delayMs: 0, ensure })
    expect(result).toEqual({ eligible: 3, processed: 2, filled: 1, skipped: 1, failed: 1, limit: 2 })
    expect(order).toEqual(['1', '2'])
    expect(maxActive).toBe(1)
    const where = vi.mocked(prisma.candidate.findMany).mock.calls.at(-1)?.[0]?.where as {
      city: unknown; resume: unknown; createdAt: { gte: Date; lte: Date }
    }
    expect(where.city).toEqual({ contains: 'אשדוד' })
    expect(where.resume).toEqual({ not: null })
    expect(where.createdAt.lte).toEqual(now)
    expect(now.getTime() - where.createdAt.gte.getTime()).toBe(90 * 24 * 60 * 60 * 1000)
  })
})
