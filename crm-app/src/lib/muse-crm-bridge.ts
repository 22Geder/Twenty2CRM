import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'
import { z } from 'zod'
import {
  CRM_CAMPAIGN_DOMAINS,
  clusterSmartCrmPositions,
  filterAndRankEnrichedPositions,
  loadActiveEnrichedCrmPositions,
  sanitizeEmployerNamesFromText,
  type CrmCampaignDomainKey,
} from './crm-campaign-intelligence'
import {
  META_AD_ACCOUNT_ID,
  META_PIXEL_ID,
  buildMetaCrmIntelligenceSnapshot,
  getCrmRecruitmentMemoryAndCalendar,
  syncQualifiedCandidatesToMetaAudience,
  syncRecentCrmSignalsToMetaCapi,
} from './meta-crm-bridge'

export const MUSE_BRIDGE_LIMITS = {
  minApiKeyLength: 16,
  rateWindowMs: 60_000,
  requestsPerWindow: 30,
  maxTrackedClients: 1_000,
  maxPositionsLimit: 100,
  defaultPositionsLimit: 40,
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

export const museBridgePostBodySchema = z.discriminatedUnion('action', [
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
])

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

export async function buildMuseBridgeSnapshotPayload(input: {
  domain?: CrmCampaignDomainKey
  city?: string
  search?: string
  includePositions: boolean
  limit: number
  daysBack: number
}) {
  const [crmData, rawSnapshot, memory] = await Promise.all([
    loadActiveEnrichedCrmPositions(false),
    buildMetaCrmIntelligenceSnapshot(),
    getCrmRecruitmentMemoryAndCalendar({
      daysBack: input.daysBack,
      upcomingDays: 14,
      limit: 50,
    }),
  ])

  const knownBrands = crmData.knownEmployerNames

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

  return {
    ok: true,
    generatedAt: rawSnapshot.generatedAt,
    campaignGuardrails: MUSE_CAMPAIGN_GUARDRAILS,
    snapshot: {
      ...publicSnapshot,
      metaStatus: rawSnapshot.metaConnected ? 'connected' : 'disconnected',
    },
    clusters: clusterRes.clusters.slice(0, 15).map((cluster) => ({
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
      action: payload.action,
      sentEventsCount: result.sentEventsCount,
      eventsReceivedByMeta: result.eventsReceivedByMeta,
      breakdown: result.breakdown,
      ...(result.ok ? {} : { code: 'META_SYNC_UPSTREAM_FAILED' }),
    }
  }

  const audienceResult = await syncQualifiedCandidatesToMetaAudience({
    audienceName: payload.audienceName,
    maxCandidates: payload.maxCandidates,
  })
  return {
    ok: audienceResult.ok,
    action: payload.action,
    audienceId: audienceResult.audienceId ?? null,
    audienceName: audienceResult.audienceName,
    uploadedCandidatesCount: audienceResult.uploadedCandidatesCount,
    numReceivedByMeta: audienceResult.numReceivedByMeta ?? 0,
    ...(audienceResult.ok ? {} : { code: 'META_AUDIENCE_SYNC_FAILED' }),
  }
}
