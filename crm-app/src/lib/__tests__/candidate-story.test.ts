import { describe, expect, it, vi } from 'vitest'

vi.mock('../prisma', () => ({ prisma: { candidate: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() } } }))
vi.mock('../matching-semantic', () => ({ maskSemanticInput: (t: string) => t }))

import { isStoryEligible, mergeStoryIntoAiProfile, parseStoredStory, resumeHash, verifyStoryQuotes } from '../candidate-story'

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
