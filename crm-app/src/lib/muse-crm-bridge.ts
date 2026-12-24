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
} from './crm-campaign-intelligence'
import {
  META_AD_ACCOUNT_ID,
  META_PIXEL_ID,
  buildMetaCrmIntelligenceSnapshot,
  getCrmRecruitmentMemoryAndCalendar,
  syncQualifiedCandidatesToMetaAudience,
  syncRecentCrmSignalsToMetaCapi,
} from './meta-crm-bridge'
import { getCandidateMatchScan, matchingTagsFromEvidence } from './matching-api'
import {
  DOMAIN_KEYS,
  MUSE_PAGE_LIMITS,
  candidateFilterShape,
  contactShape,
  buildCandidateProfile,
  contactOf,
  evaluateMuseCandidatePoolMatches,
  pageShape,
  readProfiles,
  withContact,
  scopeShape,
} from './muse-candidate-pool'
import {
  candidateHistory,
  candidateHistorySchema,
  jobPipeline,
  jobPipelineSchema,
  listCandidates,
  listCandidatesSchema,
  listJobs,
  listJobsSchema,
  recruiterReportData,
  recruiterReportSchema,
} from './muse-read-api'
import { auditContactReveal, buildScrubber } from './muse-privacy'
import { createCandidate, createCandidateSchema } from './muse-candidate-write'
import {
  addCandidateToJobPipeline,
  addCandidateToJobPipelineSchema,
  scheduleInterview,
  scheduleInterviewSchema,
  updateCandidateProcessStatus,
  updateCandidateProcessStatusSchema,
} from './muse-process-write'
import {
  closeJob,
  closeJobSchema,
  createJob,
  createJobSchema,
  updateJob,
  updateJobSchema,
} from './muse-job-write'
import {
  STORY_BACKFILL_DEFAULT_LIMIT,
  STORY_BACKFILL_MAX_LIMIT,
  backfillCandidateStories,
} from './candidate-story'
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

const evaluateCandidateMatchesSchema = z.object({
  action: z.literal('evaluate_candidate_matches'),
  candidateId: z.string().trim().uuid().optional(),
  ...scopeShape,
  radiusKm: z.number().int().min(1).max(50).optional().default(20),
  ...pageShape,
  sortBy: z.enum(['score', 'enteredAt']).optional().default('score'),
  ...candidateFilterShape,
  ...contactShape,
  includeInProcess: z.boolean().optional().default(false),
  includeHired: z.boolean().optional().default(false),
  includeActiveOrHired: z.boolean().optional().default(false),
  refresh: z.boolean().optional(),
})

const backfillCandidateStoriesSchema = z.object({
  action: z.literal('backfill_candidate_stories'),
  // מילוי אחורה מוגבל בלבד: ברירת מחדל 20, מקסימום 50 למנה.
  // scope=recent90 (ברירת מחדל, גם בלי scope): כל הארץ, נכנסו ב־90 יום. scope=all: כל המאגר עם CV.
  limit: z.number().int().min(1).max(STORY_BACKFILL_MAX_LIMIT).optional().default(STORY_BACKFILL_DEFAULT_LIMIT),
  scope: z.enum(['recent90', 'all']).optional().default('recent90'),
})

const toDocSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })

export const MUSE_BRIDGE_CAPABILITIES = {
  version: '2.0',
  schemaVersion: '3.0',
  getQueryFilters: ['domain', 'city', 'search', 'includePositions', 'limit', 'daysBack'],
  postActions: [
    'sync_recent_capi_signals',
    'sync_custom_audience',
    'ingest_whatsapp_lead',
    'evaluate_candidate_matches',
    'list_candidates',
    'list_jobs',
    'candidate_history',
    'job_pipeline',
    'recruiter_report_data',
    'backfill_candidate_stories',
    'create_job',
    'create_candidate',
    'update_job',
    'close_job',
    'add_candidate_to_job_pipeline',
    'update_candidate_process_status',
    'schedule_interview',
  ],
  readOnlyActions: ['evaluate_candidate_matches', 'list_candidates', 'list_jobs', 'candidate_history', 'job_pipeline', 'recruiter_report_data'],
  postActionSchemas: {
    list_candidates: {
      descriptionHe:
        'כל המועמדים בעימוד, עם סינון לפי עיר/רדיוס/תחום/סטטוס/מלגזה/תאריך כניסה. city בלי radiusKm = רק תושבי העיר. includeContact=true (אישור אבירן) מחזיר fullName/phone/whatsappPhone972/email.',
      example: { action: 'list_candidates', city: 'אשדוד', onlyNew: true, limit: 200, offset: 0 },
      jsonSchema: toDocSchema(listCandidatesSchema),
    },
    list_jobs: {
      descriptionHe: 'משרות פתוחות עם תקנים, שכר, דרישות, הסעות ו-tags. employerName/employerId פנימיים ל-Muse בלבד ואסור לפרסם אותם.',
      example: { action: 'list_jobs', city: 'אשדוד', domain: 'warehouse_logistics' },
      jsonSchema: toDocSchema(listJobsSchema),
    },
    create_job: {
      descriptionHe: 'יצירת משרה (או מעסיק חדש עם employerName+employerEmail) רק עם approved=true ואישור אבירן. tags[] נשמר דרך מנגנון התגיות הקיים (mergeAutoTags, בלי כפילות). כפילות מעסיק+כותרת+עיר מחזירה את הקיימת בלי ליצור. נרשם יומן ביקורת.',
      required: ['action', 'approved', 'title', 'city', 'employerId|employerName'],
      example: { action: 'create_job', approved: true, employerId: '<employerId>', title: 'מחסנאי/ת', city: 'אשדוד', openings: 2, salaryRange: '48 ש"ח לשעה', tags: ['מחסן', 'מלגזה'] },
      jsonSchema: toDocSchema(createJobSchema),
    },
    create_candidate: {
      descriptionHe: 'יצירת מועמד עם קורות חיים (resumeText או resumeFile base64 pdf/docx/doc/txt עד 10MB) רק עם approved=true ואישור אבירן. כפילות לפי טלפון/מייל מחזירה קיים בלי ליצור; עדכון רק עם updateExisting=true. story נבנה אוטומטית, מוחזרים candidateId והתאמות בלי שם מעסיק. הרשאת עובדים כן, בלי קמפיינים.',
      required: ['action', 'approved', 'name', 'phone|email', 'resumeText|resumeFile'],
      example: { action: 'create_candidate', approved: true, name: 'ישראל ישראלי', phone: '0501234567', city: 'אשדוד', source: 'facebook_group', resumeText: '<טקסט קורות חיים>' },
      jsonSchema: toDocSchema(createCandidateSchema),
    },
    update_job: {
      descriptionHe: 'עדכון שדות משרה קיימת לפי jobId רק עם approved=true ואישור אבירן. tags[] מתמזג לתגיות הקיימות בלי כפילות ובלי הסרה. לא מוחק ולא משנה סטטוס פעיל/סגור. נרשם יומן ביקורת before/after.',
      required: ['action', 'approved', 'jobId'],
      example: { action: 'update_job', approved: true, jobId: '<jobId>', openings: 3, salaryRange: '50 ש"ח לשעה', tags: ['מחסן'] },
      jsonSchema: toDocSchema(updateJobSchema),
    },
    close_job: {
      descriptionHe: 'סגירת משרה לפי jobId רק עם approved=true ואישור אבירן: active=false ו-closedAt, בלי מחיקה. סגירה חוזרת בטוחה.',
      required: ['action', 'approved', 'jobId'],
      example: { action: 'close_job', approved: true, jobId: '<jobId>' },
      jsonSchema: toDocSchema(closeJobSchema),
    },
    add_candidate_to_job_pipeline: {
      descriptionHe: 'הכנסת מועמד לתהליך משרה רק עם approved=true ואישור אבירן: יוצר/מעדכן Application ל-IN_PROCESS, מסמן מועמד בתהליך, יומן ביקורת עם מי ביצע (אבירן/עובדים), כפילות בטוחה, בלי מחיקה. הרשאת עובדים כן, בלי קמפיינים.',
      required: ['action', 'approved', 'candidateId', 'jobId'],
      example: { action: 'add_candidate_to_job_pipeline', approved: true, candidateId: '<candidateId>', jobId: '<jobId>' },
      jsonSchema: toDocSchema(addCandidateToJobPipelineSchema),
    },
    update_candidate_process_status: {
      descriptionHe: 'עדכון סטטוס תהליך מועמד במשרה רק עם approved=true ואישור אבירן: status=in_process/accepted/dropped (או בעברית בתהליך/התקבל/נפל). התקבל מסמן HIRED+EMPLOYED+hiredAt+מעסיק מהמשרה; נפל מסמן REJECTED עם סיבה, ואם יש תהליך אחר פעיל המועמד נשאר בתהליך שם. יומן ביקורת, בלי מחיקה. הרשאת עובדים כן.',
      required: ['action', 'approved', 'candidateId', 'jobId', 'status'],
      example: { action: 'update_candidate_process_status', approved: true, candidateId: '<candidateId>', jobId: '<jobId>', status: 'accepted' },
      jsonSchema: toDocSchema(updateCandidateProcessStatusSchema),
    },
    schedule_interview: {
      descriptionHe: 'קביעת ראיון רק עם approved=true ואישור אבירן: שומר Interview במערכת, מכניס לתהליך אם צריך, מעדכן interviewDate ומסנכרן ליומני הצוות המחוברים. scheduledAt בפורמט ISO עם אזור זמן. זימון למועמד רק עם sendInviteToCandidate=true מפורש. כפילות אותו מועמד+משרה+זמן בטוחה, בלי מחיקה. הרשאת עובדים כן.',
      required: ['action', 'approved', 'candidateId', 'jobId', 'scheduledAt'],
      example: { action: 'schedule_interview', approved: true, candidateId: '<candidateId>', jobId: '<jobId>', scheduledAt: '2026-12-25T10:00:00+02:00', durationMinutes: 60, type: 'ONSITE', location: 'אשדוד' },
      jsonSchema: toDocSchema(scheduleInterviewSchema),
    },
    candidate_history: {
      descriptionHe: 'היסטוריית תהליכים לכל מועמד (משרה, תאריך, סטטוס) בלי שם מעסיק.',
      example: { action: 'candidate_history', candidateIds: ['<candidateId>'] },
      jsonSchema: toDocSchema(candidateHistorySchema),
    },
    job_pipeline: {
      descriptionHe: 'לכל משרה פתוחה: מי בתהליך, מי נשלח למעסיק, מי הושם ומי נדחה.',
      example: { action: 'job_pipeline', city: 'אשדוד' },
      jsonSchema: toDocSchema(jobPipelineSchema),
    },
    recruiter_report_data: {
      descriptionHe: 'נתוני דוח מגייסים לפי עיר ותחום או jobIds: משרות, מי פנוי, מי בתהליך ולאן, ומשרות מומלצות לכל מועמד.',
      required: ['action'],
      atLeastOneScopeOf: ['city', 'domain', 'search', 'jobIds'],
      example: { action: 'recruiter_report_data', city: 'אשדוד', domain: 'warehouse_logistics', limit: 500 },
      jsonSchema: toDocSchema(recruiterReportSchema),
    },
    backfill_candidate_stories: {
      descriptionHe:
        'מילוי אחורה מוגבל של הבנת story v2: scope=recent90 כל הארץ נכנסו ב־90 יום (ברירת מחדל), scope=all כל המאגר עם CV. אין story תקין מהגרסה הנוכחית או שה־hash שונה. ברירת מחדל 20, מקסימום 50, עיבוד סדרתי, עצירה בכשלונות רצופים. מחזיר scope/totalInScope/eligible/processed/filled/skipped/failed/remainingEligible/coverage/stoppedEarly.',
      required: ['action'],
      example: { action: 'backfill_candidate_stories', limit: 20, scope: 'recent90' },
      jsonSchema: toDocSchema(backfillCandidateStoriesSchema),
    },
    evaluate_candidate_matches: {
      descriptionHe:
        'התאמת מועמדים מהמאגר למשרות פתוחות לפי עיר/תחום/משרות (או מועמד בודד לפי candidateId), עם עימוד offset/limit, מיון וסינון. ללא קו"ח/מסמכים/שמות מעסיקים.',
      privacyGuardrails: {
        defaultNameFormat: 'first_name_plus_last_initial',
        defaultPhoneFormat: 'masked_last4',
        includeContactDefault: false,
        requireExplicitOwnerApprovalForContact: true,
        includeContactTrueReturns: ['fullName', 'phone', 'whatsappPhone972', 'email'],
        optionalNarrowing: 'contactCandidateIds',
        unsubscribedAlwaysMasked: true,
        neverReturnsResumeOrDocuments: true,
        neverExposesEmployerNames: true,
        neverSendsMessagesAutomatically: true,
      },
      poolModeRequest: {
        required: ['action'],
        atLeastOneScopeOf: ['city', 'domain', 'search', 'jobIds'],
        maxLimit: MUSE_PAGE_LIMITS.max,
        paging: 'offset + limit; התשובה מחזירה totalMatchedCandidates, hasMore, nextOffset',
        sortBy: { score: 'ציון ואז candidateId (מי שביקש הסרה בסוף)', enteredAt: 'כניסה למאגר מהחדש לישן' },
        example: {
          action: 'evaluate_candidate_matches',
          city: 'אשדוד',
          domain: 'warehouse_logistics',
          limit: 50,
          includeContact: false,
        },
      },
      singleCandidateModeRequest: { required: ['action', 'candidateId'] },
      jsonSchema: toDocSchema(evaluateCandidateMatchesSchema),
    },
  },
  webhooks: {
    metaWhatsAppCloudApi: '/api/whatsapp-cloud/webhook',
    twilioWhatsAppBusinessApi: '/api/whatsapp-webhook',
  },
}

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
    evaluateCandidateMatchesSchema,
    listCandidatesSchema,
    listJobsSchema,
    candidateHistorySchema,
    jobPipelineSchema,
    recruiterReportSchema,
    backfillCandidateStoriesSchema,
    createJobSchema,
    createCandidateSchema,
    updateJobSchema,
    closeJobSchema,
    addCandidateToJobPipelineSchema,
    updateCandidateProcessStatusSchema,
    scheduleInterviewSchema,
  ])
  .superRefine((val, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    if ('onlyCity' in val && val.onlyCity === true && !val.city) issue('onlyCity', 'onlyCity=true requires city')
    if (val.action === 'recruiter_report_data' && !(val.city || val.domain || val.search || val.jobIds?.length)) {
      issue('city', 'recruiter_report_data requires city, domain, search or jobIds')
    }
    if (val.action !== 'evaluate_candidate_matches') return
    const hasPoolFilter = Boolean(
      val.city || val.domain || val.search || (val.jobIds && val.jobIds.length > 0)
    )
    if (!val.candidateId && !hasPoolFilter) {
      issue('city', 'evaluate_candidate_matches requires either candidateId or at least one pool filter (city, domain, search, jobIds)')
    }
  })

export type MuseBridgeActor = 'aviran' | 'team'
export type MuseBridgeAuthResult =
  | { ok: true; actor: MuseBridgeActor; actorName: string }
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
  // מפתח צוות נפרד לעובדים (Muse של 22geder): גיוס בלבד, בלי קמפיינים.
  const teamKey = process.env.MUSE_TEAM_API_KEY?.trim()

  const provided = extractHeaderSecret(request)
  if (provided && timingSafeSecretEquals(expected, provided)) {
    return { ok: true, actor: 'aviran', actorName: 'אבירן' }
  }
  if (
    provided && teamKey && teamKey.length >= MUSE_BRIDGE_LIMITS.minApiKeyLength &&
    teamKey !== expected && timingSafeSecretEquals(teamKey, provided)
  ) {
    return { ok: true, actor: 'team', actorName: 'עובדים' }
  }
  return {
    ok: false,
    status: 401,
    error: 'Unauthorized',
    code: 'UNAUTHORIZED',
  }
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
      // פנימי ל-Muse בלבד (bridge מאומת), אסור לפרסום חיצוני
      employerName: pos.internalEmployerDoNotPublish,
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
    employerId: pos.employerId ?? null,
    employerName: pos.employerName ?? null,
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
            employerId: pos.employerId ?? null,
            employerName: pos.employerName ?? null,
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

export const MUSE_TEAM_ALLOWED_ACTIONS = new Set([
  'evaluate_candidate_matches', 'list_candidates', 'list_jobs',
  'candidate_history', 'job_pipeline', 'recruiter_report_data',
  'create_job', 'create_candidate', 'update_job', 'close_job',
  'add_candidate_to_job_pipeline', 'update_candidate_process_status', 'schedule_interview',
])

export async function runMuseBridgeSyncAction(
  payload: z.infer<typeof museBridgePostBodySchema>,
  actor: MuseBridgeActor = 'aviran'
) {
  if (actor === 'team' && !MUSE_TEAM_ALLOWED_ACTIONS.has(payload.action)) {
    return {
      ok: false, httpStatus: 403, action: payload.action,
      code: 'TEAM_KEY_RECRUITMENT_ONLY',
      error: 'Team key is recruitment only: no campaigns, syncs or backfill',
    }
  }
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

  if (payload.action === 'create_job') return createJob(payload, actor)
  if (payload.action === 'create_candidate') return createCandidate(payload, actor)
  if (payload.action === 'update_job') return updateJob(payload, actor)
  if (payload.action === 'close_job') return closeJob(payload, actor)
  if (payload.action === 'add_candidate_to_job_pipeline') return addCandidateToJobPipeline(payload, actor)
  if (payload.action === 'update_candidate_process_status') return updateCandidateProcessStatus(payload, actor)
  if (payload.action === 'schedule_interview') return scheduleInterview(payload, actor)
  if (payload.action === 'list_candidates') return listCandidates(payload)
  if (payload.action === 'list_jobs') return listJobs(payload)
  if (payload.action === 'candidate_history') return candidateHistory(payload)
  if (payload.action === 'job_pipeline') return jobPipeline(payload)
  if (payload.action === 'recruiter_report_data') return recruiterReportData(payload)
  if (payload.action === 'backfill_candidate_stories') {
    const result = await backfillCandidateStories({ limit: payload.limit, scope: payload.scope })
    return { ok: true, httpStatus: 200, action: payload.action, ...result }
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

    let contact = {}
    if (payload.includeContact) {
      const row = (await readProfiles([payload.candidateId])).get(payload.candidateId)
      if (row) {
        const info = buildCandidateProfile(row, buildScrubber(knownBrands))
        contact = withContact({ candidateId: row.id, maskedName: info.profile.maskedName }, contactOf(info), payload)
        await auditContactReveal(payload.action, 'fullName' in contact && contact.fullName ? [row.id] : [])
      }
    }

    return {
      ...contact,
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
