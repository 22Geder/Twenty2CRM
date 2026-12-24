import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  getServerSession: vi.fn(),
  getGenerativeModel: vi.fn(),
  generateContent: vi.fn(),
  loadActiveEnrichedCrmPositions: vi.fn(),
  buildMetaCrmIntelligenceSnapshot: vi.fn(),
  getCrmRecruitmentMemoryAndCalendar: vi.fn(),
  syncRecentCrmSignalsToMetaCapi: vi.fn(),
  syncQualifiedCandidatesToMetaAudience: vi.fn(),
  prisma: {
    user: { findUnique: vi.fn() },
    position: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn() },
    candidate: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn() },
    employer: { findMany: vi.fn() },
    tag: { findMany: vi.fn() },
    interview: { findMany: vi.fn(), count: vi.fn() },
    application: { groupBy: vi.fn() },
    employerEmailHistory: { findMany: vi.fn() },
    activityLog: { create: vi.fn() },
  },
}))

vi.mock('next-auth', () => ({ getServerSession: mocks.getServerSession }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel = mocks.getGenerativeModel
  },
  FunctionDeclarationSchemaType: { OBJECT: 'object', STRING: 'string', NUMBER: 'number' },
}))
vi.mock('@/lib/crm-campaign-intelligence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/crm-campaign-intelligence')>()
  return {
    ...actual,
    loadActiveEnrichedCrmPositions: mocks.loadActiveEnrichedCrmPositions,
  }
})
vi.mock('@/lib/meta-crm-bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/meta-crm-bridge')>()
  return {
    ...actual,
    buildMetaCrmIntelligenceSnapshot: mocks.buildMetaCrmIntelligenceSnapshot,
    getCrmRecruitmentMemoryAndCalendar: mocks.getCrmRecruitmentMemoryAndCalendar,
    syncRecentCrmSignalsToMetaCapi: mocks.syncRecentCrmSignalsToMetaCapi,
    syncQualifiedCandidatesToMetaAudience: mocks.syncQualifiedCandidatesToMetaAudience,
  }
})

import { GET as getMuseBridge, POST as postMuseBridge } from '@/app/api/muse/bridge/route'
import { POST as postAvigdorChat } from '@/app/api/avigdor-chat/route'
import { MUSE_BRIDGE_LIMITS, museBridgeRateLimiter } from '@/lib/muse-crm-bridge'
import { clearMusePoolCache } from '@/lib/muse-candidate-pool'
import { analyzeRedactedTextWithMuseJson, resolveMuseBaseUrl } from '@/lib/muse-ai'

const VALID_MUSE_KEY = 'muse-bridge-test-key-9876543210'
const SECRET_CLIENT_BRAND = 'סלע לוגיסטיקה בע"מ'
const PRIVATE_CANDIDATE_NAME = 'ישראל ישראלי חסוי'
const PRIVATE_CANDIDATE_PHONE = '054-9998877'
const PRIVATE_CANDIDATE_EMAIL = 'candidate.secret@example.invalid'

let userCounter = 0

beforeEach(() => {
  vi.resetAllMocks()
  museBridgeRateLimiter.reset()
  clearMusePoolCache()
  vi.stubGlobal('fetch', mocks.fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})

  vi.stubEnv('MUSE_API_KEY', VALID_MUSE_KEY)
  vi.stubEnv('META_MODEL_API_KEY', '')
  vi.stubEnv('GEMINI_API_KEY', '')

  mocks.loadActiveEnrichedCrmPositions.mockResolvedValue({
    totalActivePositions: 2,
    knownEmployerNames: [SECRET_CLIENT_BRAND, 'סלע לוגיסטיקה'],
    domainSummary: [
      {
        domainKey: 'warehouse_logistics',
        labelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
        positionsCount: 2,
        totalOpenings: 6,
        topCities: ['אשדוד'],
      },
    ],
    positions: [
      {
        id: 'pos-1',
        title: `מחסנאי ממוחשב לסלע לוגיסטיקה באשדוד`,
        sanitizedTitle: `מחסנאי ממוחשב לסלע לוגיסטיקה באשדוד`,
        rawLocation: 'אשדוד',
        siteCities: ['אשדוד'],
        primaryCity: 'אשדוד',
        metaAnchorCity: 'אשדוד',
        shuttleCities: ['אשקלון'],
        macroRegion: 'שפלה ודרום-מרכז',
        nationwide: false,
        remote: false,
        locationSource: 'location_field',
        primaryDomain: 'warehouse_logistics',
        primaryDomainLabelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
        matchedDomains: ['warehouse_logistics'],
        recommendedRolePack: 'warehouse_forklift_logistics',
        detectedRolesHe: ['מחסנאי'],
        detectedSkillsHe: ['מחסן ממוחשב'],
        salaryRange: '48 ש"ח לשעה',
        hourlyMinIls: 48,
        hourlyMaxIls: 48,
        monthlyMinIls: null,
        monthlyMaxIls: null,
        workHours: '07:00-16:30',
        employmentType: 'משרה מלאה',
        benefits: 'ארוחות והסעות',
        transportation: 'הסעות מאשקלון',
        description: 'עבודה במחסן לוגיסטי מתקדם',
        requirements: 'חובה: ניסיון במחסן',
        openings: 4,
        priority: 3,
        applicationsCount: 1,
        hasRussianTranslation: false,
        internalEmployerDoNotPublish: SECRET_CLIENT_BRAND,
        searchFields: {
          title: 'מחסנאי ממוחשב',
          description: 'עבודה במחסן',
          requirements: 'ניסיון במחסן',
          location: 'אשדוד',
          keywords: 'מחסנאי',
          employerName: '',
          tagNames: ['מחסנאי'],
        },
      },
    ],
  })

  mocks.buildMetaCrmIntelligenceSnapshot.mockResolvedValue({
    generatedAt: '2026-12-21T12:00:00.000Z',
    metaConnected: true,
    metaError: 'INTERNAL_SECRET_GRAPH_ERROR_DO_NOT_LEAK',
    pixelId: '1945417373524378',
    adAccountId: 'act_304236620263233',
    crmSummary: {
      totalActivePositions: 2,
      totalOpenings: 6,
      domainsBreakdown: [
        {
          domainKey: 'warehouse_logistics',
          labelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
          positionsCount: 2,
          totalOpenings: 6,
          topCities: ['אשדוד'],
        },
      ],
      recent7dSignalsAvailable: { hired: 2, interviews: 5, inProcess: 8 },
    },
    metaSummary: {
      activeCampaignsCount: 3,
      activeAdsetsCount: 5,
      spendLast7dIls: 1450,
      conversationsLast7d: 58,
      avgCostPerConversationIls: 25,
      activeCampaigns: [{ id: '120001', name: 'מחסנאים מרכז', status: 'ACTIVE', effectiveStatus: 'ACTIVE' }],
    },
    alignment: {
      topUncoveredCrmClusters: [
        {
          hubCity: 'אשדוד',
          domainKey: 'warehouse_logistics',
          domainLabelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
          positionsCount: 2,
          totalOpenings: 6,
          recommendedRolePack: 'warehouse_forklift_logistics',
          recommendedAgeRange: '20–65',
          synthesizedSalary: '48 ש"ח לשעה',
          coveredCities: ['אשדוד', 'אשקלון'],
        },
      ],
      coveredCrmClustersCount: 1,
      uncoveredCrmClustersCount: 1,
    },
  })

  mocks.getCrmRecruitmentMemoryAndCalendar.mockResolvedValue({
    generatedAt: '2026-12-21T12:00:00.000Z',
    daysBack: 30,
    upcomingDays: 14,
    summary: {
      hiredCount: 1,
      inProcessCount: 1,
      interviewsCalendarCount: 1,
      droppedFromProcessCount: 0,
      metaScheduleSignalsCount: 2,
      metaSyncedCandidatesCount: 2,
    },
    byDomain: [
      {
        domainKey: 'warehouse_logistics',
        domainLabelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
        recommendedRolePack: 'warehouse_forklift_logistics',
        hiredCount: 1,
        inProcessCount: 1,
        interviewsCount: 1,
        droppedFromProcessCount: 0,
        samplePositions: [`מחסנאי בסלע לוגיסטיקה`],
      },
    ],
    hired: [
      {
        candidateId: 'cand-secret-1',
        name: PRIVATE_CANDIDATE_NAME,
        city: 'אשדוד',
        hiredAt: '2026-12-20T10:00:00.000Z',
        positionId: 'pos-1',
        positionTitle: 'מחסנאי בסלע לוגיסטיקה',
        positionLocation: 'אשדוד',
        domainKey: 'warehouse_logistics',
        domainLabelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
        recommendedRolePack: 'warehouse_forklift_logistics',
      },
    ],
    inProcess: [],
    droppedFromProcess: [],
    interviewsCalendar: [],
    metaSyncByCandidate: {},
  })

  mocks.syncRecentCrmSignalsToMetaCapi.mockResolvedValue({
    ok: true,
    sentEventsCount: 6,
    eventsReceivedByMeta: 6,
    breakdown: { hired: 1, interviews: 2, inProcess: 3, droppedAfterProcess: 0 },
  })

  mocks.syncQualifiedCandidatesToMetaAudience.mockResolvedValue({
    ok: true,
    audienceId: 'aud-123',
    audienceName: '22JOBS CRM — מועמדים איכותיים ומושמים (API)',
    uploadedCandidatesCount: 120,
    numReceivedByMeta: 120,
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('/api/muse/bridge security, privacy, and campaign sync', () => {
  it.each(['api_key', 'apikey', 'token', 'secret', 'authorization'])(
    'rejects credentials in query param "%s" with 400 before touching CRM data',
    async (param) => {
      const req = new NextRequest(`https://crm.example.test/api/muse/bridge?${param}=${VALID_MUSE_KEY}`, {
        headers: { Authorization: `Bearer ${VALID_MUSE_KEY}` },
      })
      const res = await getMuseBridge(req)
      expect(res.status).toBe(400)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toMatchObject({ code: 'UNSAFE_CREDENTIAL_TRANSPORT' })
      expect(mocks.loadActiveEnrichedCrmPositions).not.toHaveBeenCalled()
    }
  )

  it('returns 503 when MUSE_API_KEY is missing or too short', async () => {
    vi.stubEnv('MUSE_API_KEY', 'short-key')
    const req = new NextRequest('https://crm.example.test/api/muse/bridge', {
      headers: { Authorization: 'Bearer short-key' },
    })
    const res = await getMuseBridge(req)
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ code: 'MUSE_BRIDGE_UNCONFIGURED' })
    expect(mocks.loadActiveEnrichedCrmPositions).not.toHaveBeenCalled()
  })

  it('team key is recruitment only: no snapshot GET and no campaign sync', async () => {
    vi.stubEnv('MUSE_TEAM_API_KEY', 'muse-team-test-key-1234567890')
    const getRes = await getMuseBridge(new NextRequest('https://crm.example.test/api/muse/bridge', {
      headers: { Authorization: 'Bearer muse-team-test-key-1234567890' },
    }))
    expect(getRes.status).toBe(403)
    expect(await getRes.json()).toMatchObject({ code: 'TEAM_KEY_RECRUITMENT_ONLY' })
    const postRes = await postMuseBridge(new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: { Authorization: 'Bearer muse-team-test-key-1234567890', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_recent_capi_signals', daysBack: 7 }),
    }))
    expect(postRes.status).toBe(403)
    expect(await postRes.json()).toMatchObject({ code: 'TEAM_KEY_RECRUITMENT_ONLY' })
    expect(mocks.syncRecentCrmSignalsToMetaCapi).not.toHaveBeenCalled()
  })

  it.each([
    undefined,
    'Bearer wrong-secret-value-1234567890',
    `Basic ${VALID_MUSE_KEY}`,
  ])('rejects invalid authorization header (%s) with 401', async (authHeader) => {
    const req = new NextRequest('https://crm.example.test/api/muse/bridge', {
      headers: authHeader ? { Authorization: authHeader } : {},
    })
    const res = await getMuseBridge(req)
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(mocks.loadActiveEnrichedCrmPositions).not.toHaveBeenCalled()
  })

  it('returns live intelligence while scrubbing client names, candidate PII, and internal Meta errors', async () => {
    const req = new NextRequest('https://crm.example.test/api/muse/bridge?city=%D7%90%D7%A9%D7%93%D7%95%D7%93', {
      headers: { Authorization: `Bearer ${VALID_MUSE_KEY}` },
    })
    const res = await getMuseBridge(req)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')

    const payload = await res.json()
    const serialized = JSON.stringify(payload)

    expect(payload.ok).toBe(true)
    expect(payload.activeJobs).toEqual([
      {
        id: 'pos-1',
        title: expect.not.stringContaining('סלע לוגיסטיקה'),
        field: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
        city: 'אשדוד',
        openings: 4,
        active: true,
        closedAt: null,
        employerId: null,
        employerName: SECRET_CLIENT_BRAND,
      },
    ])
    expect(payload.clusters[0]).toMatchObject({
      city: 'אשדוד',
      field: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
      openings: 4,
      jobIds: ['pos-1'],
    })
    expect(payload.topUncoveredCrmClusters).toEqual([
      {
        city: 'אשדוד',
        field: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
        openings: 6,
        reason: 'no_active_campaign',
      },
    ])
    expect(payload.outcomes).toEqual({
      last7Days: { candidatesEntered: 0, interviews: 0, placements: 0 },
      last30Days: { candidatesEntered: 0, interviews: 0, placements: 0 },
    })
    expect(payload.outcomesByCampaign).toEqual([
      {
        campaignCode: null,
        campaignName: null,
        candidatesEntered: 0,
        qualified: 0,
        interviews: 0,
        placements: 0,
        periodDays: 30,
      },
    ])
    expect(payload.campaignGuardrails.whatsappDestinationDisplay).toBe('050-7358667')
    expect(payload.campaignGuardrails.defaultCityRadiusKm).toBe(15)
    expect(payload.campaignGuardrails.minTargetAudienceSize).toBe(60_000)
    expect(payload.snapshot.alignment.topUncoveredCrmClusters).toHaveLength(1)
    expect(payload.activePositions).toHaveLength(1)

    // שם המעסיק מופיע רק בשדה הפנימי employerName של activeJobs, לא בכותרות/תיאורים
    expect(payload.activeJobs[0].title).not.toContain('סלע לוגיסטיקה')
    expect(payload.activePositions[0].title).not.toContain('סלע לוגיסטיקה')
    expect(serialized).not.toContain(PRIVATE_CANDIDATE_NAME)
    expect(serialized).not.toContain('cand-secret-1')
    expect(serialized).not.toContain('INTERNAL_SECRET_GRAPH_ERROR_DO_NOT_LEAK')
  })

  it('enforces per-IP rate limiting with 429 and Retry-After', async () => {
    const makeReq = () =>
      new NextRequest('https://crm.example.test/api/muse/bridge', {
        headers: {
          Authorization: `Bearer ${VALID_MUSE_KEY}`,
          'x-forwarded-for': '203.0.113.55',
        },
      })

    for (let i = 0; i < MUSE_BRIDGE_LIMITS.requestsPerWindow; i++) {
      expect((await getMuseBridge(makeReq())).status).toBe(200)
    }

    const blocked = await getMuseBridge(makeReq())
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
    expect(await blocked.json()).toMatchObject({ code: 'MUSE_BRIDGE_RATE_LIMITED' })
  })

  it('triggers CAPI and Custom Audience sync actions via POST and rejects unknown actions', async () => {
    const capiReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'sync_recent_capi_signals', daysBack: 7 }),
    })
    const capiRes = await postMuseBridge(capiReq)
    expect(capiRes.status).toBe(200)
    expect(await capiRes.json()).toMatchObject({
      ok: true,
      action: 'sync_recent_capi_signals',
      sentEventsCount: 6,
    })

    const audReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'sync_custom_audience', maxCandidates: 500 }),
    })
    const audRes = await postMuseBridge(audReq)
    expect(audRes.status).toBe(200)
    expect(await audRes.json()).toMatchObject({
      ok: true,
      action: 'sync_custom_audience',
      uploadedCandidatesCount: 120,
    })

    const badReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'delete_everything' }),
    })
    expect((await postMuseBridge(badReq)).status).toBe(400)
  })

  it('documents evaluate_candidate_matches schema in GET capabilities and rejects unscoped pool requests', async () => {
    const getReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      headers: { Authorization: `Bearer ${VALID_MUSE_KEY}` },
    })
    const getRes = await getMuseBridge(getReq)
    expect(getRes.status).toBe(200)
    const getBody = await getRes.json()
    expect(getBody.capabilities.postActions).toContain('evaluate_candidate_matches')
    expect(getBody.capabilities.postActionSchemas.evaluate_candidate_matches).toMatchObject({
      privacyGuardrails: {
        defaultNameFormat: 'first_name_plus_last_initial',
        includeContactDefault: false,
        requireExplicitOwnerApprovalForContact: true,
        neverReturnsResumeOrDocuments: true,
      },
      poolModeRequest: {
        example: {
          action: 'evaluate_candidate_matches',
          city: 'אשדוד',
          domain: 'warehouse_logistics',
          limit: 50,
          includeContact: false,
        },
      },
    })

    const unscopedReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'evaluate_candidate_matches' }),
    })
    expect((await postMuseBridge(unscopedReq)).status).toBe(400)
  })

  it('evaluates Ashdod warehouse candidate pool with strict PII masking, flags, forklift/driving licenses, and score+freshness ranking', async () => {
    mocks.loadActiveEnrichedCrmPositions.mockResolvedValueOnce({
      totalActivePositions: 2,
      knownEmployerNames: [SECRET_CLIENT_BRAND, 'סלע לוגיסטיקה'],
      domainSummary: [],
      positions: [
        {
          id: 'job-forklift-ashdod',
          title: 'מחסנאי/ת רישיון מלגזה חובה לסלע לוגיסטיקה',
          sanitizedTitle: 'מחסנאי/ת רישיון מלגזה חובה לסלע לוגיסטיקה',
          rawLocation: 'אשדוד',
          siteCities: ['אשדוד'],
          primaryCity: 'אשדוד',
          metaAnchorCity: 'אשדוד',
          shuttleCities: ['אשקלון'],
          macroRegion: 'שפלה ודרום-מרכז',
          nationwide: false,
          remote: false,
          locationSource: 'location_field',
          primaryDomain: 'warehouse_logistics',
          primaryDomainLabelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
          matchedDomains: ['warehouse_logistics'],
          recommendedRolePack: 'warehouse_forklift_logistics',
          detectedRolesHe: ['מחסנאי', 'מלגזן'],
          detectedSkillsHe: ['רישיון מלגזה'],
          salaryRange: '50 ש"ח לשעה',
          hourlyMinIls: 50,
          hourlyMaxIls: 50,
          monthlyMinIls: null,
          monthlyMaxIls: null,
          workHours: 'משרה מלאה',
          employmentType: 'Full-time',
          benefits: null,
          transportation: 'הסעות מאשקלון',
          description: 'עבודה במחסן ממוחשב באשדוד',
          requirements: 'חובה: ניסיון במחסן; חובה: רישיון מלגזה',
          openings: 2,
          priority: 5,
          applicationsCount: 0,
          hasRussianTranslation: false,
          internalEmployerDoNotPublish: SECRET_CLIENT_BRAND,
          searchFields: {
            title: 'מחסנאי רישיון מלגזה',
            description: 'עבודה במחסן',
            requirements: 'רישיון מלגזה',
            location: 'אשדוד',
            keywords: 'מחסנאי, מלגזה',
            employerName: '',
            tagNames: ['מחסנאי'],
          },
        },
        {
          id: 'job-picker-ashdod',
          title: 'מלקט/ת ומחסנאי/ת באשדוד',
          sanitizedTitle: 'מלקט/ת ומחסנאי/ת באשדוד',
          rawLocation: 'אשדוד',
          siteCities: ['אשדוד'],
          primaryCity: 'אשדוד',
          metaAnchorCity: 'אשדוד',
          shuttleCities: [],
          macroRegion: 'שפלה ודרום-מרכז',
          nationwide: false,
          remote: false,
          locationSource: 'location_field',
          primaryDomain: 'warehouse_logistics',
          primaryDomainLabelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
          matchedDomains: ['warehouse_logistics'],
          recommendedRolePack: 'warehouse_forklift_logistics',
          detectedRolesHe: ['מלקט', 'מחסנאי'],
          detectedSkillsHe: ['מסופון'],
          salaryRange: '46 ש"ח לשעה',
          hourlyMinIls: 46,
          hourlyMaxIls: 46,
          monthlyMinIls: null,
          monthlyMaxIls: null,
          workHours: 'משרה מלאה',
          employmentType: 'Full-time',
          benefits: null,
          transportation: null,
          description: 'ליקוט הזמנות עם מסופון במחסן באשדוד',
          requirements: 'חובה: ניסיון בליקוט או מחסן',
          openings: 3,
          priority: 4,
          applicationsCount: 0,
          hasRussianTranslation: false,
          internalEmployerDoNotPublish: SECRET_CLIENT_BRAND,
          searchFields: {
            title: 'מלקט ומחסנאי',
            description: 'ליקוט הזמנות',
            requirements: 'ניסיון בליקוט',
            location: 'אשדוד',
            keywords: 'ליקוט',
            employerName: '',
            tagNames: ['מלקט'],
          },
        },
      ],
    })

    const sharedPositionsDb = [
      {
        id: 'job-forklift-ashdod',
        title: 'מחסנאי/ת רישיון מלגזה חובה לסלע לוגיסטיקה',
        location: 'אשדוד',
        description: 'עבודה במחסן ממוחשב באשדוד',
        requirements: 'חובה: ניסיון במחסן\nחובה: רישיון מלגזה',
        salaryRange: '50 ש"ח לשעה',
        employmentType: 'Full-time',
        workHours: 'משרה מלאה',
        benefits: null,
        transportation: 'הסעות מאשקלון',
        keywords: '["מסופון"]',
        openings: 2,
        priority: 5,
        contactName: null,
        active: true,
        closedAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        employerId: 'emp-sela',
        employer: { id: 'emp-sela', name: SECRET_CLIENT_BRAND, email: 'hr@sela.invalid' },
        tags: [{ id: 't1', name: 'מחסנאי', color: '#000' }],
      },
      {
        id: 'job-picker-ashdod',
        title: 'מלקט/ת ומחסנאי/ת באשדוד',
        location: 'אשדוד',
        description: 'ליקוט הזמנות עם מסופון במחסן באשדוד',
        requirements: 'חובה: ניסיון בליקוט או מחסנאות',
        salaryRange: '46 ש"ח לשעה',
        employmentType: 'Full-time',
        workHours: 'משרה מלאה',
        benefits: null,
        transportation: null,
        keywords: '["מסופון"]',
        openings: 3,
        priority: 4,
        contactName: null,
        active: true,
        closedAt: null,
        createdAt: new Date('2026-12-05T00:00:00.000Z'),
        employerId: 'emp-other',
        employer: { id: 'emp-other', name: 'לוגיסטיקה דרום בע"מ', email: 'hr@south.invalid' },
        tags: [{ id: 't2', name: 'ליקוט', color: '#000' }],
      },
    ]

    const candidateRowsDb = [
      {
        id: 'cand-ashdod-top',
        name: 'דוד אלמוג',
        city: 'אשדוד',
        phone: '052-1112233',
        alternatePhone: null,
        currentTitle: 'מחסנאי ומלגזן',
        currentCompany: null,
        yearsOfExperience: 4,
        skills: 'מסופון, מלגזת היגש, ליקוט',
        resume:
          'מגורים: אשדוד\n2022 - 2026: מחסנאי ומלגזן במחסן לוגיסטי, 4 שנות ניסיון במחסן וליקוט עם מסופון.\nבעל רישיון מלגזה בתוקף + מלגזת היגש, רישיון נהיגה B. SECRET_RAW_CV_MARKER_1',
        notes: null,
        manualSummary: null,
        unsubscribed: false,
        unsubscribedAt: null,
        hiredAt: null,
        employmentStatus: null,
        inProcessPositionId: null,
        inProcessAt: null,
        interviewDate: null,
        source: 'WHATSAPP',
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
        lastWhatsAppSentAt: new Date('2026-12-21T16:00:00.000Z'),
        tags: [{ id: 't1', name: 'מחסנאי', color: '#000' }],
        applications: [],
        interviews: [],
        whatsAppLogs: [],
        communications: [],
        candidateNotes: [],
      },
      {
        id: 'cand-ganyavne-dropped',
        name: 'אבי ביטון',
        city: 'גן יבנה',
        phone: '054-3334455',
        alternatePhone: null,
        currentTitle: 'מלקט ומחסנאי',
        currentCompany: null,
        yearsOfExperience: 2,
        skills: 'ליקוט, מסופון',
        resume:
          'עיר: גן יבנה\nשנתיים ניסיון כמלקט ומחסנאי עם מסופון. אין רישיון מלגזה. רישיון C1 עד 12 טון. SECRET_RAW_CV_MARKER_2',
        notes: 'ניסינו לחייג פעמיים - לא ענה',
        manualSummary: null,
        unsubscribed: false,
        unsubscribedAt: null,
        hiredAt: null,
        employmentStatus: 'REJECTED',
        inProcessPositionId: null,
        inProcessAt: new Date('2026-10-01T10:00:00.000Z'),
        interviewDate: null,
        source: null,
        createdAt: new Date('2026-10-01T08:00:00.000Z'),
        lastWhatsAppSentAt: new Date('2026-11-15T12:00:00.000Z'),
        tags: [],
        applications: [
          {
            id: 'app-old-1',
            positionId: 'job-Old',
            status: 'REJECTED',
            appliedAt: new Date('2026-10-02T00:00:00.000Z'),
            updatedAt: new Date('2026-10-10T00:00:00.000Z'),
            position: { employerId: 'emp-unrelated' },
          },
        ],
        interviews: [],
        whatsAppLogs: [],
        communications: [],
        candidateNotes: [],
      },
      {
        id: 'cand-ashkelon-unsub',
        name: 'שמעון חדד',
        city: 'אשקלון',
        phone: '050-6667788',
        alternatePhone: null,
        currentTitle: 'מחסנאי',
        currentCompany: null,
        yearsOfExperience: 5,
        skills: 'מחסנאות, רישיון מלגזה, מסופון',
        resume:
          'מגורים: אשקלון\n5 שנות ניסיון כמחסנאי וליקוט עם מסופון, בעל רישיון מלגזה.',
        notes: null,
        manualSummary: null,
        unsubscribed: true,
        unsubscribedAt: new Date('2026-12-10T00:00:00.000Z'),
        hiredAt: null,
        employmentStatus: null,
        inProcessPositionId: null,
        inProcessAt: null,
        interviewDate: null,
        source: null,
        createdAt: new Date('2026-12-01T08:00:00.000Z'),
        lastWhatsAppSentAt: null,
        tags: [],
        applications: [],
        interviews: [],
        whatsAppLogs: [],
        communications: [],
        candidateNotes: [],
      },
      {
        id: 'cand-hired-excluded',
        name: 'משה לוי',
        city: 'אשדוד',
        phone: '053-9990001',
        alternatePhone: null,
        currentTitle: 'מחסנאי',
        currentCompany: null,
        yearsOfExperience: 6,
        skills: 'מחסנאות, רישיון מלגזה',
        resume: 'מחסנאי באשדוד 6 שנות ניסיון רישיון מלגזה',
        notes: null,
        manualSummary: null,
        unsubscribed: false,
        unsubscribedAt: null,
        hiredAt: new Date('2026-12-15T00:00:00.000Z'),
        employmentStatus: 'EMPLOYED',
        inProcessPositionId: null,
        inProcessAt: null,
        interviewDate: null,
        source: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        lastWhatsAppSentAt: null,
        tags: [],
        applications: [],
        interviews: [],
        whatsAppLogs: [],
        communications: [],
        candidateNotes: [],
      },
      {
        id: 'cand-inprocess-excluded',
        name: 'רועי כהן',
        city: 'בני דרום',
        phone: '053-9990002',
        alternatePhone: null,
        currentTitle: 'מלגזן',
        currentCompany: null,
        yearsOfExperience: 3,
        skills: 'מלגזן, רישיון מלגזה',
        resume: 'מגורים: בני דרום. מלגזן עם רישיון מלגזה.',
        notes: null,
        manualSummary: null,
        unsubscribed: false,
        unsubscribedAt: null,
        hiredAt: null,
        employmentStatus: 'IN_PROCESS',
        inProcessPositionId: 'other-active-pos',
        inProcessAt: new Date('2026-12-19T00:00:00.000Z'),
        interviewDate: null,
        source: null,
        createdAt: new Date('2026-12-18T00:00:00.000Z'),
        lastWhatsAppSentAt: null,
        tags: [],
        applications: [],
        interviews: [],
        whatsAppLogs: [],
        communications: [],
        candidateNotes: [],
      },
    ]

    mocks.prisma.position.findMany.mockResolvedValue(sharedPositionsDb)
    mocks.prisma.candidate.findMany.mockResolvedValue(candidateRowsDb)
    mocks.prisma.employerEmailHistory.findMany.mockResolvedValue([
      {
        candidateId: 'cand-ganyavne-dropped',
        positionId: 'job-picker-ashdod',
        employerId: 'emp-other',
        sentAt: new Date('2026-11-20T10:00:00.000Z'),
      },
    ])
    mocks.prisma.activityLog.create.mockResolvedValue({ id: 'audit-1' })

    const defaultReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'evaluate_candidate_matches',
        city: 'אשדוד',
        domain: 'warehouse_logistics',
        limit: 50,
        includeContact: false,
      }),
    })

    const defaultRes = await postMuseBridge(defaultReq)
    expect(defaultRes.status).toBe(200)
    const defaultBody = await defaultRes.json()
    const rawJson = JSON.stringify(defaultBody)

    expect(defaultBody.ok).toBe(true)
    expect(defaultBody.mode).toBe('pool')
    expect(defaultBody.openJobsCount).toBe(2)
    expect(defaultBody.totalOpenings).toBe(5)
    expect(defaultBody.excludedCounts).toEqual({
      placed: 1,
      inActiveProcess: 1,
      unsubscribed: 0,
    })

    expect(rawJson).not.toContain('אלמוג')
    expect(rawJson).not.toContain('ביטון')
    expect(rawJson).not.toContain('חדד')
    expect(rawJson).not.toContain('052-1112233')
    expect(rawJson).not.toContain('0521112233')
    expect(rawJson).not.toContain('054-3334455')
    expect(rawJson).not.toContain('050-6667788')
    expect(rawJson).not.toContain('SECRET_RAW_CV_MARKER')
    expect(rawJson).not.toContain('סלע לוגיסטיקה')
    expect(rawJson).not.toContain('לוגיסטיקה דרום')

    expect(defaultBody.candidates).toHaveLength(3)
    const [first, second, third] = defaultBody.candidates

    expect(first).toMatchObject({
      candidateId: 'cand-ashdod-top',
      name: 'דוד א.',
      maskedName: 'דוד א.',
      city: 'אשדוד',
      distanceToTargetCityKm: 0,
      inPriorityBelt: true,
      domain: 'warehouse_logistics',
      lastRole: 'מחסנאי ומלגזן',
      warehouseExperienceYears: 4,
      forkliftLicense: {
        status: 'yes',
        hasLicense: true,
        types: ['היגש'],
        summaryHe: 'כן (היגש)',
      },
      drivingLicense: {
        status: 'yes',
        hasLicense: true,
        categories: ['B'],
        summaryHe: 'כן (B)',
      },
      crmStatus: 'חדש',
      crmStatusCode: 'new',
      phoneMasked: '****2233',
      phone: null,
      whatsappPhone972: null,
      flags: {
        alreadySentToJob: false,
        alreadyInProcessWithEmployer: false,
        didNotAnswerPreviously: false,
        requestedUnsubscribe: false,
      },
    })
    expect(first.matchingJobs.length).toBeGreaterThanOrEqual(2)
    expect(first.matchingJobs[0].reasons.length).toBeGreaterThan(0)

    expect(second).toMatchObject({
      candidateId: 'cand-ganyavne-dropped',
      name: 'אבי ב.',
      city: 'גן יבנה',
      inPriorityBelt: true,
      warehouseExperienceYears: 2,
      forkliftLicense: {
        status: 'no',
        hasLicense: false,
      },
      drivingLicense: {
        status: 'yes',
        categories: ['C1'],
      },
      crmStatus: 'נפל',
      crmStatusCode: 'dropped',
      lastContactAt: '2026-11-20T10:00:00.000Z',
      flags: {
        alreadySentToJob: true,
        sentJobIds: ['job-picker-ashdod'],
        alreadyInProcessWithEmployer: true,
        didNotAnswerPreviously: true,
        requestedUnsubscribe: false,
      },
    })
    expect(second.distanceToTargetCityKm).toBeGreaterThan(0)
    expect(second.distanceToTargetCityKm).toBeLessThan(12)
    expect(second.matchingJobs.map((j: { jobId: string }) => j.jobId)).toEqual(['job-picker-ashdod'])

    expect(third).toMatchObject({
      candidateId: 'cand-ashkelon-unsub',
      name: 'שמעון ח.',
      city: 'אשקלון',
      inPriorityBelt: true,
      flags: {
        requestedUnsubscribe: true,
      },
      phone: null,
    })

    mocks.loadActiveEnrichedCrmPositions.mockResolvedValueOnce({
      totalActivePositions: 1,
      knownEmployerNames: [SECRET_CLIENT_BRAND],
      domainSummary: [],
      positions: [
        {
          id: 'job-picker-ashdod',
          title: 'מלקט/ת ומחסנאי/ת באשדוד',
          sanitizedTitle: 'מלקט/ת ומחסנאי/ת באשדוד',
          rawLocation: 'אשדוד',
          siteCities: ['אשדוד'],
          primaryCity: 'אשדוד',
          metaAnchorCity: 'אשדוד',
          shuttleCities: [],
          macroRegion: 'שפלה ודרום-מרכז',
          nationwide: false,
          remote: false,
          locationSource: 'location_field',
          primaryDomain: 'warehouse_logistics',
          primaryDomainLabelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
          matchedDomains: ['warehouse_logistics'],
          recommendedRolePack: 'warehouse_forklift_logistics',
          detectedRolesHe: ['מלקט', 'מחסנאי'],
          detectedSkillsHe: ['מסופון'],
          salaryRange: '46 ש"ח לשעה',
          hourlyMinIls: 46,
          hourlyMaxIls: 46,
          monthlyMinIls: null,
          monthlyMaxIls: null,
          workHours: 'משרה מלאה',
          employmentType: 'Full-time',
          benefits: null,
          transportation: null,
          description: 'ליקוט הזמנות עם מסופון במחסן באשדוד',
          requirements: 'חובה: ניסיון בליקוט או מחסן',
          openings: 3,
          priority: 4,
          applicationsCount: 0,
          hasRussianTranslation: false,
          internalEmployerDoNotPublish: SECRET_CLIENT_BRAND,
          searchFields: {
            title: 'מלקט ומחסנאי',
            description: 'ליקוט הזמנות',
            requirements: 'ניסיון בליקוט',
            location: 'אשדוד',
            keywords: 'ליקוט',
            employerName: '',
            tagNames: ['מלקט'],
          },
        },
      ],
    })

    const contactReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'evaluate_candidate_matches',
        city: 'אשדוד',
        domain: 'warehouse_logistics',
        limit: 50,
        includeContact: true,
        contactCandidateIds: ['cand-ashdod-top', 'cand-ashkelon-unsub'],
      }),
    })

    const contactRes = await postMuseBridge(contactReq)
    expect(contactRes.status).toBe(200)
    const contactBody = await contactRes.json()

    const davidContact = contactBody.candidates.find(
      (c: { candidateId: string }) => c.candidateId === 'cand-ashdod-top'
    )
    expect(davidContact).toMatchObject({
      phone: '052-1112233',
      whatsappPhone972: '972521112233',
    })

    const unsubContact = contactBody.candidates.find(
      (c: { candidateId: string }) => c.candidateId === 'cand-ashkelon-unsub'
    )
    expect(unsubContact.phone).toBeNull()
    expect(unsubContact.whatsappPhone972).toBeNull()
    expect(JSON.stringify(contactBody)).not.toContain('050-6667788')
    expect(JSON.stringify(contactBody)).not.toContain('SECRET_RAW_CV_MARKER')
    expect(mocks.prisma.activityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'MUSE_BRIDGE_CONTACT_REVEAL',
        }),
      })
    )
  })

  it('sorts equal-score candidates by candidateId, excludes distant cities, and honors includeActiveOrHired override', async () => {
    mocks.prisma.position.findMany.mockResolvedValue([
      {
        id: 'pos-1',
        title: 'מחסנאי ממוחשב באשדוד',
        location: 'אשדוד',
        description: 'עבודה במחסן לוגיסטי מתקדם',
        requirements: 'חובה: ניסיון במחסנאות',
        salaryRange: '48 ש"ח לשעה',
        employmentType: 'משרה מלאה',
        workHours: '07:00-16:30',
        benefits: null,
        transportation: null,
        keywords: null,
        openings: 4,
        priority: 3,
        contactName: null,
        active: true,
        closedAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        employerId: 'emp-1',
        employer: { id: 'emp-1', name: SECRET_CLIENT_BRAND, email: 'hr@secret.invalid' },
        tags: [],
      },
    ])
    mocks.prisma.employerEmailHistory.findMany.mockResolvedValue([])

    const makeWarehouseCandidate = (overrides: Record<string, unknown>) => ({
      id: 'cand-base',
      name: 'ירון סויסה',
      city: 'אשדוד',
      phone: '050-1234567',
      alternatePhone: null,
      currentTitle: 'מחסנאי',
      currentCompany: null,
      yearsOfExperience: 3,
      skills: 'מחסנאות',
      resume: 'מגורים: אשדוד. 3 שנות ניסיון כמחסנאי.',
      notes: null,
      manualSummary: null,
      unsubscribed: false,
      unsubscribedAt: null,
      hiredAt: null,
      employmentStatus: null,
      inProcessPositionId: null,
      inProcessAt: null,
      interviewDate: null,
      source: null,
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      lastWhatsAppSentAt: null,
      tags: [],
      applications: [],
      interviews: [],
      whatsAppLogs: [],
      communications: [],
      candidateNotes: [],
      ...overrides,
    })

    mocks.prisma.candidate.findMany.mockResolvedValue([
      makeWarehouseCandidate({
        id: 'cand-older-contact',
        name: 'אורי זגורי',
        lastWhatsAppSentAt: new Date('2026-11-10T10:00:00.000Z'),
      }),
      makeWarehouseCandidate({
        id: 'cand-fresher-contact',
        name: 'בנימין פרץ',
        lastWhatsAppSentAt: new Date('2026-12-21T10:00:00.000Z'),
      }),
      makeWarehouseCandidate({
        id: 'cand-kiryat-malachi',
        name: 'גדי אוחיון',
        city: 'קריית מלאכי',
        resume: 'מגורים: קריית מלאכי. 3 שנות ניסיון כמחסנאי.',
      }),
      makeWarehouseCandidate({
        id: 'cand-haifa-far',
        name: 'דני מחיפה',
        city: 'חיפה',
        resume: 'מגורים: חיפה. 5 שנות ניסיון כמחסנאי.',
      }),
      makeWarehouseCandidate({
        id: 'cand-in-process-override',
        name: 'הראל מזרחי',
        employmentStatus: 'IN_PROCESS',
        inProcessPositionId: 'other-job',
      }),
    ])

    const res = await postMuseBridge(
      new NextRequest('https://crm.example.test/api/muse/bridge', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${VALID_MUSE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'evaluate_candidate_matches',
          city: 'אשדוד',
          domain: 'warehouse_logistics',
          includeActiveOrHired: true,
        }),
      })
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    const ids = body.candidates.map((c: { candidateId: string }) => c.candidateId)

    expect(ids).not.toContain('cand-haifa-far')
    expect(ids).toContain('cand-kiryat-malachi')
    expect(ids).toContain('cand-in-process-override')
    expect(ids.indexOf('cand-fresher-contact')).toBeLessThan(ids.indexOf('cand-older-contact'))
  })
})

describe('Muse Spark inside TWENTY2CRM (avigdor-chat + muse-ai)', () => {
  function setupAuthenticatedRecruiter() {
    const id = `muse-recruiter-${++userCounter}`
    const user = {
      id,
      name: 'מגייס בדיקה',
      email: 'recruiter@example.invalid',
      role: 'RECRUITER',
      active: true,
      lockedAt: null,
    }
    mocks.getServerSession.mockResolvedValue({ user: { id, role: 'RECRUITER' } })
    mocks.prisma.user.findUnique.mockResolvedValue(user)
  }

  it('runs Avigdor multi-turn tool-calling directly on Muse Spark without requiring GEMINI_API_KEY', async () => {
    setupAuthenticatedRecruiter()
    vi.stubEnv('META_MODEL_API_KEY', 'meta-muse-spark-test-key')
    vi.stubEnv('GEMINI_API_KEY', '')

    mocks.fetch
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_meta_1',
                      type: 'function',
                      function: {
                        name: 'get_meta_campaigns_alignment',
                        arguments: '{}',
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: 'באשדוד יש אשכול מחסנאים עם 6 תקנים פתוחים שעדיין לא מכוסה בקמפיינים ב-Meta.',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

    const req = new NextRequest('http://avigdor.test/api/avigdor-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'איפה חסר לנו כיסוי בקמפיינים ממומנים?' }),
    })

    const res = await postAvigdorChat(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.tools).toEqual(['get_meta_campaigns_alignment'])
    expect(body.reply).toContain('באשדוד')
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(mocks.getGenerativeModel).not.toHaveBeenCalled()
  })

  it('falls back seamlessly to Gemini when Muse returns an upstream error and GEMINI_API_KEY is available', async () => {
    setupAuthenticatedRecruiter()
    vi.stubEnv('META_MODEL_API_KEY', 'meta-muse-spark-test-key')
    vi.stubEnv('GEMINI_API_KEY', 'gemini-backup-test-key')

    mocks.fetch.mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
    mocks.getGenerativeModel.mockReturnValue({
      generateContent: mocks.generateContent.mockResolvedValueOnce({
        response: {
          functionCalls: () => undefined,
          text: () => 'תשובה מגיבוי Gemini',
        },
      }),
    })

    const req = new NextRequest('http://avigdor.test/api/avigdor-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'מה המצב?' }),
    })

    const res = await postAvigdorChat(req)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ reply: 'תשובה מגיבוי Gemini', tools: [] })
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.generateContent).toHaveBeenCalledTimes(1)
  })

  it('redacts candidate PII before sending structured prompts to Muse and enforces HTTPS base URL', async () => {
    vi.stubEnv('META_MODEL_API_KEY', 'meta-muse-spark-test-key')
    mocks.fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"summary":"ניסיון במחסן"}' } }],
        }),
        { status: 200 }
      )
    )

    const result = await analyzeRedactedTextWithMuseJson(
      `מועמד: ${PRIVATE_CANDIDATE_NAME}, טלפון ${PRIVATE_CANDIDATE_PHONE}, מייל ${PRIVATE_CANDIDATE_EMAIL}`,
      { knownIdentifiers: [PRIVATE_CANDIDATE_NAME] }
    )
    expect(result).toEqual({ summary: 'ניסיון במחסן' })

    const sentBody = String(mocks.fetch.mock.calls[0][1]?.body)
    expect(sentBody).not.toContain(PRIVATE_CANDIDATE_NAME)
    expect(sentBody).not.toContain(PRIVATE_CANDIDATE_PHONE)
    expect(sentBody).not.toContain(PRIVATE_CANDIDATE_EMAIL)

    vi.stubEnv('META_MODEL_BASE_URL', 'http://insecure.example.test/v1')
    expect(() => resolveMuseBaseUrl()).toThrow(/HTTPS/)
  })

  describe('pool paging, sorting and filters', () => {
    const job = {
      id: 'pos-p', title: 'מחסנאי באשדוד', location: 'אשדוד', description: 'עבודה במחסן', requirements: 'ניסיון במחסן',
      salaryRange: null, employmentType: null, workHours: null, benefits: null, transportation: null, keywords: null,
      openings: 2, priority: 1, contactName: null, active: true, closedAt: null, createdAt: new Date('2026-01-01'),
      employerId: 'emp-p', employer: { id: 'emp-p', name: SECRET_CLIENT_BRAND, email: 'x@y.invalid' }, tags: [],
    }
    const make = (i: number, overrides: Record<string, unknown> = {}) => ({
      id: `p${String(i).padStart(3, '0')}`, name: `שם${i} משפחה`, city: 'אשדוד', phone: `05000000${String(i).padStart(2, '0')}`,
      alternatePhone: null, currentTitle: 'מחסנאי', currentCompany: null, yearsOfExperience: 2, skills: null,
      resume: 'ניסיון כמחסנאי במחסן', notes: null, manualSummary: null, unsubscribed: false, unsubscribedAt: null,
      hiredAt: null, employmentStatus: null, inProcessPositionId: null, inProcessAt: null, interviewDate: null,
      source: null, createdAt: new Date(Date.UTC(2026, 0, i + 1)), lastWhatsAppSentAt: null, tags: [],
      applications: [], interviews: [], whatsAppLogs: [], communications: [], candidateNotes: [], ...overrides,
    })

    beforeEach(() => {
      const enriched = {
        id: 'pos-p', title: job.title, sanitizedTitle: job.title, primaryCity: 'אשדוד', siteCities: ['אשדוד'],
        shuttleCities: [], macroRegion: 'שפלה ודרום-מרכז', nationwide: false, remote: false, openings: 2, priority: 1,
        applicationsCount: 0, primaryDomain: 'warehouse_logistics', matchedDomains: ['warehouse_logistics'],
        searchFields: { title: job.title, description: '', requirements: '', location: 'אשדוד', keywords: '', employerName: '', tagNames: [] },
      }
      mocks.loadActiveEnrichedCrmPositions.mockResolvedValue({ positions: [enriched], knownEmployerNames: [SECRET_CLIENT_BRAND], totalActivePositions: 1, domainSummary: [] })
      mocks.prisma.position.findMany.mockResolvedValue([job])
      mocks.prisma.employerEmailHistory.findMany.mockResolvedValue([])
      mocks.prisma.candidate.findMany.mockResolvedValue([
        make(1), make(2, { resume: 'ניסיון כמחסנאי, יש רישיון מלגזה' }), make(3, { city: 'חיפה' }),
        make(4, { city: 'גן יבנה' }), make(5, { employmentStatus: 'REJECTED' }), make(6),
      ])
    })

    const call = async (body: Record<string, unknown>) => {
      const res = await postMuseBridge(new NextRequest('https://crm.example.test/api/muse/bridge', {
        method: 'POST',
        headers: { Authorization: `Bearer ${VALID_MUSE_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'evaluate_candidate_matches', city: 'אשדוד', ...body }),
      }))
      return { status: res.status, body: await res.json() }
    }
    const ids = (body: { candidates: Array<{ candidateId: string }> }) => body.candidates.map(c => c.candidateId)

    it('pages with offset/limit up to 500 without overlap and reports totals', async () => {
      const first = (await call({ limit: 2 })).body
      const second = (await call({ limit: 2, offset: 2 })).body
      const last = (await call({ limit: 500, offset: 4 })).body
      expect(first).toMatchObject({ totalMatchedCandidates: 5, hasMore: true, nextOffset: 2, returnedCandidates: 2 })
      expect(second.hasMore).toBe(true)
      expect(last).toMatchObject({ hasMore: false, nextOffset: null, returnedCandidates: 1 })
      expect(new Set([...ids(first), ...ids(second), ...ids(last)]).size).toBe(5)
      expect((await call({ limit: 501 })).status).toBe(400)
      expect((await call({ onlyCity: true, city: undefined, domain: 'warehouse_logistics' })).status).toBe(400)
    })

    it('sorts by entry date newest first and applies city/status/licence/date filters', async () => {
      expect(ids((await call({ sortBy: 'enteredAt' })).body)).toEqual(['p006', 'p005', 'p004', 'p002', 'p001'])
      expect(ids((await call({ onlyCity: true })).body)).not.toContain('p004')
      expect(ids((await call({ onlyNew: true })).body)).not.toContain('p005')
      expect(ids((await call({ status: 'נפל' })).body)).toEqual(['p005'])
      expect(ids((await call({ forkliftLicense: true })).body)).toEqual(['p002'])
      expect(ids((await call({ enteredFrom: '2026-01-06', sortBy: 'enteredAt' })).body)).toEqual(['p006', 'p005'])
      expect(ids((await call({ enteredTo: '2026-01-02', sortBy: 'enteredAt' })).body)).toEqual(['p001'])
    })

    it('returns full contact details on includeContact=true, narrowed by ids when given', async () => {
      mocks.prisma.candidate.findMany.mockResolvedValue([
        make(1, { name: 'דנה סלע', email: 'dana@example.com' }),
        make(2, { email: 'no-email-1@twenty2jobs.local' }),
        make(3, { unsubscribed: true, email: 'gone@example.com' }),
      ])
      const masked = (await call({})).body.candidates
      expect(masked.every((c: { phone: string | null; email: string | null; fullName: string | null }) => !c.phone && !c.email && !c.fullName)).toBe(true)
      expect(masked[0].emailMasked).toBe('d***@example.com')

      const full = Object.fromEntries((await call({ includeContact: true })).body.candidates.map((c: { candidateId: string }) => [c.candidateId, c]))
      expect(full.p001).toMatchObject({ fullName: 'דנה סלע', name: 'דנה סלע', phone: '0500000001', whatsappPhone972: '972500000001', email: 'dana@example.com' })
      expect(full.p002).toMatchObject({ phone: '0500000002', email: null })
      expect(full.p003).toMatchObject({ fullName: null, phone: null, email: null })

      const one = (await call({ includeContact: true, contactCandidateIds: ['p002'] })).body
      expect(one.candidates.filter((c: { phone: string | null }) => c.phone).map((c: { candidateId: string }) => c.candidateId)).toEqual(['p002'])
    })
  })
})
