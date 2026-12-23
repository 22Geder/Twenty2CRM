import { describe, expect, it } from 'vitest'
import { candidateHistory, parseCandidateCardStory } from '../candidate-card-summary'

describe('parseCandidateCardStory', () => {
  it('מחזיר סיפור קצר עם רישיון מוכח בלבד', () => {
    const aiProfile = JSON.stringify({ story: {
      mainRole: { value: 'מחסנאי', quote: 'מחסנאי 2022-2026' },
      domains: [{ name: 'מחסן ולוגיסטיקה', years: 4, quote: 'x' }],
      physicalWork: { value: 'yes', quote: 'ליקוט' },
      licenses: [
        { name: 'מלגזה', evidenceQuote: 'רישיון מלגזה בתוקף' },
        { name: 'נהיגה ג', evidenceQuote: '' },
      ],
      shifts: { value: 'לילה', quote: 'משמרות לילה' },
      summaryHe: 'מחסנאי ותיק.',
    } })
    const story = parseCandidateCardStory(aiProfile)
    expect(story?.mainRole).toBe('מחסנאי')
    expect(story?.licenses).toHaveLength(1)
    expect(story?.physicalWork).toBe('yes')
    expect(story?.shifts).toBe('לילה')
  })

  it('JSON פגום או ריק מחזיר null בלי לקרוס', () => {
    expect(parseCandidateCardStory(null)).toBeNull()
    expect(parseCandidateCardStory('not-json')).toBeNull()
    expect(parseCandidateCardStory('{}')).toBeNull()
  })
})

describe('candidateHistory', () => {
  it('מסמן נפל כלא־להציע־שוב ומתרגם סטטוס', () => {
    const history = candidateHistory([
      { id: '1', status: 'REJECTED', appliedAt: '2026-12-01', position: { title: 'מחסנאי', employer: { name: 'א' } } },
      { id: '2', status: 'PHONE_INTERVIEW', position: { title: 'מלקט', employer: null } },
    ])
    expect(history[0]).toMatchObject({ statusHe: 'לא התקבל', doNotReoffer: true })
    expect(history[1]).toMatchObject({ statusHe: 'ראיון טלפוני', doNotReoffer: false })
  })
})
