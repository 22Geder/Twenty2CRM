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

    expect(serialized).not.toContain('סלע לוגיסטיקה')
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
})
