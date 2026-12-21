import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import twilio from 'twilio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  loadActiveEnrichedCrmPositions: vi.fn(),
  buildMetaCrmIntelligenceSnapshot: vi.fn(),
  getCrmRecruitmentMemoryAndCalendar: vi.fn(),
  syncRecentCrmSignalsToMetaCapi: vi.fn(),
  syncQualifiedCandidatesToMetaAudience: vi.fn(),
  sendCrmConversionSignalToMeta: vi.fn(),
  prisma: {
    candidate: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    position: {
      findMany: vi.fn(),
    },
    tag: {
      upsert: vi.fn(),
    },
    document: {
      create: vi.fn(),
    },
    candidateUpdate: {
      create: vi.fn(),
    },
    activityLog: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    whatsAppWebAuthState: {
      findUnique: vi.fn(),
    },
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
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
    sendCrmConversionSignalToMeta: mocks.sendCrmConversionSignalToMeta,
  }
})

import { GET as getMetaWebhook, POST as postMetaWebhook } from '@/app/api/whatsapp-cloud/webhook/route'
import { POST as postTwilioWebhook } from '@/app/api/whatsapp-webhook/route'
import { GET as getMuseBridge, POST as postMuseBridge } from '@/app/api/muse/bridge/route'
import { clearWhatsAppIngestCacheForTest } from '@/lib/whatsapp-cloud-ingest'
import { museBridgeRateLimiter } from '@/lib/muse-crm-bridge'

const VERIFY_TOKEN = 'wa-verify-token-22jobs-test'
const APP_SECRET = 'meta-app-secret-for-unit-tests-only'
const WA_ACCESS_TOKEN = 'wa-cloud-access-token-test'
const TWILIO_SID = 'AC00000000000000000000000000000000'
const TWILIO_TOKEN = 'twilio-auth-token-for-unit-tests'
const MUSE_KEY = 'muse-bridge-test-key-9876543210'
const CANDIDATE_UUID = '11111111-2222-4333-8444-555555555555'
const POSITION_UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

function signMetaPayload(rawBody: string): string {
  const hex = crypto.createHmac('sha256', APP_SECRET).update(rawBody, 'utf8').digest('hex')
  return `sha256=${hex}`
}

beforeEach(() => {
  vi.resetAllMocks()
  clearWhatsAppIngestCacheForTest()
  museBridgeRateLimiter.reset()
  vi.stubGlobal('fetch', mocks.fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})

  vi.stubEnv('WHATSAPP_WEBHOOK_VERIFY_TOKEN', VERIFY_TOKEN)
  vi.stubEnv('WHATSAPP_APP_SECRET', APP_SECRET)
  vi.stubEnv('WHATSAPP_ACCESS_TOKEN', WA_ACCESS_TOKEN)
  vi.stubEnv('TWILIO_ACCOUNT_SID', TWILIO_SID)
  vi.stubEnv('TWILIO_AUTH_TOKEN', TWILIO_TOKEN)
  vi.stubEnv('MUSE_API_KEY', MUSE_KEY)
  vi.stubEnv('UPLOADS_PATH', path.join(os.tmpdir(), `t22-wa-uploads-${process.pid}`))

  mocks.prisma.activityLog.findFirst.mockResolvedValue(null)
  mocks.prisma.activityLog.findMany.mockResolvedValue([])
  mocks.prisma.activityLog.create.mockResolvedValue({ id: 'log-1' })
  mocks.prisma.whatsAppWebAuthState.findUnique.mockResolvedValue({
    value: JSON.stringify({ status: 'connected' }),
  })
  mocks.prisma.tag.upsert.mockImplementation(async ({ where }: { where: { name: string } }) => ({
    id: `tag-${where.name}`,
  }))
  mocks.prisma.candidate.findFirst.mockResolvedValue(null)
  mocks.prisma.candidate.create.mockResolvedValue({ id: CANDIDATE_UUID })
  mocks.prisma.candidate.update.mockResolvedValue({ id: CANDIDATE_UUID })
  mocks.prisma.candidate.updateMany.mockResolvedValue({ count: 1 })
  mocks.prisma.document.create.mockResolvedValue({ id: 'doc-1' })
  mocks.prisma.candidateUpdate.create.mockResolvedValue({ id: 'upd-1' })
  mocks.sendCrmConversionSignalToMeta.mockResolvedValue({ ok: true, eventName: 'Lead' })

  mocks.loadActiveEnrichedCrmPositions.mockResolvedValue({
    totalActivePositions: 1,
    knownEmployerNames: ['סלע לוגיסטיקה'],
    domainSummary: [],
    positions: [
      {
        id: POSITION_UUID,
        title: 'מחסנאי ממוחשב לסלע לוגיסטיקה',
        sanitizedTitle: 'מחסנאי ממוחשב לסלע לוגיסטיקה',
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
        detectedRolesHe: ['מחסנאי'],
        detectedSkillsHe: ['ליקוט'],
        salaryRange: '48 ש"ח לשעה',
        hourlyMinIls: 48,
        hourlyMaxIls: 48,
        monthlyMinIls: null,
        monthlyMaxIls: null,
        workHours: 'משרה מלאה',
        employmentType: 'Full-time',
        benefits: null,
        transportation: null,
        description: 'עבודה במחסן',
        requirements: 'ניסיון במחסן',
        openings: 5,
        priority: 4,
        applicationsCount: 0,
        hasRussianTranslation: false,
        internalEmployerDoNotPublish: 'סלע לוגיסטיקה',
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
    generatedAt: '2026-12-21T20:00:00.000Z',
    metaConnected: true,
    pixelId: '1945417373524378',
    adAccountId: 'act_304236620263233',
    crmSummary: {
      totalActivePositions: 1,
      totalOpenings: 5,
      domainsBreakdown: [],
      recent7dSignalsAvailable: { hired: 1, interviews: 2, inProcess: 3 },
    },
    metaSummary: {
      activeCampaignsCount: 1,
      activeAdsetsCount: 1,
      spendLast7dIls: 500,
      conversationsLast7d: 20,
      avgCostPerConversationIls: 25,
      activeCampaigns: [],
    },
    alignment: {
      topUncoveredCrmClusters: [],
      coveredCrmClustersCount: 1,
      uncoveredCrmClustersCount: 0,
    },
  })

  mocks.getCrmRecruitmentMemoryAndCalendar.mockResolvedValue({
    generatedAt: '2026-12-21T20:00:00.000Z',
    daysBack: 30,
    upcomingDays: 14,
    summary: {
      hiredCount: 0,
      inProcessCount: 0,
      interviewsCalendarCount: 0,
      droppedFromProcessCount: 0,
      metaScheduleSignalsCount: 0,
      metaSyncedCandidatesCount: 0,
    },
    byDomain: [],
    hired: [],
    inProcess: [],
    droppedFromProcess: [],
    interviewsCalendar: [],
    metaSyncByCandidate: {},
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('Meta WhatsApp Business Cloud API Webhook (/api/whatsapp-cloud/webhook)', () => {
  it('verifies GET challenge only with exact WHATSAPP_WEBHOOK_VERIFY_TOKEN', async () => {
    const okReq = new NextRequest(
      `https://crm.example.test/api/whatsapp-cloud/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=challenge_9988`
    )
    const okRes = await getMetaWebhook(okReq)
    expect(okRes.status).toBe(200)
    expect(await okRes.text()).toBe('challenge_9988')

    const badReq = new NextRequest(
      'https://crm.example.test/api/whatsapp-cloud/webhook?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=challenge_9988'
    )
    expect((await getMetaWebhook(badReq)).status).toBe(403)
  })

  it('rejects unsigned or tampered POST payloads with 401 before touching DB', async () => {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [] })
    const tamperedReq = new NextRequest('https://crm.example.test/api/whatsapp-cloud/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': 'sha256=' + '0'.repeat(64),
      },
      body: raw,
    })
    const res = await postMetaWebhook(tamperedReq)
    expect(res.status).toBe(401)
    expect(mocks.prisma.candidate.create).not.toHaveBeenCalled()
  })

  it('ingests candidate CV document + Meta CTWA Ad referral, blocks SSRF hosts, triggers CAPI Lead, and deduplicates retries', async () => {
    const cvText = 'שם מלא: דניאל כהן\nעיר מגורים: אשדוד\ndaniel.k@example.com\nניסיון 4 שנים כמחסנאי וליקוט WMS'
    mocks.fetch
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=media_123',
            mime_type: 'text/plain',
            file_size: cvText.length,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from(cvText, 'utf8'), {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        })
      )

    const webhookPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                contacts: [{ wa_id: '972524445566', profile: { name: 'דניאל כהן' } }],
                messages: [
                  {
                    id: 'wamid.HBgMOTcyNTI0NDQ1NTY2FQIAEhggMTIzNA==',
                    from: '972524445566',
                    type: 'document',
                    document: {
                      id: 'media_123',
                      filename: 'daniel_cv.txt',
                      mime_type: 'text/plain',
                      caption: 'מצורף קורות חיים למשרת מחסנאי באשדוד',
                    },
                    referral: {
                      source_type: 'ad',
                      source_id: '12028877665544',
                      headline: 'דרושים מחסנאים באשדוד - 48 ש"ח לשעה',
                      ctwa_clid: 'ctwa_click_abc123',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    }

    const raw = JSON.stringify(webhookPayload)
    const sig = signMetaPayload(raw)

    const req1 = new NextRequest('https://crm.example.test/api/whatsapp-cloud/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
      body: raw,
    })
    const res1 = await postMetaWebhook(req1)
    expect(res1.status).toBe(200)
    expect(await res1.json()).toEqual({ ok: true, processed: 1, ingested: 1 })

    expect(mocks.prisma.candidate.create).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.candidate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'דניאל כהן',
          phone: '0524445566',
          email: 'daniel.k@example.com',
          city: 'אשדוד',
          source: 'WHATSAPP_CTWA_AD:12028877665544',
          resume: expect.stringContaining('ניסיון 4 שנים כמחסנאי'),
        }),
      })
    )
    expect(mocks.prisma.document.create).toHaveBeenCalledTimes(1)
    expect(mocks.sendCrmConversionSignalToMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: 'NEW_LEAD',
        candidateId: CANDIDATE_UUID,
        phone: '0524445566',
        city: 'אשדוד',
      })
    )

    // ניסיון חוזר עם אותו wamid נחסם באידמפוטנטיות ולא יוצר כפילות
    const req2 = new NextRequest('https://crm.example.test/api/whatsapp-cloud/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig },
      body: raw,
    })
    const res2 = await postMetaWebhook(req2)
    expect(await res2.json()).toEqual({ ok: true, processed: 1, ingested: 0 })
    expect(mocks.prisma.candidate.create).toHaveBeenCalledTimes(1)
  })

  it('blocks SSRF when media metadata points to an untrusted host', async () => {
    mocks.fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          url: 'https://evil-attacker.example.com/steal-token',
          mime_type: 'text/plain',
          file_size: 100,
        }),
        { status: 200 }
      )
    )

    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: '972501112233', profile: { name: 'מועמד' } }],
                messages: [
                  {
                    id: 'wamid.ssrf_test_1',
                    from: '972501112233',
                    type: 'document',
                    document: { id: 'media_evil', filename: 'cv.txt' },
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    const raw = JSON.stringify(payload)
    const req = new NextRequest('https://crm.example.test/api/whatsapp-cloud/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signMetaPayload(raw) },
      body: raw,
    })
    const res = await postMetaWebhook(req)
    expect(res.status).toBe(200)
    // הקריאה השנייה ל-evil-attacker לעולם לא מתבצעת!
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
})

describe('Twilio WhatsApp Business API Webhook (/api/whatsapp-webhook)', () => {
  it('validates X-Twilio-Signature and processes both ad-referred leads and "0" unsubscribes', async () => {
    const webhookUrl = 'https://crm.example.test/api/whatsapp-webhook'
    const params = {
      From: 'whatsapp:+972547778899',
      ProfileName: 'רונית לוי',
      Body: 'שלום, אני גרה באשדוד והגעתי מהמודעה למחסן',
      MessageSid: 'SM9988776655',
      ReferralSourceId: '120299001122',
      ReferralHeadline: 'מחסנאים באשדוד',
      ReferralCtwaClid: 'ctwa_twilio_1',
    }
    const validSig = twilio.getExpectedTwilioSignature(TWILIO_TOKEN, webhookUrl, params)

    const req = new NextRequest(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': validSig,
      },
      body: new URLSearchParams(params).toString(),
    })

    const res = await postTwilioWebhook(req)
    expect(res.status).toBe(200)
    expect(mocks.prisma.candidate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'רונית לוי',
          phone: '0547778899',
          city: 'אשדוד',
          source: 'WHATSAPP_CTWA_AD:120299001122',
        }),
      })
    )

    // בדיקת הסרה ("0")
    const unsubParams = {
      From: 'whatsapp:+972547778899',
      Body: '0',
      MessageSid: 'SM_UNSUB_1',
    }
    const unsubSig = twilio.getExpectedTwilioSignature(TWILIO_TOKEN, webhookUrl, unsubParams)
    const unsubReq = new NextRequest(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': unsubSig,
      },
      body: new URLSearchParams(unsubParams).toString(),
    })
    const unsubRes = await postTwilioWebhook(unsubReq)
    expect(unsubRes.status).toBe(200)
    expect(await unsubRes.text()).toContain('הוסרת מרשימת התפוצה')
    expect(mocks.prisma.candidate.updateMany).toHaveBeenCalledTimes(1)

    // בדיקה שלילית: הזכרת עיר של המשרה בלבד ("מהמודעה למחסן באשדוד") אינה ממציאה עיר מגורים למועמד!
    mocks.prisma.candidate.create.mockClear()
    const jobCityOnlyParams = {
      From: 'whatsapp:+972521239876',
      ProfileName: 'אורן כהן',
      Body: 'שלום, הגעתי מהמודעה למחסן באשדוד',
      MessageSid: 'SM_NO_FALSE_CITY_1',
    }
    const jobCityOnlySig = twilio.getExpectedTwilioSignature(TWILIO_TOKEN, webhookUrl, jobCityOnlyParams)
    const jobCityOnlyReq = new NextRequest(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': jobCityOnlySig,
      },
      body: new URLSearchParams(jobCityOnlyParams).toString(),
    })
    await postTwilioWebhook(jobCityOnlyReq)
    expect(mocks.prisma.candidate.create).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.candidate.create.mock.calls[0][0].data).not.toHaveProperty('city')
  })
})

describe('Upgraded /api/muse/bridge v2 (Attribution, Urgent Positions, Ingest & Evidence Matching)', () => {
  it('exposes closed-loop WhatsApp attribution per Ad ID and urgent positions without PII or client names', async () => {
    mocks.prisma.activityLog.findMany.mockResolvedValue([
      {
        createdAt: new Date('2026-12-21T18:00:00.000Z'),
        metadata: JSON.stringify({
          candidateId: CANDIDATE_UUID,
          adId: '12028877665544',
          headline: 'מחסנאים לסלע לוגיסטיקה באשדוד',
          hasResume: true,
        }),
      },
    ])
    mocks.prisma.candidate.findMany.mockResolvedValue([
      {
        id: CANDIDATE_UUID,
        hiredAt: new Date('2026-12-21T19:30:00.000Z'),
        employmentStatus: 'EMPLOYED',
        inProcessPositionId: POSITION_UUID,
        inProcessAt: new Date('2026-12-21T18:30:00.000Z'),
        interviewDate: new Date('2026-12-21T19:00:00.000Z'),
        _count: { interviews: 1 },
      },
    ])

    const req = new NextRequest('https://crm.example.test/api/muse/bridge', {
      headers: { Authorization: `Bearer ${MUSE_KEY}` },
    })
    const res = await getMuseBridge(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    const rawText = JSON.stringify(body)

    expect(body.capabilities.version).toBe('2.0')
    expect(body.urgentPositions).toHaveLength(1)
    expect(body.whatsappAttribution.totals).toEqual({
      leads: 1,
      withResume: 1,
      fromPaidAds: 1,
      inProcess: 1,
      interviews: 1,
      hired: 1,
    })
    expect(body.whatsappAttribution.byAd[0]).toMatchObject({
      adId: '12028877665544',
      leadsCount: 1,
      resumesCount: 1,
      inProcessCount: 1,
      interviewsCount: 1,
      hiredCount: 1,
    })
    expect(rawText).not.toContain('סלע לוגיסטיקה')
  })

  it('supports ingest_whatsapp_lead and evaluate_candidate_matches via POST /api/muse/bridge', async () => {
    const cvBase64 = Buffer.from('שם: יوسي מזרחי\nמגורים: אשדוד\nניסיון כמחסנאי וליקוט במחסן', 'utf8').toString('base64')

    const ingestReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'ingest_whatsapp_lead',
        messageId: 'muse_ingest_1',
        phone: '050-8887766',
        name: 'יוסי מזרחי',
        adReferral: { adId: '1202555666', headline: 'מחסנאים אשדוד' },
        resumeFile: { fileName: 'yossi_cv.txt', mimeType: 'text/plain', contentBase64: cvBase64 },
      }),
    })
    const ingestRes = await postMuseBridge(ingestReq)
    expect(ingestRes.status).toBe(200)
    expect(await ingestRes.json()).toMatchObject({
      ok: true,
      action: 'ingested',
      candidateId: CANDIDATE_UUID,
      city: 'אשדוד',
      attributedAdId: '1202555666',
    })

    // בדיקת evaluate_candidate_matches מול מנוע ההתאמה הדטרמיניסטי של המערכת
    mocks.prisma.candidate.findUnique.mockResolvedValue({
      id: CANDIDATE_UUID,
      name: 'יוסי מזרחי',
      city: 'אשדוד',
      currentTitle: 'מחסנאי',
      currentCompany: null,
      resume: 'ניסיון 3 שנים כמחסנאי וליקוט במחסן באשדוד',
      skills: 'מחסנאי, ליקוט',
      yearsOfExperience: 3,
      phone: '0508887766',
      email: null,
      alternatePhone: null,
      rating: null,
      createdAt: new Date('2026-12-21T10:00:00.000Z'),
      resumeUrl: null,
      tags: [{ id: 't1', name: 'מחסנאי', color: '#000' }],
      applications: [],
    })
    mocks.prisma.position.findMany.mockResolvedValue([
      {
        id: POSITION_UUID,
        title: 'מחסנאי לסלע לוגיסטיקה',
        location: 'אשדוד',
        description: 'עבודה במחסן לוגיסטי',
        requirements: 'חובה: ניסיון במחסן',
        salaryRange: '48 ש"ח לשעה',
        employmentType: 'Full-time',
        workHours: null,
        benefits: null,
        transportation: null,
        keywords: null,
        openings: 3,
        contactName: null,
        active: true,
        closedAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        employerId: 'emp-secret',
        employer: { id: 'emp-secret', name: 'סלע לוגיסטיקה', email: 'hr@sela.invalid' },
        tags: [{ id: 't1', name: 'מחסנאי', color: '#000' }],
      },
    ])

    const matchReq = new NextRequest('https://crm.example.test/api/muse/bridge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${MUSE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'evaluate_candidate_matches',
        candidateId: CANDIDATE_UUID,
        limit: 5,
      }),
    })
    const matchRes = await postMuseBridge(matchReq)
    expect(matchRes.status).toBe(200)
    const matchBody = await matchRes.json()
    expect(matchBody.ok).toBe(true)
    expect(matchBody.matches).toHaveLength(1)
    expect(matchBody.matches[0].score).toBeGreaterThan(0)
    expect(JSON.stringify(matchBody)).not.toContain('סלע לוגיסטיקה')
    expect(JSON.stringify(matchBody)).not.toContain('0508887766')
  })
})
