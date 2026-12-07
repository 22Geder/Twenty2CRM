import { describe, expect, it } from 'vitest'
import {
  classifyPositionCampaignDomains,
  clusterSmartCrmPositions,
  enrichCrmPosition,
  filterAndRankEnrichedPositions,
  parseSmartCampaignQuery,
  resolvePositionSmartGeography,
  resolveRecommendedAgeRangeForRole,
  sanitizeEmployerNamesFromText,
  type RawCrmPositionInput,
} from '../crm-campaign-intelligence'

function makePos(overrides: Partial<RawCrmPositionInput> & { id: string; title: string }): RawCrmPositionInput {
  return {
    active: true,
    closedAt: null,
    description: '',
    requirements: '',
    location: '',
    salaryRange: null,
    workHours: null,
    benefits: null,
    transportation: null,
    openings: 1,
    priority: 0,
    employer: { name: 'סלע לוגיסטיקה' },
    ...overrides,
  }
}

describe('crm-campaign-intelligence — סיווג תחומים, מיקום חכם וקיבוץ אשכולות קמפיין 15 ק"מ', () => {
  it('מזהה ומפריד במדויק בין מחסנאים, מכירות, שירות לקוחות, נהגים ומוסכים', () => {
    expect(
      classifyPositionCampaignDomains(makePos({ id: '1', title: 'מלגזן היגש למרלו"ג ממוחשב' })).primaryDomain
    ).toBe('warehouse_logistics')
    expect(
      classifyPositionCampaignDomains(makePos({ id: '2', title: 'מלקט/ת סחורה עם מסופון' })).primaryDomain
    ).toBe('warehouse_logistics')
    expect(
      classifyPositionCampaignDomains(makePos({ id: '3', title: 'נציג/ת מכירות רכב לאולם תצוגה' })).primaryDomain
    ).toBe('sales')
    expect(
      classifyPositionCampaignDomains(makePos({ id: '4', title: 'נציג/ת שירות לקוחות טלפוני למוקד' })).primaryDomain
    ).toBe('customer_service')
    expect(
      classifyPositionCampaignDomains(makePos({ id: '5', title: 'נהג/ת חלוקה עד 12 טון' })).primaryDomain
    ).toBe('drivers_distribution')
    expect(
      classifyPositionCampaignDomains(makePos({ id: '6', title: 'יועץ שירות במוסך מרכזי' })).primaryDomain
    ).toBe('automotive_technical')
  })

  it('מזהה לבד איפה כל משרה נמצאת — כולל מושבים, פארקי תעשייה, כותרת וערי איסוף הסעות', () => {
    const bneiDarom = resolvePositionSmartGeography(
      makePos({
        id: 'geo-1',
        title: 'מחסנאי ממוחשב',
        location: 'בני דרום',
        transportation: 'הסעות מ: אשקלון, קריית מלאכי',
      })
    )
    expect(bneiDarom.primaryCity).toBe('בני דרום')
    expect(bneiDarom.metaAnchorCity).toBe('אשדוד')
    expect(bneiDarom.shuttleCities).toEqual(expect.arrayContaining(['אשקלון', 'קריית מלאכי']))
    expect(bneiDarom.macroRegion).toBe('שפלה ודרום-מרכז')

    const airportCity = resolvePositionSmartGeography(
      makePos({
        id: 'geo-2',
        title: 'נציג/ת בק אופיס',
        location: 'אירפורט סיטי',
      })
    )
    expect(airportCity.metaAnchorCity).toBe('לוד')

    const fromTitleOnly = resolvePositionSmartGeography(
      makePos({
        id: 'geo-3',
        title: 'דרוש/ה נציג/ת תמיכה טכנית - קריית גת',
        location: '',
      })
    )
    expect(fromTitleOnly.primaryCity).toBe('קריית גת')
    expect(fromTitleOnly.locationSource).toBe('title_or_description')
  })

  it('מפרק שאילתות טבעיות של הבעלים ("תיקח את כל המחסנאים בדרום", "כל המשרות של המכירות")', () => {
    const q1 = parseSmartCampaignQuery('תיקח את כל המשרות של המחסנאים בדרום')
    expect(q1.targetDomain).toBe('warehouse_logistics')
    expect(q1.targetRegion).toBe('דרום ונגב')

    const q2 = parseSmartCampaignQuery('כל המכירות באשדוד')
    expect(q2.targetDomain).toBe('sales')
    expect(q2.targetCities).toContain('אשדוד')

    const q3 = parseSmartCampaignQuery('כל המשרות של השירות')
    expect(q3.targetDomain).toBe('customer_service')
  })

  it('מקבץ משרות קרובות (עד 15 ק"מ) לאשכול קמפיין מאוחד אחד, מסכם שכר אמיתי ומנקה שמות מעסיקים (כלל 10)', () => {
    const rawList: RawCrmPositionInput[] = [
      makePos({
        id: 'w-1',
        title: 'מחסנאי ממוחשב לסלע לוגיסטיקה',
        location: 'אשדוד',
        salaryRange: '42-48 ש"ח לשעה + בונוסים',
        workHours: "ימים א'-ה' 08:00-17:00",
        transportation: 'הסעות מ: אשקלון, גן יבנה',
        openings: 5,
        employer: { name: 'סלע לוגיסטיקה' },
      }),
      makePos({
        id: 'w-2',
        title: 'מלגזן היגש',
        location: 'בני דרום',
        salaryRange: '50-55 ₪ לשעה',
        openings: 4,
        employer: { name: 'סלע לוגיסטיקה' },
      }),
      makePos({
        id: 'w-3',
        title: 'מלקט סחורה',
        location: 'גן יבנה',
        salaryRange: '44 ש"ח לשעה',
        openings: 3,
        employer: { name: 'פריזבי' },
      }),
      makePos({
        id: 'w-4',
        title: 'מחסנאי קבלה והפצה',
        location: 'אלון הגליל',
        salaryRange: '45 ש"ח לשעה',
        openings: 2,
        employer: { name: 'סלע לוגיסטיקה' },
      }),
      makePos({
        id: 's-1',
        title: 'יועץ מכירות רכב לפריזבי',
        location: 'אשדוד',
        salaryRange: '10,000-15,000 ₪',
        openings: 3,
        employer: { name: 'פריזבי' },
      }),
    ]

    const knownBrands = ['סלע לוגיסטיקה', 'פריזבי']
    const enriched = rawList.map((p) => enrichCrmPosition(p, knownBrands))

    const clustered = clusterSmartCrmPositions(enriched, {
      query: 'כל המחסנאים',
      clusterRadiusKm: 15,
      knownEmployerNames: knownBrands,
    })

    // חייב לקחת רק את 4 משרות המחסן (לא את משרת המכירות s-1!)
    expect(clustered.totalMatchedPositions).toBe(4)
    expect(clustered.totalMatchedOpenings).toBe(14)

    // אשדוד + בני דרום + גן יבנה מאוחדים לאשכול אחד סביב אשדוד (12 תקנים), ואלון הגליל באשכול נפרד בצפון (2 תקנים)
    expect(clustered.clusters).toHaveLength(2)
    const ashdodCluster = clustered.clusters[0]
    expect(ashdodCluster.hubCity).toBe('אשדוד')
    expect(ashdodCluster.positionsCount).toBe(3)
    expect(ashdodCluster.totalOpenings).toBe(12)
    expect(ashdodCluster.recommendedRolePack).toBe('warehouse_forklift_logistics')
    expect(ashdodCluster.synthesizedSalary).toBe('42–55 ₪ לשעה')
    expect(ashdodCluster.shuttlePickupCities).toEqual(expect.arrayContaining(['אשקלון', 'גן יבנה']))

    // וידוא כלל 10: אף שם מעסיק לא דולף ל-readyPostBlueprint או ל-readyReelBlueprint!
    const blueprintJson = JSON.stringify({
      post: ashdodCluster.readyPostBlueprint,
      reel: ashdodCluster.readyReelBlueprint,
    })
    expect(blueprintJson).not.toContain('סלע לוגיסטיקה')
    expect(blueprintJson).not.toContain('פריזבי')

    // בדיקת חיפוש לפי עיר הסעות (מועמד באשקלון מקבל גם משרה בבני דרום/אשדוד שיש לה הסעה מאשקלון!)
    const ashkelonMatches = filterAndRankEnrichedPositions(enriched, {
      query: 'מחסנאי',
      city: 'אשקלון',
      radiusKm: 15,
    })
    expect(ashkelonMatches.map((m) => m.position.id)).toContain('w-1')
  })

  it('מנקה שמות לקוחות בצורה בטוחה ב-sanitizeEmployerNamesFromText', () => {
    const cleaned = sanitizeEmployerNamesFromText(
      'דרוש מלגזן למרלו"ג של סלע לוגיסטיקה באזור אשדוד',
      ['סלע לוגיסטיקה']
    )
    expect(cleaned).not.toContain('סלע')
    expect(cleaned).toContain('חברה מובילה')
  })

  it('מתאים אוטומטית טווח גילאים מדויק לכל סוג משרה ב-resolveRecommendedAgeRangeForRole', () => {
    expect(resolveRecommendedAgeRangeForRole({ domainKey: 'warehouse_logistics', title: 'מלגזן היגש' })).toMatchObject({
      ageMin: 21,
      ageMax: 50,
    })
    expect(resolveRecommendedAgeRangeForRole({ domainKey: 'sales', title: 'נציג מכירות רכב' })).toMatchObject({
      ageMin: 21,
      ageMax: 45,
    })
    expect(resolveRecommendedAgeRangeForRole({ domainKey: 'customer_service', title: 'נציג שירות לקוחות' })).toMatchObject({
      ageMin: 20,
      ageMax: 45,
    })
    expect(resolveRecommendedAgeRangeForRole({ domainKey: 'drivers_distribution', title: 'נהג משאית מעל 12 טון' })).toMatchObject({
      ageMin: 23,
      ageMax: 55,
    })
    expect(resolveRecommendedAgeRangeForRole({ domainKey: 'banking', title: 'טלר בבנק' })).toMatchObject({
      ageMin: 22,
      ageMax: 55,
    })
    expect(resolveRecommendedAgeRangeForRole({ domainKey: 'warehouse_logistics', title: 'מנהל מחסן' })).toMatchObject({
      ageMin: 24,
      ageMax: 55,
    })
  })
})
