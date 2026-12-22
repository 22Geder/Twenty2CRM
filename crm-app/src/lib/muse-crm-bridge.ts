import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from './prisma'
import {
  CRM_CAMPAIGN_DOMAINS,
  clusterSmartCrmPositions,
  filterAndRankEnrichedPositions,
  loadActiveEnrichedCrmPositions,
  sanitizeEmployerNamesFromText,
  type CrmCampaignDomainKey,
  type EnrichedCrmPosition,
} from './crm-campaign-intelligence'
import { getDistanceKm } from './israel-distance'
import { normalizeLocalityComplete } from './israel-locations-complete'
import {
  META_AD_ACCOUNT_ID,
  META_PIXEL_ID,
  buildMetaCrmIntelligenceSnapshot,
  getCrmRecruitmentMemoryAndCalendar,
  syncQualifiedCandidatesToMetaAudience,
  syncRecentCrmSignalsToMetaCapi,
} from './meta-crm-bridge'
import {
  getCandidateMatchScan,
  matchingPositionSelect,
  matchingTagsFromEvidence,
} from './matching-api'
import {
  compareEvidenceMatches,
  evaluatePreparedMatch,
  isSuggestedMatch,
  prepareMatchingCandidate,
  prepareMatchingPosition,
  type EvidenceMatch,
  type PreparedMatchingCandidate,
} from './matching-engine'
import {
  getMatchingConcept,
  matchingEvidenceContext,
  normalizeMatchingText,
} from './matching-text'
import { maskPhone, normalizeMobileForWhatsApp } from './recontact-whatsapp'
import {
  WHATSAPP_MAX_MEDIA_BYTES,
  getWhatsAppCampaignAttributionSummary,
  ingestWhatsAppCandidateLead,
} from './whatsapp-cloud-ingest'

export const MUSE_BRIDGE_LIMITS = {
  minApiKeyLength: 16,
  rateWindowMs: 60_000,
  requestsPerWindow: 30,
  maxTrackedClients: 1_000,
  maxPositionsLimit: 1_000,
  defaultPositionsLimit: 500,
  maxDaysBack: 90,
  defaultDaysBack: 30,
} as const

export const MUSE_CAMPAIGN_GUARDRAILS = {
  adAccountId: META_AD_ACCOUNT_ID,
  pageId: '477831478746778',
  pixelId: META_PIXEL_ID,
  whatsappDestinationDisplay: '050-7358667',
  whatsappDestination972: '972507358667',
  campaignObjective: 'OUTCOME_LEADS',
  defaultCityRadiusKm: 15,
  minTargetAudienceSize: 60_000,
  flexibleSpecRequiredGroups: 2,
  minGroup1ProfessionalInterests: 15,
  forbiddenInterestIds: ['6003125893549', '6003286929969'],
  allowedCreativePalettes: ['blue-white-orange', 'red', 'red-white-blue'],
  creativeCanvas: '1080x1350 white background',
  newEntitiesMustStartPaused: true,
  neverExposeEmployerOrClientNames: true,
  requireHumanApprovalBeforeLiveWrites: true,
} as const

const FORBIDDEN_QUERY_PARAM_KEYS = new Set([
  'api_key',
  'apikey',
  'api-key',
  'key',
  'token',
  'access_token',
  'secret',
  'authorization',
  'auth',
  'password',
])

const DOMAIN_KEYS = CRM_CAMPAIGN_DOMAINS.map((d) => d.key) as [
  CrmCampaignDomainKey,
  ...CrmCampaignDomainKey[],
]

export const museBridgeGetQuerySchema = z.object({
  domain: z.enum(DOMAIN_KEYS).optional(),
  city: z.string().trim().max(80).optional(),
  search: z.string().trim().max(120).optional(),
  includePositions: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v !== 'false'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MUSE_BRIDGE_LIMITS.maxPositionsLimit)
    .optional()
    .default(MUSE_BRIDGE_LIMITS.defaultPositionsLimit),
  daysBack: z.coerce
    .number()
    .int()
    .min(1)
    .max(MUSE_BRIDGE_LIMITS.maxDaysBack)
    .optional()
    .default(MUSE_BRIDGE_LIMITS.defaultDaysBack),
})

export const MUSE_BRIDGE_CAPABILITIES = {
  version: '2.0',
  schemaVersion: '2.1',
  getQueryFilters: ['domain', 'city', 'search', 'includePositions', 'limit', 'daysBack'],
  postActions: [
    'sync_recent_capi_signals',
    'sync_custom_audience',
    'ingest_whatsapp_lead',
    'evaluate_candidate_matches',
  ],
  postActionSchemas: {
    evaluate_candidate_matches: {
      descriptionHe:
        'התאמת מועמדים קיימים במאגר למשרות פתוחות לפי עיר/תחום/משרות (או בדיקת מועמד בודד לפי candidateId) דרך מנוע הראיות המשותף, ללא חשיפת קו"ח/מסמכים/שמות מעסיקים.',
      privacyGuardrails: {
        defaultNameFormat: 'first_name_plus_last_initial',
        defaultPhoneFormat: 'masked_last4',
        includeContactDefault: false,
        requireExplicitOwnerApprovalForContact: true,
        neverReturnsResumeOrDocuments: true,
        neverExposesEmployerNames: true,
        neverSendsMessagesAutomatically: true,
      },
      poolModeRequest: {
        required: ['action'],
        atLeastOneScopeOf: ['city', 'domain', 'search', 'jobIds'],
        properties: {
          action: { type: 'string', const: 'evaluate_candidate_matches' },
          city: { type: 'string', example: 'אשדוד', description: 'עיר יעד למשרות פתוחות ולהעדפת קרבה' },
          domain: {
            type: 'string',
            enum: DOMAIN_KEYS,
            example: 'warehouse_logistics',
            description: 'תחום משרות בקטלוג הקמפיינים והגיוס',
          },
          search: { type: 'string', description: 'סינון טקסט חופשי אופציונלי על המשרות הפתוחות' },
          jobIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'רשימת מזהי משרות פתוחות ספציפיות (אופציונלי)',
          },
          radiusKm: {
            type: 'integer',
            minimum: 1,
            maximum: 50,
            default: 20,
            description: 'רדיוס אווירי מקסימלי בק"מ להתאמת מועמדים סביב מיקומי המשרה',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 100,
            default: 50,
            description: 'מספר מועמדים מרבי להחזרה (ברירת מחדל במצב מאגר: 50)',
          },
          includeContact: {
            type: 'boolean',
            default: false,
            description: 'חשיפת טלפון מלא רק כש-true ורק לאחר אישור מפורש של אבירן בצ׳אט',
          },
          includeInProcess: {
            type: 'boolean',
            default: false,
            description: 'האם לכלול גם מועמדים שנמצאים כרגע בתהליך פעיל אצל מעסיק אחר',
          },
          includeHired: {
            type: 'boolean',
            default: false,
            description: 'האם לכלול גם מועמדים שכבר הושמו',
          },
          includeActiveOrHired: {
            type: 'boolean',
            default: false,
            description: 'קיצור להכללת מועמדים שהושמו או בתהליך פעיל',
          },
          excludeUnsubscribed: {
            type: 'boolean',
            default: false,
            description: 'סינון מלא של מועמדים שביקשו הסרה (בברירת מחדל מסומנים בדגל requestedUnsubscribe ולעולם לא נחשף טלפון מלא שלהם)',
          },
        },
        example: {
          action: 'evaluate_candidate_matches',
          city: 'אשדוד',
          domain: 'warehouse_logistics',
          limit: 50,
          includeContact: false,
        },
      },
      singleCandidateModeRequest: {
        required: ['action', 'candidateId'],
        properties: {
          action: { type: 'string', const: 'evaluate_candidate_matches' },
          candidateId: { type: 'string', format: 'uuid' },
          limit: { type: 'integer', minimum: 1, maximum: 50, default: 5 },
        },
      },
      poolCandidateResponseFields: [
        'candidateId',
        'name',
        'maskedName',
        'city',
        'distanceToTargetCityKm',
        'estimatedTravelMinutes',
        'distanceSummaryHe',
        'inPriorityBelt',
        'domain',
        'domainLabelHe',
        'lastRole',
        'detectedRolesHe',
        'warehouseExperienceYears',
        'totalExperienceYears',
        'forkliftLicense',
        'drivingLicense',
        'crmStatus',
        'crmStatusCode',
        'enteredAt',
        'lastContactAt',
        'matchScore',
        'bestMatchStatus',
        'matchingJobs',
        'flags',
        'phoneMasked',
        'phone',
        'whatsappPhone972',
      ],
    },
    sync_recent_capi_signals: {
      required: ['action'],
      properties: {
        action: { type: 'string', const: 'sync_recent_capi_signals' },
        daysBack: { type: 'integer', minimum: 1, maximum: 7, default: 7 },
        testEventCode: { type: 'string' },
      },
    },
    sync_custom_audience: {
      required: ['action'],
      properties: {
        action: { type: 'string', const: 'sync_custom_audience' },
        audienceName: { type: 'string' },
        maxCandidates: { type: 'integer', minimum: 20, maximum: 5000, default: 1500 },
      },
    },
    ingest_whatsapp_lead: {
      required: ['action', 'phone'],
      properties: {
        action: { type: 'string', const: 'ingest_whatsapp_lead' },
        phone: { type: 'string' },
        name: { type: 'string' },
        messageId: { type: 'string' },
        messageText: { type: 'string' },
      },
    },
  },
  webhooks: {
    metaWhatsAppCloudApi: '/api/whatsapp-cloud/webhook',
    twilioWhatsAppBusinessApi: '/api/whatsapp-webhook',
  },
} as const

export const museBridgePostBodySchema = z
  .discriminatedUnion('action', [
    z.object({
      action: z.literal('sync_recent_capi_signals'),
      daysBack: z.number().int().min(1).max(7).optional().default(7),
      testEventCode: z.string().trim().min(2).max(64).optional(),
    }),
    z.object({
      action: z.literal('sync_custom_audience'),
      audienceName: z.string().trim().min(3).max(120).optional(),
      maxCandidates: z.number().int().min(20).max(5000).optional().default(1500),
    }),
    z.object({
      action: z.literal('ingest_whatsapp_lead'),
      messageId: z.string().trim().min(2).max(180).optional(),
      phone: z.string().trim().min(9).max(32),
      name: z.string().trim().max(100).optional(),
      messageText: z.string().trim().max(2000).optional(),
      adReferral: z
        .object({
          sourceType: z.string().trim().max(40).optional(),
          adId: z.string().trim().max(80).optional(),
          campaignId: z.string().trim().max(80).optional(),
          adsetId: z.string().trim().max(80).optional(),
          headline: z.string().trim().max(200).optional(),
          body: z.string().trim().max(500).optional(),
          sourceUrl: z.string().trim().max(500).optional(),
          ctwaClid: z.string().trim().max(200).optional(),
        })
        .optional(),
      resumeFile: z
        .object({
          fileName: z.string().trim().min(1).max(140),
          mimeType: z.string().trim().max(120).optional(),
          // עד ~10MB לאחר פענוח Base64
          contentBase64: z.string().trim().min(4).max(14_000_000),
        })
        .optional(),
    }),
    z.object({
      action: z.literal('evaluate_candidate_matches'),
      candidateId: z.string().trim().uuid().optional(),
      city: z.string().trim().min(1).max(80).optional(),
      domain: z.enum(DOMAIN_KEYS).optional(),
      search: z.string().trim().min(1).max(120).optional(),
      jobIds: z.array(z.string().trim().min(1).max(128)).min(1).max(50).optional(),
      radiusKm: z.number().int().min(1).max(50).optional().default(20),
      limit: z.number().int().min(1).max(100).optional(),
      includeContact: z.boolean().optional().default(false),
      includeInProcess: z.boolean().optional().default(false),
      includeHired: z.boolean().optional().default(false),
      includeActiveOrHired: z.boolean().optional().default(false),
      excludeUnsubscribed: z.boolean().optional().default(false),
    }),
  ])
  .superRefine((val, ctx) => {
    if (val.action !== 'evaluate_candidate_matches') return
    const hasPoolFilter = Boolean(
      val.city || val.domain || val.search || (val.jobIds && val.jobIds.length > 0)
    )
    if (!val.candidateId && !hasPoolFilter) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['city'],
        message:
          'evaluate_candidate_matches requires either candidateId or at least one pool filter (city, domain, search, jobIds)',
      })
    }
  })

export type MuseBridgeAuthResult =
  | { ok: true }
  | {
      ok: false
      status: 400 | 401 | 503
      error: string
      code: 'UNSAFE_CREDENTIAL_TRANSPORT' | 'MUSE_BRIDGE_UNCONFIGURED' | 'UNAUTHORIZED'
    }

export function hasForbiddenCredentialQueryParam(url: URL): boolean {
  for (const key of url.searchParams.keys()) {
    if (FORBIDDEN_QUERY_PARAM_KEYS.has(key.trim().toLowerCase())) {
      return true
    }
  }
  return false
}

function timingSafeSecretEquals(expected: string, provided: string): boolean {
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest()
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest()
  return crypto.timingSafeEqual(expectedDigest, providedDigest)
}

function extractHeaderSecret(request: NextRequest): string | null {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== null) {
    const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i)
    return match?.[1] ?? null
  }
  const apiKeyHeader = request.headers.get('x-api-key')?.trim()
  return apiKeyHeader ? apiKeyHeader : null
}

export function authenticateMuseBridgeRequest(request: NextRequest): MuseBridgeAuthResult {
  const url = new URL(request.url)
  if (hasForbiddenCredentialQueryParam(url)) {
    return {
      ok: false,
      status: 400,
      error: 'Credentials are not allowed in query parameters',
      code: 'UNSAFE_CREDENTIAL_TRANSPORT',
    }
  }

  const expected = process.env.MUSE_API_KEY?.trim()
  if (!expected || expected.length < MUSE_BRIDGE_LIMITS.minApiKeyLength) {
    return {
      ok: false,
      status: 503,
      error: 'Service unavailable',
      code: 'MUSE_BRIDGE_UNCONFIGURED',
    }
  }

  const provided = extractHeaderSecret(request)
  if (!provided || !timingSafeSecretEquals(expected, provided)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized',
      code: 'UNAUTHORIZED',
    }
  }

  return { ok: true }
}

export class MuseBridgeRateLimiter {
  private readonly clients = new Map<string, { resetAt: number; count: number }>()

  check(clientKey: string): { ok: true } | { ok: false; status: 429 | 503; retryAfterSeconds: number } {
    const now = Date.now()
    for (const [key, entry] of this.clients) {
      if (entry.resetAt <= now) this.clients.delete(key)
    }

    let entry = this.clients.get(clientKey)
    if (entry && entry.count >= MUSE_BRIDGE_LIMITS.requestsPerWindow) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      }
    }

    if (!entry) {
      if (this.clients.size >= MUSE_BRIDGE_LIMITS.maxTrackedClients) {
        return {
          ok: false,
          status: 503,
          retryAfterSeconds: Math.ceil(MUSE_BRIDGE_LIMITS.rateWindowMs / 1000),
        }
      }
      entry = { resetAt: now + MUSE_BRIDGE_LIMITS.rateWindowMs, count: 0 }
      this.clients.set(clientKey, entry)
    }

    entry.count += 1
    return { ok: true }
  }

  reset(): void {
    this.clients.clear()
  }
}

export const museBridgeRateLimiter = new MuseBridgeRateLimiter()

export function extractMuseClientIdentifier(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const realIp = request.headers.get('x-real-ip')?.trim()
  return forwarded || realIp || 'muse-bridge-client'
}

export function extractBracketCampaignCode(text?: string | null): string | null {
  if (!text) return null
  const matches = text.matchAll(/\[([A-Za-z0-9][A-Za-z0-9_-]{2,47})\]/g)
  for (const m of matches) {
    const candidate = m[1]?.trim().toUpperCase()
    if (candidate && (candidate.match(/[A-Z]/g) || []).length >= 2) {
      return candidate
    }
  }
  return null
}

async function computeMuseOutcomesSummary(periodDays: number) {
  const safeDays = Math.min(Math.max(periodDays || 30, 1), 90)
  const nowMs = Date.now()
  const since7d = new Date(nowMs - 7 * 24 * 60 * 60 * 1000)
  const since30d = new Date(nowMs - 30 * 24 * 60 * 60 * 1000)
  const sincePeriod = new Date(nowMs - safeDays * 24 * 60 * 60 * 1000)

  const [
    entered7d,
    entered30d,
    interviewsTable7d,
    interviewsTable30d,
    placements7d,
    placements30d,
    periodCandidates,
  ] = await Promise.all([
    Promise.resolve()
      .then(() => prisma.candidate?.count({ where: { createdAt: { gte: since7d } } }))
      .then((n) => n ?? 0)
      .catch(() => 0),
    Promise.resolve()
      .then(() => prisma.candidate?.count({ where: { createdAt: { gte: since30d } } }))
      .then((n) => n ?? 0)
      .catch(() => 0),
    Promise.resolve()
      .then(() =>
        prisma.interview?.count({
          where: { OR: [{ createdAt: { gte: since7d } }, { scheduledAt: { gte: since7d } }] },
        })
      )
      .then((n) => n ?? 0)
      .catch(() => 0),
    Promise.resolve()
      .then(() =>
        prisma.interview?.count({
          where: { OR: [{ createdAt: { gte: since30d } }, { scheduledAt: { gte: since30d } }] },
        })
      )
      .then((n) => n ?? 0)
      .catch(() => 0),
    Promise.resolve()
      .then(() =>
        prisma.candidate?.count({
          where: {
            OR: [
              { hiredAt: { gte: since7d } },
              { employmentStatus: 'EMPLOYED', updatedAt: { gte: since7d } },
            ],
          },
        })
      )
      .then((n) => n ?? 0)
      .catch(() => 0),
    Promise.resolve()
      .then(() =>
        prisma.candidate?.count({
          where: {
            OR: [
              { hiredAt: { gte: since30d } },
              { employmentStatus: 'EMPLOYED', updatedAt: { gte: since30d } },
            ],
          },
        })
      )
      .then((n) => n ?? 0)
      .catch(() => 0),
    Promise.resolve()
      .then(() =>
        prisma.candidate?.findMany({
          where: { createdAt: { gte: sincePeriod } },
          select: {
            source: true,
            sourceCampaignCode: true,
            sourceCampaignName: true,
            firstMessageText: true,
            notes: true,
            score: true,
            rating: true,
            hiredAt: true,
            employmentStatus: true,
            inProcessPositionId: true,
            inProcessAt: true,
            interviewDate: true,
            _count: { select: { interviews: true, applications: true } },
          },
          take: 5_000,
        })
      )
      .then((rows) => rows ?? [])
      .catch(() => []),
  ])

  const NULL_KEY = '__NULL_CAMPAIGN__'
  const buckets = new Map<
    string,
    {
      campaignCode: string | null
      campaignName: string | null
      candidatesEntered: number
      qualified: number
      interviews: number
      placements: number
    }
  >()

  for (const cand of periodCandidates) {
    const explicit = cand.sourceCampaignCode?.trim().toUpperCase() || null
    const fromText =
      extractBracketCampaignCode(cand.firstMessageText) ||
      extractBracketCampaignCode(cand.notes)
    const fromAdSource = cand.source?.startsWith('WHATSAPP_CTWA_AD:')
      ? `AD-${cand.source.slice('WHATSAPP_CTWA_AD:'.length).trim()}`
      : null

    const code = explicit || fromText || fromAdSource || null
    const key = code ?? NULL_KEY

    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = {
        campaignCode: code,
        campaignName: cand.sourceCampaignName?.trim() || null,
        candidatesEntered: 0,
        qualified: 0,
        interviews: 0,
        placements: 0,
      }
      buckets.set(key, bucket)
    } else if (!bucket.campaignName && cand.sourceCampaignName?.trim()) {
      bucket.campaignName = cand.sourceCampaignName.trim()
    }

    const isPlacement = Boolean(cand.hiredAt || cand.employmentStatus === 'EMPLOYED')
    const hasInterview = Boolean(
      cand.interviewDate ||
        cand.inProcessAt ||
        cand.inProcessPositionId ||
        cand.employmentStatus === 'IN_PROCESS' ||
        (cand._count?.interviews ?? 0) > 0
    )
    const isQualified = Boolean(
      isPlacement ||
        hasInterview ||
        (typeof cand.score === 'number' && cand.score >= 55) ||
        (typeof cand.rating === 'number' && cand.rating >= 4) ||
        (cand._count?.applications ?? 0) > 0
    )

    bucket.candidatesEntered += 1
    if (isQualified) bucket.qualified += 1
    if (hasInterview) bucket.interviews += 1
    if (isPlacement) bucket.placements += 1
  }

  if (!buckets.has(NULL_KEY)) {
    buckets.set(NULL_KEY, {
      campaignCode: null,
      campaignName: null,
      candidatesEntered: 0,
      qualified: 0,
      interviews: 0,
      placements: 0,
    })
  }

  const outcomesByCampaign = Array.from(buckets.values())
    .sort((a, b) => {
      if (a.campaignCode === null && b.campaignCode !== null) return 1
      if (a.campaignCode !== null && b.campaignCode === null) return -1
      return b.placements - a.placements || b.candidatesEntered - a.candidatesEntered
    })
    .map((b) => ({
      campaignCode: b.campaignCode,
      campaignName: b.campaignName,
      candidatesEntered: b.candidatesEntered,
      qualified: b.qualified,
      interviews: b.interviews,
      placements: b.placements,
      periodDays: safeDays,
    }))

  return {
    outcomes: {
      last7Days: {
        candidatesEntered: entered7d,
        interviews: interviewsTable7d,
        placements: placements7d,
      },
      last30Days: {
        candidatesEntered: entered30d,
        interviews: interviewsTable30d,
        placements: placements30d,
      },
    },
    outcomesByCampaign,
  }
}

export async function buildMuseBridgeSnapshotPayload(input: {
  domain?: CrmCampaignDomainKey
  city?: string
  search?: string
  includePositions: boolean
  limit: number
  daysBack: number
}) {
  const [crmData, rawSnapshot, memory, outcomesBundle] = await Promise.all([
    loadActiveEnrichedCrmPositions(false),
    buildMetaCrmIntelligenceSnapshot(),
    getCrmRecruitmentMemoryAndCalendar({
      daysBack: input.daysBack,
      upcomingDays: 14,
      limit: 50,
    }),
    computeMuseOutcomesSummary(input.daysBack),
  ])

  const knownBrands = crmData.knownEmployerNames
  const whatsappAttribution = await getWhatsAppCampaignAttributionSummary({
    daysBack: input.daysBack,
    knownEmployerNames: knownBrands,
  })

  const hasFilters = Boolean(input.search || input.city || input.domain)
  const rawFilteredPositions = hasFilters
    ? filterAndRankEnrichedPositions(crmData.positions, {
        query: input.search,
        city: input.city,
        domain: input.domain,
        radiusKm: 15,
      }).map((item) => item.position)
    : crmData.positions

  const filteredPositions = rawFilteredPositions.map((pos) => {
    const cleanTitle = sanitizeEmployerNamesFromText(pos.sanitizedTitle || pos.title, knownBrands)
    return {
      ...pos,
      title: cleanTitle,
      sanitizedTitle: cleanTitle,
      internalEmployerDoNotPublish: null,
    }
  })

  const clusterRes = clusterSmartCrmPositions(filteredPositions, {
    domain: input.domain,
    clusterRadiusKm: 15,
    knownEmployerNames: knownBrands,
  })

  const { metaError: _internalMetaError, ...publicSnapshot } = rawSnapshot

  // משרות דחופות לחיזוק בקמפיינים: ללא מועמדים / מעט מועמדים, מדורגות לפי עדיפות ומספר תקנים
  const urgentPositions = [...filteredPositions]
    .sort((a, b) => {
      const aZero = a.applicationsCount === 0 ? 1 : 0
      const bZero = b.applicationsCount === 0 ? 1 : 0
      if (bZero !== aZero) return bZero - aZero
      if (b.priority !== a.priority) return b.priority - a.priority
      return b.openings - a.openings
    })
    .slice(0, 10)
    .map((pos) => ({
      id: pos.id,
      title: pos.sanitizedTitle,
      primaryCity: pos.primaryCity,
      metaAnchorCity: pos.metaAnchorCity,
      shuttleCities: pos.shuttleCities,
      primaryDomain: pos.primaryDomain,
      primaryDomainLabelHe: pos.primaryDomainLabelHe,
      recommendedRolePack: pos.recommendedRolePack,
      salaryRange: pos.salaryRange,
      openings: pos.openings,
      priority: pos.priority,
      applicationsCount: pos.applicationsCount,
    }))

  const activeJobs = filteredPositions.slice(0, input.limit).map((pos) => ({
    id: pos.id,
    title: sanitizeEmployerNamesFromText(pos.sanitizedTitle || pos.title, knownBrands),
    field: pos.primaryDomainLabelHe,
    city: pos.primaryCity || pos.metaAnchorCity || pos.rawLocation || '',
    openings: pos.openings,
    active: true as const,
    closedAt: null,
  }))

  const uncoveredSource =
    rawSnapshot.alignment.topUncoveredCrmClusters.length > 0
      ? rawSnapshot.alignment.topUncoveredCrmClusters.map((c) => ({
          city: c.hubCity,
          field: c.domainLabelHe,
          openings: c.totalOpenings,
          reason: 'no_active_campaign' as const,
        }))
      : clusterRes.clusters.slice(0, 20).map((c) => ({
          city: c.hubCity,
          field: c.domainLabelHe,
          openings: c.totalOpenings,
          reason: 'no_active_campaign' as const,
        }))

  return {
    ok: true,
    generatedAt: rawSnapshot.generatedAt,
    activeJobs,
    clusters: clusterRes.clusters.slice(0, 50).map((cluster) => ({
      city: cluster.hubCity,
      field: cluster.domainLabelHe,
      openings: cluster.totalOpenings,
      jobIds: cluster.positionIds,
      clusterId: cluster.clusterId,
      hubCity: cluster.hubCity,
      coveredCities: cluster.coveredCities,
      shuttlePickupCities: cluster.shuttlePickupCities,
      macroRegion: cluster.macroRegion,
      recommendedRadiusKm: cluster.recommendedRadiusKm,
      domainKey: cluster.domainKey,
      domainLabelHe: cluster.domainLabelHe,
      recommendedRolePack: cluster.recommendedRolePack,
      recommendedAgeMin: cluster.recommendedAgeMin,
      recommendedAgeMax: cluster.recommendedAgeMax,
      positionsCount: cluster.positionsCount,
      totalOpenings: cluster.totalOpenings,
      highPriorityCount: cluster.highPriorityCount,
      distinctRoles: cluster.distinctRoles,
      synthesizedSalary: cluster.synthesizedSalary,
      synthesizedHours: cluster.synthesizedHours,
      readyPostBlueprint: cluster.readyPostBlueprint,
    })),
    topUncoveredCrmClusters: uncoveredSource,
    outcomes: outcomesBundle.outcomes,
    outcomesByCampaign: outcomesBundle.outcomesByCampaign,
    capabilities: MUSE_BRIDGE_CAPABILITIES,
    campaignGuardrails: MUSE_CAMPAIGN_GUARDRAILS,
    whatsappAttribution,
    urgentPositions,
    snapshot: {
      ...publicSnapshot,
      metaStatus: rawSnapshot.metaConnected ? 'connected' : 'disconnected',
    },
    ...(input.includePositions
      ? {
          activePositionsCount: filteredPositions.length,
          activePositions: filteredPositions.slice(0, input.limit).map((pos) => ({
            id: pos.id,
            title: sanitizeEmployerNamesFromText(pos.sanitizedTitle || pos.title, knownBrands),
            primaryCity: pos.primaryCity,
            metaAnchorCity: pos.metaAnchorCity,
            siteCities: pos.siteCities,
            shuttleCities: pos.shuttleCities,
            macroRegion: pos.macroRegion,
            nationwide: pos.nationwide,
            remote: pos.remote,
            primaryDomain: pos.primaryDomain,
            primaryDomainLabelHe: pos.primaryDomainLabelHe,
            recommendedRolePack: pos.recommendedRolePack,
            salaryRange: pos.salaryRange,
            workHours: pos.workHours,
            employmentType: pos.employmentType,
            openings: pos.openings,
            priority: pos.priority,
            applicationsCount: pos.applicationsCount,
            hasRussianTranslation: pos.hasRussianTranslation,
          })),
        }
      : {}),
    recruitmentFunnel: {
      daysBack: memory.daysBack,
      upcomingDays: memory.upcomingDays,
      summary: memory.summary,
      byDomain: memory.byDomain.map((row) => ({
        domainKey: row.domainKey,
        domainLabelHe: row.domainLabelHe,
        recommendedRolePack: row.recommendedRolePack,
        hiredCount: row.hiredCount,
        inProcessCount: row.inProcessCount,
        interviewsCount: row.interviewsCount,
        droppedFromProcessCount: row.droppedFromProcessCount,
        samplePositions: row.samplePositions.map((title) =>
          sanitizeEmployerNamesFromText(title, knownBrands)
        ),
      })),
      recentEvents: [
        ...memory.hired.slice(0, 15).map((item) => ({
          stage: 'HIRED' as const,
          domainKey: item.domainKey,
          domainLabelHe: item.domainLabelHe,
          city: item.city,
          occurredAt: item.hiredAt,
        })),
        ...memory.inProcess.slice(0, 15).map((item) => ({
          stage: 'IN_PROCESS' as const,
          domainKey: item.domainKey,
          domainLabelHe: item.domainLabelHe,
          city: item.city,
          occurredAt: item.inProcessAt,
        })),
        ...memory.interviewsCalendar.slice(0, 15).map((item) => ({
          stage: 'INTERVIEW' as const,
          domainKey: item.domainKey,
          domainLabelHe: item.domainLabelHe,
          city: item.city,
          occurredAt: item.scheduledAt,
        })),
      ],
    },
  }
}

const HONORIFIC_PREFIXES = new Set(['מר', 'גב', 'גברת', 'דר', 'ד״ר', 'ד"ר', 'עוד', 'עו״ד', 'עו"ד'])

const WAREHOUSE_EXPERIENCE_CONCEPTS = [
  'warehouse',
  'picking',
  'goods_receiving',
  'inventory_controller',
  'warehouse_manager',
  'forklift_operation',
  'wms_operator',
  'reach_truck',
  'turret_truck',
  'clamp_truck',
  'wms',
  'rf_scanner',
  'inventory',
] as const

const ASHDOD_PRIORITY_SURROUNDING_CITIES = new Set(
  ['אשדוד', 'אשקלון', 'גן יבנה', 'בני דרום', 'קריית מלאכי', 'קרית מלאכי'].map((c) =>
    normalizeLocalityComplete(c)
  )
)

const NO_ANSWER_EVIDENCE_RE =
  /(?:לא ענה|לא עונה|אין מענה|לא עונים|מסנן|מסננת|ניתק בפרצוף|ניתק שיחה|לא חזר להודע|לא חזרה להודע|לא הגיע לראיון|לא הגיעה לראיון|no[\s_-]?answer|unanswered|did not answer)/i

const UNSUBSCRIBE_EVIDENCE_RE =
  /(?:ביקש להסיר|ביקשה להסיר|להסיר מרשימת|ביקש לא לשלוח|ביקשה לא לשלוח|הסרה מרשימת התפוצה)/i

export type MuseCrmCandidateStatusHe = 'חדש' | 'בתהליך' | 'נפל' | 'הושם'
export type MuseCrmCandidateStatusCode = 'new' | 'in_process' | 'dropped' | 'placed'

export function formatCandidatePrivacyName(
  fullName?: string | null,
  knownEmployerNames: readonly string[] = []
): string {
  if (!fullName) return 'מועמד'
  const sanitized = sanitizeEmployerNamesFromText(fullName, knownEmployerNames)
    .replace(/[\w.-]+@[\w.-]+\.\w+/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[()[\]{}<>|/\\,;:+*=~`!@#$%^&?_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const tokens = sanitized
    .split(' ')
    .map((t) => t.replace(/^[-."׳״']+|[-."׳״']+$/g, '').trim())
    .filter((t) => t.length > 0 && !HONORIFIC_PREFIXES.has(t.toLowerCase()))

  if (tokens.length === 0) return 'מועמד'
  const firstName = tokens[0]
  if (tokens.length === 1) return firstName

  const familyToken = tokens[1]
  const firstLetterMatch = familyToken.match(/\p{L}/u)
  if (!firstLetterMatch) return firstName
  return `${firstName} ${firstLetterMatch[0]}.`
}

function parseExplicitYearsFromLine(text: string): number | null {
  const range = text.match(/(\d+(?:\.\d+)?)\s*[-–—]\s*\d+(?:\.\d+)?\s*(?:שנות?|שנים|years?)/i)
  if (range) return Number(range[1])
  const match = text.match(
    /(\d+(?:\.\d+)?)\s*\+?\s*(?:שנות?\s+(?:ניסיון|נסיון)|שנ(?:ה|ים)|years?\s+(?:of\s+)?experience)/i
  )
  if (match) return Number(match[1])
  if (/שנתיים\s*(?:ניסיון|נסיון)?|(?:ניסיון|נסיון)\s*(?:של\s*)?שנתיים/.test(text)) return 2
  const words: Record<string, number> = {
    אחת: 1,
    שנה: 1,
    שלוש: 3,
    ארבע: 4,
    חמש: 5,
    שש: 6,
    שבע: 7,
    שמונה: 8,
    תשע: 9,
    עשר: 10,
  }
  const spelled = text.match(/(אחת|שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר)\s+שנ(?:ים|ות)/)
  return spelled ? words[spelled[1]] : null
}

function extractWarehouseExperienceYears(
  candidate: { currentTitle?: string | null; yearsOfExperience?: number | null },
  prepared: PreparedMatchingCandidate,
  inferredDomain: CrmCampaignDomainKey | null,
  asOf: Date
): number | null {
  const resumeSource = prepared.sources.find((s) => s.field === 'resume')
  const intervals: Array<[number, number]> = []
  let explicitMax: number | null = null
  const currentMonth = asOf.getUTCFullYear() * 12 + asOf.getUTCMonth()

  if (resumeSource && prepared.quality !== 'unreadable' && resumeSource.original.trim()) {
    for (const conceptId of WAREHOUSE_EXPERIENCE_CONCEPTS) {
      const items = resumeSource.index.byConcept.get(conceptId) ?? []
      for (const found of items) {
        if (found.assertion !== 'positive') continue
        const context = matchingEvidenceContext(resumeSource.original, found)
        if (/השכלה|לימודי|אוניברסיטה|מכללה|education|university|college/i.test(context)) {
          continue
        }
        const yrs = parseExplicitYearsFromLine(context)
        if (yrs !== null && yrs >= 0 && yrs <= 50) {
          explicitMax = Math.max(explicitMax ?? 0, yrs)
        }
        const dates = context.match(
          /(?:(\d{1,2})[/.])?((?:19|20)\d{2})\s*[-–—]\s*(?:(?:(\d{1,2})[/.])?((?:19|20)\d{2})|(היום|כיום|עד היום|present|current))/i
        )
        if (!dates) continue
        const fromMonth = dates[1] ? Number(dates[1]) : 12
        const toMonth = dates[3] ? Number(dates[3]) : 1
        if (fromMonth < 1 || fromMonth > 12 || toMonth < 1 || toMonth > 12) continue
        const from = Number(dates[2]) * 12 + fromMonth - 1
        const to = dates[5] ? currentMonth : Number(dates[4]) * 12 + toMonth - 1
        if (to > from && to <= currentMonth && from > 1900 * 12) {
          intervals.push([from, to])
        }
      }
    }
  }

  intervals.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const range of intervals) {
    const prev = merged[merged.length - 1]
    if (prev && range[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], range[1])
    } else {
      merged.push([range[0], range[1]])
    }
  }
  const intervalYears =
    merged.length > 0
      ? Math.round((merged.reduce((sum, [f, t]) => sum + (t - f), 0) / 12) * 10) / 10
      : null

  if (explicitMax !== null || intervalYears !== null) {
    return Math.max(explicitMax ?? 0, intervalYears ?? 0)
  }

  if (
    typeof candidate.yearsOfExperience === 'number' &&
    candidate.yearsOfExperience >= 0 &&
    inferredDomain === 'warehouse_logistics'
  ) {
    const titleSource = prepared.sources.find((s) => s.field === 'currentTitle')
    const titleRoleIds = titleSource
      ? [...titleSource.index.byConcept.keys()].filter(
          (id) => getMatchingConcept(id)?.kind === 'role'
        )
      : []
    const warehouseDomainDef = CRM_CAMPAIGN_DOMAINS.find((d) => d.key === 'warehouse_logistics')
    const warehouseConceptSet = new Set(warehouseDomainDef?.conceptIds ?? [])
    if (
      titleRoleIds.length === 0 ||
      titleRoleIds.some(
        (id) => warehouseConceptSet.has(id) || getMatchingConcept(id)?.family === 'logistics'
      )
    ) {
      return candidate.yearsOfExperience
    }
  }

  return null
}

function extractForkliftLicenseSummary(prepared: PreparedMatchingCandidate): {
  status: 'yes' | 'no' | 'operator_unverified' | 'unknown'
  hasLicense: boolean | null
  types: string[]
  summaryHe: string
} {
  const usableSources = prepared.sources.filter(
    (s) => !(s.field === 'resume' && prepared.quality === 'unreadable')
  )
  const licenseEv = usableSources.flatMap((s) => s.index.byConcept.get('forklift_license') ?? [])
  const operatorEv = usableSources.flatMap((s) => s.index.byConcept.get('forklift_operation') ?? [])

  const hasPositiveLicense = licenseEv.some((e) => e.assertion === 'positive')
  const hasNegatedLicense = !hasPositiveLicense && licenseEv.some((e) => e.assertion === 'negated')
  const hasPositiveOperator = operatorEv.some((e) => e.assertion === 'positive')

  const typeSet = new Set<string>()
  const addConceptType = (conceptId: string, labelHe: string) => {
    const ev = usableSources.flatMap((s) => s.index.byConcept.get(conceptId) ?? [])
    if (ev.some((e) => e.assertion === 'positive')) typeSet.add(labelHe)
  }
  addConceptType('reach_truck', 'היגש')
  addConceptType('turret_truck', 'צריח')
  addConceptType('clamp_truck', 'חבק')

  for (const source of usableSources) {
    for (const rawLine of source.original.split(/[\r\n;|]+/)) {
      const line = rawLine.trim()
      if (!line || !/מלגז|forklift/i.test(line)) continue
      if (/(?:אין|ללא|לא מחזיק|לא מחזיקה|without|no)\s+(?:רישיון|רשיון)?\s*מלגז/i.test(line)) {
        continue
      }
      if (/מכולות/.test(line)) typeSet.add('מכולות')
      if (/ללא הגבלת משקל|ללא הגבלה/.test(line)) typeSet.add('ללא הגבלת משקל')
      const weightMatch = line.match(/עד\s*(15|16|20|30)\s*טון/)
      if (weightMatch) typeSet.add(`עד ${weightMatch[1]} טון`)
      if (/חשמלית/.test(line)) typeSet.add('חשמלית')
      if (/דיזל/.test(line)) typeSet.add('דיזל')
    }
  }

  const types = [...typeSet]
  if (hasPositiveLicense) {
    return {
      status: 'yes',
      hasLicense: true,
      types,
      summaryHe: types.length > 0 ? `כן (${types.join(', ')})` : 'כן',
    }
  }
  if (hasNegatedLicense) {
    return {
      status: 'no',
      hasLicense: false,
      types: [],
      summaryHe: 'לא',
    }
  }
  if (hasPositiveOperator || types.length > 0) {
    return {
      status: 'operator_unverified',
      hasLicense: null,
      types,
      summaryHe:
        types.length > 0
          ? `ניסיון מלגזן (${types.join(', ')}) — יש לאמת רישיון בתוקף`
          : 'ניסיון מלגזן — יש לאמת רישיון בתוקף',
    }
  }
  return {
    status: 'unknown',
    hasLicense: null,
    types: [],
    summaryHe: 'לא צוין',
  }
}

function extractDrivingLicenseSummary(prepared: PreparedMatchingCandidate): {
  status: 'yes' | 'no' | 'unknown'
  hasLicense: boolean | null
  categories: string[]
  summaryHe: string
} {
  const usableSources = prepared.sources.filter(
    (s) => !(s.field === 'resume' && prepared.quality === 'unreadable')
  )
  const categoriesSet = new Set<string>()

  const checkConcept = (conceptId: string, cat: string) => {
    const ev = usableSources.flatMap((s) => s.index.byConcept.get(conceptId) ?? [])
    if (ev.some((e) => e.assertion === 'positive')) categoriesSet.add(cat)
  }
  checkConcept('license_b', 'B')
  checkConcept('license_c1', 'C1')
  checkConcept('license_c', 'C')

  let hasGeneralPositive = false
  let hasGeneralNegated = false

  for (const source of usableSources) {
    for (const rawLine of source.original.split(/[\r\n;|]+/)) {
      const line = rawLine.trim()
      if (!line) continue
      const negatedDriving =
        /(?:אין|ללא|לא מחזיק|לא מחזיקה|without|no)\s+(?:רישיון|רשיון)\s+נהיגה/i.test(line)
      if (negatedDriving) {
        hasGeneralNegated = true
        continue
      }
      if (/(?:רישיון|רשיון)\s+(?:נהיגה\s+)?(?:מסוג\s+)?e\b|סמיטריילר/i.test(line)) {
        categoriesSet.add('E')
      }
      if (/(?:רישיון|רשיון|נהג)[^.\n]{0,25}מעל\s*(?:12|15)\s*טון/i.test(line)) {
        categoriesSet.add('C')
      } else if (/(?:רישיון|רשיון|נהג)[^.\n]{0,25}עד\s*(?:12|15)\s*טון/i.test(line)) {
        categoriesSet.add('C1')
      }
      if (/(?:רישיון|רשיון)\s+נהיגה(?!\s*(?:ל?מלגזה))/i.test(line)) {
        hasGeneralPositive = true
      }
    }
  }

  const categories = [...categoriesSet]
  if (categories.length > 0 || hasGeneralPositive) {
    return {
      status: 'yes',
      hasLicense: true,
      categories,
      summaryHe: categories.length > 0 ? `כן (${categories.join(', ')})` : 'כן',
    }
  }
  if (hasGeneralNegated) {
    return {
      status: 'no',
      hasLicense: false,
      categories: [],
      summaryHe: 'לא',
    }
  }
  return {
    status: 'unknown',
    hasLicense: null,
    categories: [],
    summaryHe: 'לא צוין',
  }
}

function inferCandidateDomainAndRoles(prepared: PreparedMatchingCandidate): {
  domain: CrmCampaignDomainKey | null
  domainLabelHe: string | null
  detectedRolesHe: string[]
} {
  const usableSources = prepared.sources.filter(
    (s) => !(s.field === 'resume' && prepared.quality === 'unreadable')
  )
  const roleLabels = new Set<string>()
  const weightedConcepts = new Map<string, number>()

  for (const source of usableSources) {
    const weight = source.field === 'currentTitle' ? 3 : source.field === 'resume' ? 2 : 1
    for (const [conceptId, items] of source.index.byConcept.entries()) {
      if (!items.some((i) => i.assertion === 'positive')) continue
      weightedConcepts.set(conceptId, (weightedConcepts.get(conceptId) ?? 0) + weight)
      const concept = getMatchingConcept(conceptId)
      if (concept?.kind === 'role') {
        roleLabels.add(concept.label)
      }
    }
  }

  let bestDomain: { key: CrmCampaignDomainKey; labelHe: string; score: number } | null = null
  for (const domainDef of CRM_CAMPAIGN_DOMAINS) {
    let score = 0
    for (const cid of domainDef.conceptIds) {
      score += (weightedConcepts.get(cid) ?? 0) * 2
    }
    for (const [cid, w] of weightedConcepts.entries()) {
      const fam = getMatchingConcept(cid)?.family
      if (fam && domainDef.conceptFamilies.includes(fam)) {
        score += w
      }
    }
    if (score > 0 && (!bestDomain || score > bestDomain.score)) {
      bestDomain = { key: domainDef.key, labelHe: domainDef.labelHe, score }
    }
  }

  return {
    domain: bestDomain?.key ?? null,
    domainLabelHe: bestDomain?.labelHe ?? null,
    detectedRolesHe: [...roleLabels],
  }
}

function resolveCandidateCrmStatusForMuse(candidate: {
  hiredAt?: Date | null
  employmentStatus?: string | null
  inProcessPositionId?: string | null
  inProcessAt?: Date | null
  applications?: ReadonlyArray<{ status?: string | null }>
  interviews?: ReadonlyArray<{ status?: string | null }>
}): { statusHe: MuseCrmCandidateStatusHe; statusCode: MuseCrmCandidateStatusCode } {
  const apps = candidate.applications ?? []
  const interviews = candidate.interviews ?? []
  const empStatus = (candidate.employmentStatus || '').trim().toUpperCase()

  const isEnded = empStatus === 'ENDED'
  const isPlaced =
    !isEnded &&
    (empStatus === 'EMPLOYED' ||
      candidate.hiredAt != null ||
      apps.some((a) => {
        const st = (a.status || '').toUpperCase()
        return st === 'HIRED' || st === 'ACCEPTED'
      }))

  if (isPlaced) {
    return { statusHe: 'הושם', statusCode: 'placed' }
  }

  const TERMINAL_APP_STATUSES = new Set(['REJECTED', 'WITHDRAWN', 'HIRED', 'ACCEPTED'])
  const hasActiveApplication = apps.some(
    (a) => !TERMINAL_APP_STATUSES.has((a.status || '').trim().toUpperCase())
  )
  const hasScheduledInterview = interviews.some(
    (iv) => (iv.status || '').trim().toUpperCase() === 'SCHEDULED'
  )

  const isInActiveProcess =
    !isEnded &&
    empStatus !== 'REJECTED' &&
    (empStatus === 'IN_PROCESS' ||
      candidate.inProcessPositionId != null ||
      hasActiveApplication ||
      hasScheduledInterview)

  if (isInActiveProcess) {
    return { statusHe: 'בתהליך', statusCode: 'in_process' }
  }

  const wasDropped =
    isEnded ||
    empStatus === 'REJECTED' ||
    candidate.inProcessAt != null ||
    apps.length > 0 ||
    interviews.some((iv) =>
      ['CANCELLED', 'NO_SHOW', 'COMPLETED'].includes((iv.status || '').trim().toUpperCase())
    )

  if (wasDropped) {
    return { statusHe: 'נפל', statusCode: 'dropped' }
  }

  return { statusHe: 'חדש', statusCode: 'new' }
}

function buildShortMuseMatchReasons(
  match: EvidenceMatch,
  knownEmployerNames: readonly string[]
): string[] {
  const reasons: string[] = []

  const positiveRoles = [
    ...new Set(
      match.evidence
        .filter(
          (e) => e.assertion === 'positive' && getMatchingConcept(e.concept)?.kind === 'role'
        )
        .map((e) => e.term)
    ),
  ]
  if (match.roleMatch === 'direct' && positiveRoles.length > 0) {
    reasons.push(`ניסיון מתועד: ${positiveRoles.slice(0, 3).join(', ')}`)
  } else if (match.roleMatch === 'related') {
    reasons.push('רקע מתועד בתחום לוגיסטי קרוב')
  } else if (match.roleMatch === 'metadata') {
    reasons.push('תגית מקצועית תואמת בכרטיס המועמד')
  }

  const metCredentialsAndSkills = [
    ...new Set(
      match.evidence
        .filter((e) => {
          if (e.assertion !== 'positive') return false
          const kind = getMatchingConcept(e.concept)?.kind
          return kind === 'credential' || kind === 'skill'
        })
        .map((e) => e.term)
    ),
  ]
  if (metCredentialsAndSkills.length > 0) {
    reasons.push(`יתרונות מזוהים: ${metCredentialsAndSkills.slice(0, 3).join(', ')}`)
  }

  if (match.location.eligible === true) {
    if (match.location.matchType === 'exact' && match.location.matchedCity) {
      reasons.push(`מגורים ב${match.location.matchedCity}`)
    } else if (match.location.matchType === 'transport' && match.location.matchedCity) {
      reasons.push(
        match.location.distanceKm && match.location.distanceKm > 0
          ? `קרוב להסעה מ${match.location.matchedCity} (~${match.location.distanceKm} ק"מ)`
          : `הסעה מפורשת מ${match.location.matchedCity}`
      )
    } else if (match.location.distanceKm !== null && match.location.matchedCity) {
      reasons.push(`קרבה גיאוגרפית (~${match.location.distanceKm} ק"מ מ${match.location.matchedCity})`)
    } else {
      reasons.push(sanitizeEmployerNamesFromText(match.location.reason, knownEmployerNames))
    }
  } else if (match.location.candidateCity === null) {
    reasons.push('עיר מגורים לא מזוהה — נדרש אימות')
  }

  const unverifiedMandatory = match.requirements
    .filter((r) => r.importance !== 'preferred' && r.status === 'unknown')
    .map((r) => sanitizeEmployerNamesFromText(r.text, knownEmployerNames).trim())
    .filter(Boolean)

  if (unverifiedMandatory.length > 0) {
    const shortReq =
      unverifiedMandatory[0].length > 52
        ? `${unverifiedMandatory[0].slice(0, 49).trim()}...`
        : unverifiedMandatory[0]
    reasons.push(`לבירור: ${shortReq}`)
  }

  return reasons.slice(0, 4)
}

function isCityInTargetPriorityBelt(
  candidateCity: string | null,
  targetCity: string | null,
  distanceToTargetKm: number | null
): boolean {
  if (!candidateCity) return false
  const candNorm = normalizeLocalityComplete(candidateCity)
  if (targetCity) {
    const targetNorm = normalizeLocalityComplete(targetCity)
    if (candNorm === targetNorm) return true
    if (targetNorm === normalizeLocalityComplete('אשדוד')) {
      if (ASHDOD_PRIORITY_SURROUNDING_CITIES.has(candNorm)) return true
    }
  }
  return distanceToTargetKm !== null && distanceToTargetKm <= 17
}

async function evaluateMuseCandidatePoolMatches(
  payload: Extract<
    z.infer<typeof museBridgePostBodySchema>,
    { action: 'evaluate_candidate_matches' }
  >
) {
  const now = new Date()
  const effectiveLimit = payload.limit ?? 50
  const effectiveRadiusKm = payload.radiusKm ?? 20
  const allowPlaced = Boolean(payload.includeHired || payload.includeActiveOrHired)
  const allowInProcess = Boolean(payload.includeInProcess || payload.includeActiveOrHired)

  const crmData = await loadActiveEnrichedCrmPositions(false)
  const knownBrands = crmData.knownEmployerNames

  const hasSearchOrGeoOrDomain = Boolean(payload.city || payload.domain || payload.search)
  let enrichedPool: EnrichedCrmPosition[] = hasSearchOrGeoOrDomain
    ? filterAndRankEnrichedPositions(crmData.positions, {
        query: payload.search,
        city: payload.city,
        domain: payload.domain,
        radiusKm: 15,
      }).map((item) => item.position)
    : [...crmData.positions]

  if (payload.jobIds && payload.jobIds.length > 0) {
    const wantedIds = new Set(payload.jobIds)
    enrichedPool = enrichedPool.filter((pos) => wantedIds.has(pos.id))
  }

  const enrichedById = new Map(enrichedPool.map((p) => [p.id, p]))
  const orderedIds = enrichedPool.map((p) => p.id)

  const rawPositions =
    orderedIds.length > 0
      ? await prisma.position.findMany({
          where: {
            id: { in: orderedIds },
            active: true,
            closedAt: null,
          },
          select: {
            ...matchingPositionSelect,
            priority: true,
          },
        })
      : []

  const rawPosById = new Map(rawPositions.map((p) => [p.id, p]))
  const targetPositions = orderedIds
    .map((id) => rawPosById.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))

  const allEmployerNames = [
    ...new Set([
      ...knownBrands,
      ...targetPositions.map((p) => p.employer?.name).filter((n): n is string => Boolean(n)),
    ]),
  ]

  const openJobsSummary = targetPositions.map((pos) => {
    const enriched = enrichedById.get(pos.id)
    const cleanTitle = sanitizeEmployerNamesFromText(
      enriched?.sanitizedTitle || pos.title,
      allEmployerNames
    )
    return {
      jobId: pos.id,
      title: cleanTitle,
      city: enriched?.primaryCity || pos.location || null,
      shuttleCities: enriched?.shuttleCities ?? [],
      openings: pos.openings ?? 1,
      priority: pos.priority ?? 0,
      salaryRange: pos.salaryRange ?? null,
    }
  })

  if (targetPositions.length === 0) {
    return {
      ok: true,
      httpStatus: 200,
      action: payload.action,
      mode: 'pool' as const,
      filters: {
        city: payload.city ?? null,
        domain: payload.domain ?? null,
        search: payload.search ?? null,
        jobIds: payload.jobIds ?? null,
        radiusKm: effectiveRadiusKm,
        includeContact: payload.includeContact,
        includeInProcess: allowInProcess,
        includeHired: allowPlaced,
      },
      openJobsCount: 0,
      totalOpenings: 0,
      openJobs: [],
      totalScannedCandidates: 0,
      totalMatchedCandidates: 0,
      excludedCounts: {
        placed: 0,
        inActiveProcess: 0,
        unsubscribed: 0,
      },
      candidates: [],
    }
  }

  const targetPositionIds = targetPositions.map((p) => p.id)
  const targetPositionIdSet = new Set(targetPositionIds)
  const targetEmployerIds = [
    ...new Set(targetPositions.map((p) => p.employerId).filter((id): id is string => Boolean(id))),
  ]

  const preparedJobs = targetPositions.map((pos) => {
    const enriched = enrichedById.get(pos.id)
    const sanitizedTitle = sanitizeEmployerNamesFromText(
      enriched?.sanitizedTitle || pos.title,
      allEmployerNames
    )
    return {
      position: pos,
      sanitizedTitle,
      city: enriched?.primaryCity || pos.location || null,
      prepared: prepareMatchingPosition(pos),
    }
  })

  const employerEmailRows = await Promise.resolve()
    .then(() =>
      prisma.employerEmailHistory?.findMany({
        where: {
          candidateId: { not: null },
          OR: [
            { positionId: { in: targetPositionIds } },
            ...(targetEmployerIds.length > 0 ? [{ employerId: { in: targetEmployerIds } }] : []),
          ],
        },
        select: {
          candidateId: true,
          positionId: true,
          employerId: true,
          sentAt: true,
        },
      })
    )
    .then((rows) => rows ?? [])
    .catch(() => [])

  const sentPositionsByCandidate = new Map<string, Set<string>>()
  const sentEmployersByCandidate = new Map<string, Set<string>>()
  const latestEmployerSendAtByCandidate = new Map<string, Date>()

  for (const row of employerEmailRows) {
    if (!row.candidateId) continue
    if (row.positionId) {
      let posSet = sentPositionsByCandidate.get(row.candidateId)
      if (!posSet) {
        posSet = new Set()
        sentPositionsByCandidate.set(row.candidateId, posSet)
      }
      posSet.add(row.positionId)
    }
    if (row.employerId) {
      let empSet = sentEmployersByCandidate.get(row.candidateId)
      if (!empSet) {
        empSet = new Set()
        sentEmployersByCandidate.set(row.candidateId, empSet)
      }
      empSet.add(row.employerId)
    }
    if (row.sentAt instanceof Date) {
      const prev = latestEmployerSendAtByCandidate.get(row.candidateId)
      if (!prev || row.sentAt > prev) {
        latestEmployerSendAtByCandidate.set(row.candidateId, row.sentAt)
      }
    }
  }

  const targetCityReference =
    payload.city?.trim() ||
    (openJobsSummary.length > 0 && openJobsSummary[0].city ? openJobsSummary[0].city : null)

  type RankedPoolCandidate = {
    candidateId: string
    name: string
    maskedName: string
    city: string | null
    distanceToTargetCityKm: number | null
    estimatedTravelMinutes: null
    distanceSummaryHe: string | null
    inPriorityBelt: boolean
    domain: CrmCampaignDomainKey | null
    domainLabelHe: string | null
    lastRole: string | null
    detectedRolesHe: string[]
    warehouseExperienceYears: number | null
    totalExperienceYears: number | null
    forkliftLicense: ReturnType<typeof extractForkliftLicenseSummary>
    drivingLicense: ReturnType<typeof extractDrivingLicenseSummary>
    crmStatus: MuseCrmCandidateStatusHe
    crmStatusCode: MuseCrmCandidateStatusCode
    enteredAt: string
    lastContactAt: string | null
    matchScore: number
    bestMatchStatus: 'matched' | 'review'
    matchingJobs: Array<{
      jobId: string
      title: string
      city: string | null
      score: number
      matchStatus: 'matched' | 'review'
      reasons: string[]
      alreadySentToJob: boolean
      sameEmployerHistory: boolean
    }>
    flags: {
      alreadySentToJob: boolean
      sentJobIds: string[]
      alreadyInProcessWithEmployer: boolean
      didNotAnswerPreviously: boolean
      requestedUnsubscribe: boolean
    }
    phoneMasked: string | null
    phone: string | null
    whatsappPhone972: string | null
    _sortHasUnsentJob: boolean
    _sortFreshnessMs: number
  }

  const PAGE_SIZE = 100
  let cursor: string | undefined
  let totalScannedCandidates = 0
  let totalMatchedCandidates = 0
  let excludedPlaced = 0
  let excludedInActiveProcess = 0
  let excludedUnsubscribed = 0
  const rankedPool: RankedPoolCandidate[] = []

  const sortRankedCandidates = (a: RankedPoolCandidate, b: RankedPoolCandidate): number => {
    if (a.flags.requestedUnsubscribe !== b.flags.requestedUnsubscribe) {
      return a.flags.requestedUnsubscribe ? 1 : -1
    }
    if (a._sortHasUnsentJob !== b._sortHasUnsentJob) {
      return a._sortHasUnsentJob ? -1 : 1
    }
    if (b.matchScore !== a.matchScore) {
      return b.matchScore - a.matchScore
    }
    const aMatchedRank = a.bestMatchStatus === 'matched' ? 0 : 1
    const bMatchedRank = b.bestMatchStatus === 'matched' ? 0 : 1
    if (aMatchedRank !== bMatchedRank) {
      return aMatchedRank - bMatchedRank
    }
    if (a.inPriorityBelt !== b.inPriorityBelt) {
      return a.inPriorityBelt ? -1 : 1
    }
    if (b._sortFreshnessMs !== a._sortFreshnessMs) {
      return b._sortFreshnessMs - a._sortFreshnessMs
    }
    return a.candidateId.localeCompare(b.candidateId)
  }

  while (true) {
    const page = await prisma.candidate.findMany({
      take: PAGE_SIZE,
      orderBy: { id: 'asc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        name: true,
        city: true,
        phone: true,
        alternatePhone: true,
        currentTitle: true,
        currentCompany: true,
        yearsOfExperience: true,
        skills: true,
        resume: true,
        notes: true,
        manualSummary: true,
        unsubscribed: true,
        unsubscribedAt: true,
        hiredAt: true,
        employmentStatus: true,
        inProcessPositionId: true,
        inProcessAt: true,
        interviewDate: true,
        source: true,
        createdAt: true,
        lastWhatsAppSentAt: true,
        tags: { select: { id: true, name: true, color: true } },
        applications: {
          select: {
            id: true,
            positionId: true,
            status: true,
            appliedAt: true,
            updatedAt: true,
            position: { select: { employerId: true } },
          },
        },
        interviews: {
          select: {
            id: true,
            status: true,
            scheduledAt: true,
            createdAt: true,
            notes: true,
            feedback: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
        whatsAppLogs: {
          select: {
            positionId: true,
            sentAt: true,
          },
          orderBy: { sentAt: 'desc' },
          take: 20,
        },
        communications: {
          select: {
            type: true,
            body: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
        candidateNotes: {
          select: {
            content: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    })

    if (!page || page.length === 0) break

    for (const cand of page) {
      totalScannedCandidates += 1

      const apps = cand.applications ?? []
      const interviews = cand.interviews ?? []
      const waLogs = cand.whatsAppLogs ?? []
      const comms = cand.communications ?? []
      const cNotes = cand.candidateNotes ?? []
      const tags = cand.tags ?? []

      const lifecycle = resolveCandidateCrmStatusForMuse({
        hiredAt: cand.hiredAt,
        employmentStatus: cand.employmentStatus,
        inProcessPositionId: cand.inProcessPositionId,
        inProcessAt: cand.inProcessAt,
        applications: apps,
        interviews,
      })

      if (lifecycle.statusCode === 'placed' && !allowPlaced) {
        excludedPlaced += 1
        continue
      }
      if (lifecycle.statusCode === 'in_process' && !allowInProcess) {
        excludedInActiveProcess += 1
        continue
      }

      const internalNotesText = [
        cand.notes ?? '',
        cand.manualSummary ?? '',
        ...tags.map((t) => t.name),
        ...cNotes.map((n) => n.content),
        ...comms.map((c) => c.body),
        ...interviews.flatMap((iv) => [iv.notes ?? '', iv.feedback ?? '']),
      ].join('\n')

      const requestedUnsubscribe = Boolean(
        cand.unsubscribed || cand.unsubscribedAt || UNSUBSCRIBE_EVIDENCE_RE.test(internalNotesText)
      )

      if (payload.excludeUnsubscribed && requestedUnsubscribe) {
        excludedUnsubscribed += 1
        continue
      }

      const preparedCandidate = prepareMatchingCandidate(cand)
      const normalizedCurrentCompany = normalizeMatchingText(cand.currentCompany ?? '')
      const emailSentPositions = sentPositionsByCandidate.get(cand.id) ?? new Set<string>()
      const emailSentEmployers = sentEmployersByCandidate.get(cand.id) ?? new Set<string>()

      const evaluatedJobs: Array<{
        jobId: string
        title: string
        city: string | null
        match: EvidenceMatch
        priority: number
        openings: number
        alreadySentToJob: boolean
        sameEmployerHistory: boolean
      }> = []

      for (const jobEntry of preparedJobs) {
        const match = evaluatePreparedMatch(preparedCandidate, jobEntry.prepared, {
          maxDistanceKm: effectiveRadiusKm,
          asOf: now,
        })
        if (!isSuggestedMatch(match)) continue

        const posId = jobEntry.position.id
        const empId = jobEntry.position.employerId
        const empNorm = normalizeMatchingText(jobEntry.position.employer?.name ?? '')

        const alreadySentToJob = Boolean(
          cand.inProcessPositionId === posId ||
            emailSentPositions.has(posId) ||
            apps.some((a) => a.positionId === posId) ||
            waLogs.some((w) => w.positionId === posId)
        )

        const sameEmployerHistory = Boolean(
          (empId &&
            (emailSentEmployers.has(empId) ||
              apps.some((a) => a.position?.employerId === empId))) ||
            (normalizedCurrentCompany && empNorm && normalizedCurrentCompany === empNorm)
        )

        evaluatedJobs.push({
          jobId: posId,
          title: jobEntry.sanitizedTitle,
          city: jobEntry.city,
          match,
          priority: jobEntry.position.priority ?? 0,
          openings: jobEntry.position.openings ?? 1,
          alreadySentToJob,
          sameEmployerHistory,
        })
      }

      if (evaluatedJobs.length === 0) continue
      totalMatchedCandidates += 1

      evaluatedJobs.sort((a, b) => {
        const aBlocked = a.alreadySentToJob || a.sameEmployerHistory
        const bBlocked = b.alreadySentToJob || b.sameEmployerHistory
        if (aBlocked !== bBlocked) return aBlocked ? 1 : -1
        const cmp = compareEvidenceMatches(a.match, b.match)
        if (cmp !== 0) return cmp
        if (b.priority !== a.priority) return b.priority - a.priority
        return b.openings - a.openings
      })

      const primaryJob = evaluatedJobs[0]
      const hasUnsentJob = evaluatedJobs.some((j) => !j.alreadySentToJob && !j.sameEmployerHistory)

      const sentJobIds = [
        ...new Set(
          evaluatedJobs
            .filter((j) => j.alreadySentToJob)
            .map((j) => j.jobId)
            .concat(
              [...emailSentPositions].filter((id) => targetPositionIdSet.has(id)),
              apps.map((a) => a.positionId).filter((id) => targetPositionIdSet.has(id)),
              waLogs
                .map((w) => w.positionId)
                .filter((id): id is string => Boolean(id && targetPositionIdSet.has(id)))
            )
        ),
      ]

      const alreadyInProcessWithEmployer = Boolean(
        lifecycle.statusCode === 'in_process' ||
          evaluatedJobs.some((j) => j.sameEmployerHistory)
      )

      const didNotAnswerPreviously = Boolean(
        interviews.some((iv) => (iv.status || '').toUpperCase() === 'NO_SHOW') ||
          NO_ANSWER_EVIDENCE_RE.test(internalNotesText)
      )

      const contactTimestampsMs: number[] = []
      if (cand.lastWhatsAppSentAt instanceof Date) {
        contactTimestampsMs.push(cand.lastWhatsAppSentAt.getTime())
      }
      for (const w of waLogs) {
        if (w.sentAt instanceof Date) contactTimestampsMs.push(w.sentAt.getTime())
      }
      for (const comm of comms) {
        if (comm.type !== 'NOTE' && comm.createdAt instanceof Date) {
          contactTimestampsMs.push(comm.createdAt.getTime())
        }
      }
      for (const iv of interviews) {
        if (iv.createdAt instanceof Date) contactTimestampsMs.push(iv.createdAt.getTime())
      }
      const latestEmpSend = latestEmployerSendAtByCandidate.get(cand.id)
      if (latestEmpSend) contactTimestampsMs.push(latestEmpSend.getTime())
      if (cand.source?.toUpperCase().includes('WHATSAPP') && cand.createdAt instanceof Date) {
        contactTimestampsMs.push(cand.createdAt.getTime())
      }

      const lastContactMs =
        contactTimestampsMs.length > 0 ? Math.max(...contactTimestampsMs) : null
      const enteredMs = cand.createdAt instanceof Date ? cand.createdAt.getTime() : 0
      const freshnessMs = lastContactMs ?? enteredMs

      const candidateCity = preparedCandidate.resolvedCity
      let distanceToTargetCityKm: number | null = null
      if (candidateCity && targetCityReference) {
        if (
          normalizeLocalityComplete(candidateCity) ===
          normalizeLocalityComplete(targetCityReference)
        ) {
          distanceToTargetCityKm = 0
        } else {
          distanceToTargetCityKm = getDistanceKm(candidateCity, targetCityReference)
        }
      }

      const distanceSummaryHe =
        distanceToTargetCityKm === 0 && targetCityReference
          ? `אותה עיר (${targetCityReference})`
          : distanceToTargetCityKm !== null && targetCityReference
            ? `~${distanceToTargetCityKm} ק"מ אווירי מ${targetCityReference}`
            : null

      const inPriorityBelt = isCityInTargetPriorityBelt(
        candidateCity,
        targetCityReference,
        distanceToTargetCityKm
      )

      const { domain: candDomain, domainLabelHe: candDomainLabelHe, detectedRolesHe } =
        inferCandidateDomainAndRoles(preparedCandidate)
      const warehouseExperienceYears = extractWarehouseExperienceYears(
        cand,
        preparedCandidate,
        candDomain,
        now
      )
      const forkliftLicense = extractForkliftLicenseSummary(preparedCandidate)
      const drivingLicense = extractDrivingLicenseSummary(preparedCandidate)

      const maskedName = formatCandidatePrivacyName(cand.name, allEmployerNames)
      const rawPhone = cand.phone?.trim() || cand.alternatePhone?.trim() || null
      const phoneMasked = rawPhone ? maskPhone(rawPhone) : null
      const allowFullContact = Boolean(payload.includeContact && !requestedUnsubscribe && rawPhone)

      const sanitizedLastRole = cand.currentTitle?.trim()
        ? sanitizeEmployerNamesFromText(cand.currentTitle.trim(), allEmployerNames)
        : null

      rankedPool.push({
        candidateId: cand.id,
        name: allowFullContact
          ? sanitizeEmployerNamesFromText(cand.name.trim(), allEmployerNames)
          : maskedName,
        maskedName,
        city: candidateCity,
        distanceToTargetCityKm,
        estimatedTravelMinutes: null,
        distanceSummaryHe,
        inPriorityBelt,
        domain: candDomain,
        domainLabelHe: candDomainLabelHe,
        lastRole: sanitizedLastRole,
        detectedRolesHe: detectedRolesHe.slice(0, 5),
        warehouseExperienceYears,
        totalExperienceYears: cand.yearsOfExperience ?? null,
        forkliftLicense,
        drivingLicense,
        crmStatus: lifecycle.statusHe,
        crmStatusCode: lifecycle.statusCode,
        enteredAt: cand.createdAt instanceof Date ? cand.createdAt.toISOString() : now.toISOString(),
        lastContactAt: lastContactMs !== null ? new Date(lastContactMs).toISOString() : null,
        matchScore: primaryJob.match.score,
        bestMatchStatus: primaryJob.match.status === 'matched' ? 'matched' : 'review',
        matchingJobs: evaluatedJobs.slice(0, 6).map((j) => ({
          jobId: j.jobId,
          title: j.title,
          city: j.city,
          score: j.match.score,
          matchStatus: j.match.status === 'matched' ? 'matched' : 'review',
          reasons: buildShortMuseMatchReasons(j.match, allEmployerNames),
          alreadySentToJob: j.alreadySentToJob,
          sameEmployerHistory: j.sameEmployerHistory,
        })),
        flags: {
          alreadySentToJob: sentJobIds.length > 0,
          sentJobIds,
          alreadyInProcessWithEmployer,
          didNotAnswerPreviously,
          requestedUnsubscribe,
        },
        phoneMasked,
        phone: allowFullContact ? rawPhone : null,
        whatsappPhone972: allowFullContact ? normalizeMobileForWhatsApp(rawPhone) : null,
        _sortHasUnsentJob: hasUnsentJob,
        _sortFreshnessMs: freshnessMs,
      })
    }

    rankedPool.sort(sortRankedCandidates)
    if (rankedPool.length > effectiveLimit) {
      rankedPool.splice(effectiveLimit)
    }

    cursor = page[page.length - 1].id
    if (page.length < PAGE_SIZE) break
  }

  const finalCandidates = rankedPool.slice(0, effectiveLimit).map(
    ({ _sortHasUnsentJob: _u, _sortFreshnessMs: _f, ...publicCandidate }) => publicCandidate
  )

  if (payload.includeContact) {
    const exposedPhoneCount = finalCandidates.filter((c) => Boolean(c.phone)).length
    await Promise.resolve()
      .then(() =>
        prisma.activityLog?.create({
          data: {
            type: 'MUSE_BRIDGE_CONTACT_REVEAL',
            description: `Muse bridge evaluate_candidate_matches requested includeContact=true (returned ${exposedPhoneCount} phones)`,
            metadata: JSON.stringify({
              city: payload.city ?? null,
              domain: payload.domain ?? null,
              returnedCandidates: finalCandidates.length,
              returnedPhones: exposedPhoneCount,
            }),
          },
        })
      )
      .catch(() => null)
  }

  return {
    ok: true,
    httpStatus: 200,
    action: payload.action,
    mode: 'pool' as const,
    filters: {
      city: payload.city ?? null,
      domain: payload.domain ?? null,
      search: payload.search ?? null,
      jobIds: payload.jobIds ?? null,
      radiusKm: effectiveRadiusKm,
      limit: effectiveLimit,
      includeContact: payload.includeContact,
      includeInProcess: allowInProcess,
      includeHired: allowPlaced,
    },
    privacyNoticeHe: payload.includeContact
      ? 'טלפונים מלאים הוחזרו לפי includeContact=true (לשימוש אך ורק לאחר אישור מפורש של אבירן בצ׳אט; שום הודעה לא נשלחת אוטומטית).'
      : 'פרטי קשר ממוסכים כברירת מחדל (שם פרטי + אות ראשונה של משפחה, טלפון ממוסך, ללא קו"ח/מסמכים).',
    openJobsCount: openJobsSummary.length,
    totalOpenings: openJobsSummary.reduce((sum, j) => sum + j.openings, 0),
    openJobs: openJobsSummary,
    totalScannedCandidates,
    totalMatchedCandidates,
    excludedCounts: {
      placed: excludedPlaced,
      inActiveProcess: excludedInActiveProcess,
      unsubscribed: excludedUnsubscribed,
    },
    candidates: finalCandidates,
  }
}

export async function runMuseBridgeSyncAction(
  payload: z.infer<typeof museBridgePostBodySchema>
) {
  if (payload.action === 'sync_recent_capi_signals') {
    const result = await syncRecentCrmSignalsToMetaCapi({
      daysBack: payload.daysBack,
      testEventCode: payload.testEventCode,
    })
    return {
      ok: result.ok,
      httpStatus: result.ok ? 200 : 502,
      action: payload.action,
      sentEventsCount: result.sentEventsCount,
      eventsReceivedByMeta: result.eventsReceivedByMeta,
      breakdown: result.breakdown,
      ...(result.ok ? {} : { code: 'META_SYNC_UPSTREAM_FAILED' }),
    }
  }

  if (payload.action === 'sync_custom_audience') {
    const audienceResult = await syncQualifiedCandidatesToMetaAudience({
      audienceName: payload.audienceName,
      maxCandidates: payload.maxCandidates,
    })
    return {
      ok: audienceResult.ok,
      httpStatus: audienceResult.ok ? 200 : 502,
      action: payload.action,
      audienceId: audienceResult.audienceId ?? null,
      audienceName: audienceResult.audienceName,
      uploadedCandidatesCount: audienceResult.uploadedCandidatesCount,
      numReceivedByMeta: audienceResult.numReceivedByMeta ?? 0,
      ...(audienceResult.ok ? {} : { code: 'META_AUDIENCE_SYNC_FAILED' }),
    }
  }

  if (payload.action === 'ingest_whatsapp_lead') {
    let documentInput: { fileName: string; mimeType?: string | null; buffer: Buffer } | null = null
    if (payload.resumeFile) {
      const cleanBase64 = payload.resumeFile.contentBase64.replace(/^data:[^;]+;base64,/, '')
      const buf = Buffer.from(cleanBase64, 'base64')
      if (buf.byteLength === 0 || buf.byteLength > WHATSAPP_MAX_MEDIA_BYTES) {
        return {
          ok: false,
          httpStatus: 400,
          action: payload.action,
          code: 'INVALID_RESUME_FILE_SIZE',
        }
      }
      documentInput = {
        fileName: payload.resumeFile.fileName,
        mimeType: payload.resumeFile.mimeType || null,
        buffer: buf,
      }
    }

    const ingestRes = await ingestWhatsAppCandidateLead({
      channel: 'muse_bridge',
      messageId: payload.messageId || null,
      senderPhone: payload.phone,
      profileName: payload.name || null,
      messageText: payload.messageText || null,
      adReferral: payload.adReferral
        ? {
            sourceType: payload.adReferral.sourceType || 'ad',
            sourceId: payload.adReferral.adId || null,
            campaignId: payload.adReferral.campaignId || null,
            adsetId: payload.adReferral.adsetId || null,
            headline: payload.adReferral.headline || null,
            body: payload.adReferral.body || null,
            sourceUrl: payload.adReferral.sourceUrl || null,
            ctwaClid: payload.adReferral.ctwaClid || null,
          }
        : null,
      document: documentInput,
    })

    return {
      ...ingestRes,
      httpStatus: 200,
      postAction: payload.action,
    }
  }

  // תאימות לאחור: כשמועבר candidateId בודד ללא פילטרים של מאגר
  const hasPoolScope = Boolean(
    payload.city || payload.domain || payload.search || (payload.jobIds && payload.jobIds.length > 0)
  )
  if (payload.candidateId && !hasPoolScope) {
    const singleLimit = Math.min(payload.limit ?? 5, 50)
    const [scan, crmData] = await Promise.all([
      getCandidateMatchScan(payload.candidateId),
      loadActiveEnrichedCrmPositions(false),
    ])

    if (!scan) {
      return {
        ok: false,
        httpStatus: 404,
        action: payload.action,
        code: 'CANDIDATE_NOT_FOUND',
      }
    }

    const knownBrands = crmData.knownEmployerNames
    const pool =
      scan.suggested.length > 0 ? scan.suggested : scan.scored.filter((i) => i.match.score > 0)
    const topMatches = pool
      .slice(0, singleLimit)
      .map(({ position, match, isBlocked, hasApplied }) => ({
        positionId: position.id,
        title: sanitizeEmployerNamesFromText(position.title, [
          ...knownBrands,
          ...(position.employer?.name ? [position.employer.name] : []),
        ]),
        location: position.location,
        salaryRange: position.salaryRange,
        score: match.score,
        matchStatus: match.status,
        distanceKm: match.location.distanceKm,
        isNationwide: match.location.isNationwide,
        matchingTags: matchingTagsFromEvidence(position.tags ?? [], match).map((t) => t.name),
        strengths: match.strengths.slice(0, 3),
        weaknesses: match.weaknesses.slice(0, 2),
        isBlocked,
        hasApplied,
      }))

    return {
      ok: true,
      httpStatus: 200,
      action: payload.action,
      candidateId: payload.candidateId,
      candidateCity: scan.candidate.city ?? null,
      totalScannedPositions: scan.totalScanned,
      totalSuggestedMatches: scan.suggested.length,
      matches: topMatches,
    }
  }

  return evaluateMuseCandidatePoolMatches(payload)
}
