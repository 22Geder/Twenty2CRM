import { describe, expect, it, vi } from 'vitest'

vi.mock('../prisma', () => ({ prisma: { candidate: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() } } }))
vi.mock('../matching-semantic', () => ({ maskSemanticInput: (t: string) => t }))

import {
  backfillCandidateStories,
  isCurrentStory,
  isLicenseQuoteSupported,
  isStoryEligible,
  mergeStoryIntoAiProfile,
  needsStoryBackfill,
  normalizeStoryBackfillLimit,
  normalizeStoryBackfillScope,
  parseStoredStory,
  resumeHash,
  selectStoryBackfillCandidates,
  supportedYearsFromQuote,
  verifyStoryQuotes,
} from '../candidate-story'
import { prisma } from '../prisma'

const now = new Date('2026-12-23T00:00:00Z')

describe('candidate story eligibility v2', () => {
  it('any candidate with a resume, any city, any age in the system', () => {
    expect(isStoryEligible({ city: 'אשדוד', createdAt: '2026-12-20', resume: 'מחסנאי' })).toBe(true)
    expect(isStoryEligible({ city: 'חיפה', createdAt: '2026-12-20', resume: 'מחסנאי' })).toBe(true)
    expect(isStoryEligible({ city: null, createdAt: '2020-01-01', resume: 'נהג' })).toBe(true)
    expect(isStoryEligible({ city: 'אשדוד', createdAt: '2026-12-20', resume: '  ' })).toBe(false)
    expect(isStoryEligible({ resume: null })).toBe(false)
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
    }, source, now)
    expect(verified.mainRole?.value).toBe('מחסנאי')
    expect(verified.domains).toEqual([{ name: 'מחסן ולוגיסטיקה', years: null, quote: 'עבדתי כמחסנאי ומלגזן 5 שנים' }])
    expect(verified.needsReview).toContain('domains_derived_from_main_role')
    expect(verified.physicalWork.value).toBe('unknown')
    expect(verified.licenses).toHaveLength(1)
    expect(verified.shifts?.value).toBe('לילה')
  })

  it('years only when the quote supports them, otherwise lowered or null', () => {
    expect(supportedYearsFromQuote('מחסנאי 2025–2026', now)).toBe(1)
    expect(supportedYearsFromQuote('עבדתי 5 שנים במחסן', now)).toBe(5)
    expect(supportedYearsFromQuote('מחסנאי ותיק', now)).toBeNull()
    const source = 'מחסנאי 2025–2026\nמלגזן 2000–2015\nנהג ותיק'
    const verified = verifyStoryQuotes({
      mainRole: null,
      domains: [
        { name: 'מחסן', years: 5, quote: 'מחסנאי 2025–2026' },
        { name: 'מלגזה', years: 26, quote: 'מלגזן 2000–2015' },
        { name: 'נהיגה', years: 11, quote: 'נהג ותיק' },
      ],
      physicalWork: { value: 'unknown', quote: '' },
      licenses: [], shifts: null, summaryHe: '',
    }, source, now)
    expect(verified.domains.map((d) => d.years)).toEqual([1, 15, null])
  })

  it('physical yes needs a strong recent quote; weak or old becomes unknown', () => {
    const base = { mainRole: null, domains: [], licenses: [], shifts: null, summaryHe: '' }
    const weak = verifyStoryQuotes({ ...base, physicalWork: { value: 'yes', quote: 'עבד במחסן של החברה' } }, 'עבד במחסן של החברה', now)
    expect(weak.physicalWork.value).toBe('unknown')
    const old = verifyStoryQuotes({ ...base, physicalWork: { value: 'yes', quote: '2010–2015 ליקוט והרמת משטחים' } }, '2010–2015 ליקוט והרמת משטחים', now)
    expect(old.physicalWork.value).toBe('unknown')
    const strong = verifyStoryQuotes({ ...base, physicalWork: { value: 'yes', quote: '2023–2026 ליקוט והרמת משטחים' } }, '2023–2026 ליקוט והרמת משטחים', now)
    expect(strong.physicalWork.value).toBe('yes')
    const office = verifyStoryQuotes({ ...base, physicalWork: { value: 'no', quote: 'אדמיניסטרציה במשרד, עבודה מול מחשב' } }, 'אדמיניסטרציה במשרד, עבודה מול מחשב', now)
    expect(office.physicalWork.value).toBe('no')
  })

  it('license needs explicit license wording plus type; one word is not enough', () => {
    expect(isLicenseQuoteSupported('מלגזה', 'מלגזה')).toBe(false)
    expect(isLicenseQuoteSupported('מלגזה', 'עבדתי עם מלגזה במחסן')).toBe(false)
    expect(isLicenseQuoteSupported('מלגזה', 'רישיון מלגזה בתוקף')).toBe(true)
    expect(isLicenseQuoteSupported('נהיגה C', 'תעודת הסמכה לנהיגה C')).toBe(true)
    expect(isLicenseQuoteSupported('מלגזה', 'ללא רישיון מלגזה')).toBe(false)
    const verified = verifyStoryQuotes({
      mainRole: { value: 'קניין רכש פארמה', quote: 'קניין רכש בחברת פארמה, מלגזה' },
      domains: [{ name: 'רכש', years: null, quote: 'קניין רכש בחברת פארמה, מלגזה' }],
      physicalWork: { value: 'unknown', quote: '' },
      licenses: [{ name: 'מלגזה', evidenceQuote: 'מלגזה' }],
      shifts: null, summaryHe: '',
    }, 'קניין רכש בחברת פארמה, מלגזה', now)
    expect(verified.licenses).toEqual([])
    expect(verified.mainRole?.value).toBe('קניין רכש פארמה')
  })

  it('derives a warehouse domain for a veteran warehouseman with empty domains', () => {
    const source = 'מחסנאי-מלגזן ותיק, ליקוט ופריקה'
    const verified = verifyStoryQuotes({
      mainRole: { value: 'מחסנאי-מלגזן', quote: source },
      domains: [],
      physicalWork: { value: 'yes', quote: source },
      licenses: [], shifts: null, summaryHe: '',
    }, source, now)
    expect(verified.domains).toHaveLength(1)
    expect(verified.domains[0].name).toContain('מחסן')
    expect(verified.physicalWork.value).toBe('yes')
  })
})

describe('storage', () => {
  it('merges into aiProfile without dropping existing fields and parses back', () => {
    const story = {
      mainRole: null, domains: [], physicalWork: { value: 'unknown' as const, quote: '' },
      licenses: [], shifts: null, summaryHe: '',
      version: 'story-v2' as const, resumeHash: resumeHash('cv'), generatedAt: now.toISOString(),
    }
    const merged = mergeStoryIntoAiProfile(JSON.stringify({ role: 'ישן' }), story)
    expect(JSON.parse(merged).role).toBe('ישן')
    expect(parseStoredStory(merged)?.resumeHash).toBe(story.resumeHash)
    expect(isCurrentStory(parseStoredStory(merged))).toBe(true)
    expect(parseStoredStory('not json')).toBeNull()
  })

  it('legacy v1 parses for display but is not current', () => {
    const legacy = mergeStoryIntoAiProfile(null, {
      mainRole: null, domains: [], physicalWork: { value: 'unknown' as const, quote: '' },
      licenses: [], shifts: null, summaryHe: '',
      version: 'story-v1' as const, resumeHash: resumeHash('cv'), generatedAt: now.toISOString(),
    })
    expect(parseStoredStory(legacy)?.version).toBe('story-v1')
    expect(isCurrentStory(parseStoredStory(legacy))).toBe(false)
  })
})

describe('story backfill scopes and limits', () => {
  const storyFor = (resume: string, version: 'story-v1' | 'story-v2' = 'story-v2') => mergeStoryIntoAiProfile(null, {
    mainRole: null, domains: [], physicalWork: { value: 'unknown' as const, quote: '' },
    licenses: [], shifts: null, summaryHe: '',
    version, resumeHash: resumeHash(resume), generatedAt: now.toISOString(),
  })
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, city: 'חיפה', createdAt: '2026-12-20', resume: `קורות חיים ${id}`, aiProfile: null, ...over,
  })

  it('recent90 is nationwide last 90 days; all is the whole pool with CV', () => {
    expect(normalizeStoryBackfillScope()).toBe('recent90')
    expect(normalizeStoryBackfillScope('all')).toBe('all')
    expect(normalizeStoryBackfillScope('junk')).toBe('recent90')
    expect(needsStoryBackfill(row('a'), now, 'recent90')).toBe(true)
    expect(needsStoryBackfill(row('b', { createdAt: '2026-01-01' }), now, 'recent90')).toBe(false)
    expect(needsStoryBackfill(row('b', { createdAt: '2026-01-01' }), now, 'all')).toBe(true)
    expect(needsStoryBackfill(row('c', { createdAt: '2026-12-24' }), now, 'all')).toBe(false)
    expect(needsStoryBackfill(row('d', { resume: '  ' }), now, 'all')).toBe(false)
    expect(needsStoryBackfill(row('e', { aiProfile: storyFor('קורות חיים e') }), now, 'all')).toBe(false)
    expect(needsStoryBackfill(row('f', { aiProfile: storyFor('קורות חיים f', 'story-v1') }), now, 'all')).toBe(true)
    expect(needsStoryBackfill(row('g', { aiProfile: storyFor('קורות חיים ישנים') }), now, 'all')).toBe(true)
  })

  it('defaults to 20 and caps at 50', () => {
    expect(normalizeStoryBackfillLimit()).toBe(20)
    expect(normalizeStoryBackfillLimit(0)).toBe(20)
    expect(normalizeStoryBackfillLimit(7)).toBe(7)
    expect(normalizeStoryBackfillLimit(500)).toBe(50)
    const rows = Array.from({ length: 60 }, (_, i) => row(String(i)))
    expect(selectStoryBackfillCandidates(rows, undefined, now).batch).toHaveLength(20)
    const capped = selectStoryBackfillCandidates(rows, 500, now, 'all')
    expect(capped.eligible).toHaveLength(60)
    expect(capped.batch).toHaveLength(50)
  })

  it('runs serially, reports coverage, and stops after consecutive failures', async () => {
    const rows = [
      row('1'), row('2'), row('3'), row('4'), row('5'), row('6'), row('7'),
      row('8', { aiProfile: storyFor('קורות חיים 8') }),
    ]
    vi.mocked(prisma.candidate.findMany).mockResolvedValue(rows as never)
    const order: string[] = []
    let active = 0
    let maxActive = 0
    const ensure = vi.fn(async (id: string) => {
      active++; maxActive = Math.max(maxActive, active)
      await new Promise((r) => setTimeout(r, 1))
      order.push(id); active--
      return id === '1' ? ({} as never) : null
    })
    const result = await backfillCandidateStories({ limit: 10, scope: 'all' }, { now, delayMs: 0, ensure })
    expect(result.scope).toBe('all')
    expect(result.totalInScope).toBe(8)
    expect(result.eligible).toBe(7)
    expect(result.filled).toBe(1)
    // עוצר אחרי 5 כשלונות רצופים: עובדו 1 + 5, לא כל המנה.
    expect(result.processed).toBe(6)
    expect(result.failed).toBe(5)
    expect(result.stoppedEarly).toBe(true)
    expect(result.consecutiveFailures).toBe(5)
    expect(result.remainingEligible).toBe(6)
    expect(result.coverage).toBeCloseTo(2 / 8)
    expect(order).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(maxActive).toBe(1)
    const where = vi.mocked(prisma.candidate.findMany).mock.calls.at(-1)?.[0]?.where as Record<string, unknown>
    expect(where.resume).toEqual({ not: null })
    expect(where.city).toBeUndefined()
  })

  it('backward compatible: plain limit means recent90 nationwide', async () => {
    const rows = [row('1'), row('2', { createdAt: '2026-01-01' })]
    vi.mocked(prisma.candidate.findMany).mockResolvedValue(rows as never)
    const ensure = vi.fn(async () => ({} as never))
    const result = await backfillCandidateStories(20, { now, delayMs: 0, ensure })
    expect(result.scope).toBe('recent90')
    expect(result.eligible).toBe(1)
    expect(result.filled).toBe(1)
    expect(result.coverage).toBe(1)
    const where = vi.mocked(prisma.candidate.findMany).mock.calls.at(-1)?.[0]?.where as {
      createdAt: { gte: Date; lte: Date }
    }
    expect(now.getTime() - where.createdAt.gte.getTime()).toBe(90 * 24 * 60 * 60 * 1000)
  })
})

import {
  describeStoryFailure,
  isRetryableStoryFailure,
  normalizeModelStory,
  parseModelStory,
  withStoryRetry,
} from '../candidate-story'

describe('soft model intake (reliability v2)', () => {
  it('ignores extra fields, clips long strings, coerces years, defaults missing fields', () => {
    const story = normalizeModelStory({
      mainRole: { value: 'מחסנאי', quote: 'ע'.repeat(500), confidence: 0.9 },
      domains: [
        { name: 'מחסן', years: '5', quote: 'מחסנאי 5 שנים', extra: true },
        { name: '', years: 3, quote: 'בלי שם' },
        'junk',
      ],
      licenses: [{ name: 'מלגזה', quote: 'רישיון מלגזה בתוקף' }],
      summaryHe: 'ס'.repeat(900),
      score: 99,
      personalNote: 'לא לשמור',
    })
    expect(story.mainRole?.quote).toHaveLength(350)
    expect(story.domains).toEqual([{ name: 'מחסן', years: 5, quote: 'מחסנאי 5 שנים' }])
    expect(story.licenses).toEqual([{ name: 'מלגזה', evidenceQuote: 'רישיון מלגזה בתוקף' }])
    expect(story.physicalWork).toEqual({ value: 'unknown', quote: '' })
    expect(story.shifts).toBeNull()
    expect(story.summaryHe).toHaveLength(600)
    expect(story).not.toHaveProperty('score')
    expect(story).not.toHaveProperty('personalNote')
  })

  it('claim without a quote is dropped, not fatal; bad years become null/clamped', () => {
    const story = normalizeModelStory({
      mainRole: 'מחסנאי',
      domains: [
        { name: 'מחסן', years: 'הרבה', quote: 'מחסנאי ותיק' },
        { name: 'נהיגה', years: 999, quote: 'נהג ותיק' },
      ],
      physicalWork: { value: 'YES', quote: 'ליקוט והרמת משטחים' },
      shifts: { value: 'לילה' },
    })
    expect(story.mainRole).toBeNull()
    expect(story.domains.map((d) => d.years)).toEqual([null, 60])
    expect(story.physicalWork.value).toBe('yes')
    expect(story.shifts).toBeNull()
    expect(story.summaryHe).toBe('')
  })

  it('parses fenced / wrapped JSON and repairs a truncated tail', () => {
    const fenced = 'הנה התוצאה:\n```json\n{"mainRole":{"value":"נהג","quote":"נהג חלוקה"},"domains":[],"summaryHe":"נהג"}\n```'
    expect(parseModelStory(fenced).mainRole?.value).toBe('נהג')
    const truncated = '{"mainRole":{"value":"נהג","quote":"נהג חלוקה"},"domains":[{"name":"נהיגה","years":3,"quote":"נהג 3 שנים"}'
    const repaired = parseModelStory(truncated)
    expect(repaired.mainRole?.value).toBe('נהג')
    expect(repaired.domains).toHaveLength(1)
    const trailingComma = '{"mainRole":null,"domains":[],"summaryHe":"x",}'
    expect(parseModelStory(trailingComma).summaryHe).toBe('x')
    expect(() => parseModelStory('אין כאן JSON')).toThrow(SyntaxError)
  })

  it('long quote clipped to a verbatim prefix still passes quote verification', () => {
    const longQuote = `מחסנאי ${'עם ניסיון רב '.repeat(40)}`
    const source = `תחילת קורות חיים ${longQuote} סוף`
    const parsed = parseModelStory(JSON.stringify({
      mainRole: { value: 'מחסנאי', quote: longQuote },
      domains: [], summaryHe: 'מחסנאי',
    }))
    expect(verifyStoryQuotes(parsed, source, now).mainRole?.value).toBe('מחסנאי')
  })
})

describe('safe failure log + one retry', () => {
  it('describes failures without leaking message content', () => {
    const secret = new Error('CV text and key AIza-secret-value')
    ;(secret as unknown as Record<string, unknown>).status = 503
    expect(describeStoryFailure(secret)).toBe('http_503:Error')
    expect(describeStoryFailure(secret)).not.toContain('AIza')
    expect(describeStoryFailure(new SyntaxError('bad json with CV'))).toBe('json_parse')
    const network = Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' })
    expect(describeStoryFailure(network)).toBe('Error:ECONNRESET')
  })

  it('retries once with delay on 429/503/network/parse, not on other errors', async () => {
    const sleep = vi.fn(async () => {})
    let calls = 0
    const ok = await withStoryRetry(async () => {
      calls++
      if (calls === 1) throw Object.assign(new Error('busy'), { status: 429 })
      return 'done'
    }, { delayMs: 123, sleep })
    expect(ok).toBe('done')
    expect(calls).toBe(2)
    expect(sleep).toHaveBeenCalledWith(123)

    const parseAttempt = vi.fn()
      .mockRejectedValueOnce(new SyntaxError('nope'))
      .mockResolvedValueOnce('parsed')
    await expect(withStoryRetry(parseAttempt, { sleep })).resolves.toBe('parsed')
    expect(parseAttempt).toHaveBeenCalledTimes(2)

    const fatal = vi.fn(async () => { throw Object.assign(new Error('bad request'), { status: 400 }) })
    await expect(withStoryRetry(fatal, { sleep })).rejects.toThrow('bad request')
    expect(fatal).toHaveBeenCalledTimes(1)
    expect(isRetryableStoryFailure(Object.assign(new Error('x'), { status: 503 }))).toBe(true)
    expect(isRetryableStoryFailure(Object.assign(new Error('x'), { status: 401 }))).toBe(false)
  })

  it('gives up after the second failure', async () => {
    const attempt = vi.fn(async () => { throw Object.assign(new Error('down'), { status: 503 }) })
    await expect(withStoryRetry(attempt, { sleep: async () => {} })).rejects.toThrow('down')
    expect(attempt).toHaveBeenCalledTimes(2)
  })
})
