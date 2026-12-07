/**
 * 🔗 גשר API דו-כיווני חי בין Meta (פייסבוק/אינסטגרם) לבין TWENTY2CRM
 *
 * מטרה:
 * 1. ללמד את אלגוריתם Meta בזמן אמת (Meta Conversions API — CAPI לפיקסל 1945417373524378)
 *    בדיוק אילו מועמדים מתאימים לנו, מי נכנס לתהליך (Lead), מי מגיע לראיון (Schedule) ומי מתקבל לעבודה (Purchase).
 *    כל פרטי הזיהוי (טלפון, אימייל, שם, עיר, מדינה) מוצפנים ב-SHA-256 לפי תקן Meta CAPI — אפס PII גלוי.
 * 2. לסנכרן קהל מותאם אישית (Custom Audience) של מועמדים איכותיים/מושמים לחשבון המודעות act_304236620263233,
 *    כדי שפייסבוק יוכל לבנות Lookalike Audience מדויק על האנשים שאנחנו באמת מגייסים.
 * 3. לחשוף ל-CRM ולבוט הוואטסאפ תמונת מודיעין מאוחדת: מה אנחנו עובדים עליו ומחפשים ב-CRM כרגע
 *    מול מה שרץ בפועל ב-Meta Ads (כולל פערים והתראות בזבוז תקציב).
 *
 * כללי בטיחות:
 * - לעולם לא שולח שמות מעסיקים/לקוחות החוצה (כלל מיתוג 10 — רק תחום מקצועי גנרי ועיר).
 * - לעולם לא מדפיס טוקנים או פרטי קשר של מועמדים ללוג.
 * - כל קריאות ה-CAPI מתוך שמירת מועמד/ראיון מוגנות ב-try/catch ואינן מעכבות או מפילות פעולות CRM.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { prisma } from './prisma'
import {
  classifyPositionCampaignDomains,
  clusterSmartCrmPositions,
  CRM_CAMPAIGN_DOMAINS,
  loadActiveEnrichedCrmPositions,
  resolvePositionSmartGeography,
  type CampaignMetaRolePackKey,
  type CrmCampaignDomainKey,
  type SmartCampaignCluster,
} from './crm-campaign-intelligence'

const DOMAIN_LABEL_MAP = new Map<CrmCampaignDomainKey, string>(
  CRM_CAMPAIGN_DOMAINS.map((d) => [d.key, d.labelHe])
)

function getDomainLabelHe(domainKey: CrmCampaignDomainKey): string {
  return DOMAIN_LABEL_MAP.get(domainKey) ?? 'משרות כלליות'
}

export const META_AD_ACCOUNT_ID = 'act_304236620263233'
export const META_PIXEL_ID = '1945417373524378'
const META_GRAPH_BASE = 'https://graph.facebook.com/v22.0'

export type CrmFunnelSignalStage = 'NEW_LEAD' | 'IN_PROCESS' | 'INTERVIEW' | 'HIRED'

export interface CrmConversionSignalInput {
  stage: CrmFunnelSignalStage
  candidateId: string
  candidateName?: string | null
  phone?: string | null
  email?: string | null
  city?: string | null
  positionId?: string | null
  positionTitle?: string | null
  positionLocation?: string | null
  wasDroppedFromProcess?: boolean
  eventTimeSec?: number
  testEventCode?: string
}

export interface CrmConversionSignalResult {
  ok: boolean
  skipped?: boolean
  reason?: string
  eventName?: string
  eventId?: string
  eventsReceived?: number
  fbtraceId?: string
}

// החלטת הבעלים (2026-12-07): כל מי שנכנס לתהליך (IN_PROCESS) או נקבע לו ראיון (INTERVIEW / interviewDate)
// נספר ומדווח ל-Meta כאירוע 'Schedule' (ראיון), והתקבלות לעבודה כ-'Purchase' (השמה).
const STAGE_TO_META_EVENT: Record<
  CrmFunnelSignalStage,
  { eventName: 'Lead' | 'Schedule' | 'Purchase'; valueIls: number; labelHe: string }
> = {
  NEW_LEAD: { eventName: 'Lead', valueIls: 25, labelHe: 'מועמד חדש ב-CRM' },
  IN_PROCESS: { eventName: 'Schedule', valueIls: 150, labelHe: 'מועמד בתהליך (נספר כראיון)' },
  INTERVIEW: { eventName: 'Schedule', valueIls: 150, labelHe: 'מועמד זומן לראיון עבודה' },
  HIRED: { eventName: 'Purchase', valueIls: 1500, labelHe: 'מועמד התקבל לעבודה (השמה)' },
}

function sha256Hex(normalized: string): string {
  return crypto.createHash('sha256').update(normalized).digest('hex')
}

export function normalizeIsraeliPhoneForMeta(phone?: string | null): string | null {
  if (!phone) return null
  const digits = phone.replace(/\D+/g, '')
  if (!digits) return null
  if (digits.startsWith('972') && digits.length >= 11 && digits.length <= 12) {
    return digits
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `972${digits.slice(1)}`
  }
  if (digits.length === 9 && digits.startsWith('5')) {
    return `972${digits}`
  }
  return digits.length >= 9 && digits.length <= 15 ? digits : null
}

export function hashPhoneForMeta(phone?: string | null): string | null {
  const norm = normalizeIsraeliPhoneForMeta(phone)
  return norm ? sha256Hex(norm) : null
}

export function hashEmailForMeta(email?: string | null): string | null {
  if (!email) return null
  const clean = email.trim().toLowerCase()
  if (!clean.includes('@')) return null
  return sha256Hex(clean)
}

export function hashCityForMeta(city?: string | null): string | null {
  if (!city) return null
  const clean = city
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
  return clean.length >= 2 ? sha256Hex(clean) : null
}

export function hashNamePartsForMeta(fullName?: string | null): { fn: string | null; ln: string | null } {
  if (!fullName) return { fn: null, ln: null }
  const parts = fullName
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((p) => p.replace(/[^\p{L}]/gu, ''))
    .filter(Boolean)
  if (parts.length === 0) return { fn: null, ln: null }
  return {
    fn: sha256Hex(parts[0]),
    ln: parts.length > 1 ? sha256Hex(parts[parts.length - 1]) : null,
  }
}

export function buildDeterministicCapiEventId(
  stage: CrmFunnelSignalStage,
  candidateId: string,
  positionId?: string | null,
  eventTimeSec?: number
): string {
  const dt = new Date((eventTimeSec ?? Math.floor(Date.now() / 1000)) * 1000)
  const dayKey = dt.toISOString().slice(0, 10).replace(/-/g, '')
  const posPart = (positionId || 'general').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)
  const candPart = candidateId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)
  // מאחד IN_PROCESS ו-INTERVIEW תחת אותו מפתח 'schedule' באותו יום למניעת כפילות ב-Meta
  const eventKey =
    stage === 'IN_PROCESS' || stage === 'INTERVIEW' ? 'schedule' : stage.toLowerCase()
  return `crm_${eventKey}_${candPart}_${posPart}_${dayKey}`
}

let cachedBridgeToken: { token: string; checkedAtMs: number } | null = null

export function clearMetaBridgeTokenCacheForTest(): void {
  cachedBridgeToken = null
}

async function resolveMetaBridgeToken(): Promise<string | null> {
  const now = Date.now()
  if (cachedBridgeToken && now - cachedBridgeToken.checkedAtMs < 30 * 60 * 1000) {
    return cachedBridgeToken.token
  }

  const candidates: string[] = []
  // 1. ב-Production / Railway או בסביבת טסט: META_ADS_ACCESS_TOKEN מהסביבה
  if (process.env.META_ADS_ACCESS_TOKEN?.trim()) {
    candidates.push(process.env.META_ADS_ACCESS_TOKEN.trim())
  }
  // 2. בסביבת עבודה מקומית (לא בטסטים): גיבוי מהטוקן הקבוע ב-VS Code mcp.json
  if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    const mcpPath = path.join(appData, 'Code', 'User', 'mcp.json')
    if (fs.existsSync(mcpPath)) {
      try {
        const raw = fs.readFileSync(mcpPath, 'utf8')
        const match = raw.match(/EAA[A-Za-z0-9]+/)
        if (match?.[0] && !candidates.includes(match[0])) {
          candidates.push(match[0])
        }
      } catch {
        // מתעלמים משגיאת קריאה
      }
    }
  }

  if (candidates.length === 0) return null
  if (process.env.VITEST) return candidates[0]

  for (const candidate of candidates) {
    try {
      const checkRes = await fetch(`${META_GRAPH_BASE}/me?fields=id`, {
        headers: { Authorization: `Bearer ${candidate}` },
        signal: AbortSignal.timeout(8000),
      })
      if (checkRes.ok) {
        cachedBridgeToken = { token: candidate, checkedAtMs: now }
        return candidate
      }
    } catch {
      // מנסים את הטוקן הבא
    }
  }

  return null
}

async function metaBridgeFetch<T>(
  method: 'GET' | 'POST',
  endpointPath: string,
  body?: Record<string, unknown>
): Promise<T> {
  const token = await resolveMetaBridgeToken()
  if (!token) {
    throw new Error('לא נמצא טוקן Meta API תקף (עדכן META_ADS_ACCESS_TOKEN)')
  }

  const url = endpointPath.startsWith('http')
    ? endpointPath
    : `${META_GRAPH_BASE}/${endpointPath.replace(/^\/+/, '')}`

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method === 'POST' && body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(25000),
  })

  const data = (await res.json()) as Record<string, unknown>
  if (!res.ok || data.error) {
    const errObj = (data.error || {}) as { message?: string; code?: number; error_subcode?: number }
    throw new Error(
      `Meta API error (${res.status}${errObj.code ? ` code=${errObj.code}` : ''}): ${errObj.message || 'Unknown error'}`
    )
  }
  return data as T
}

async function metaBridgePaginated<T>(initialPath: string, maxPages = 6): Promise<T[]> {
  const out: T[] = []
  let nextUrl: string | null = initialPath
  let page = 0
  while (nextUrl && page < maxPages) {
    const res: { data?: T[]; paging?: { next?: string } } = await metaBridgeFetch<{
      data?: T[]
      paging?: { next?: string }
    }>('GET', nextUrl)
    if (Array.isArray(res.data)) out.push(...res.data)
    nextUrl = res.paging?.next || null
    page += 1
  }
  return out
}

/**
 * בונה payload תקני ומוצפן (SHA-256) עבור אירוע Meta Conversions API (CAPI)
 * ללא חשיפת שם מעסיק (כלל מיתוג 10) וללא PII גלוי.
 */
export function buildMetaCapiEventPayload(input: CrmConversionSignalInput): Record<string, unknown> | null {
  const ph = hashPhoneForMeta(input.phone)
  const em = hashEmailForMeta(input.email)
  if (!ph && !em) {
    return null
  }

  const { fn, ln } = hashNamePartsForMeta(input.candidateName)
  const ct = hashCityForMeta(input.city || input.positionLocation)
  const country = sha256Hex('il')
  const externalId = sha256Hex(`22jobs_cand_${input.candidateId}`)

  const stageMeta = STAGE_TO_META_EVENT[input.stage]
  const nowSec = Math.floor(Date.now() / 1000)
  // Meta CAPI מקבל אירועים עד 7 ימים אחורה בלבד
  const sevenDaysAgoSec = nowSec - 7 * 24 * 60 * 60 + 300
  const eventTime = Math.min(nowSec, Math.max(sevenDaysAgoSec, input.eventTimeSec ?? nowSec))
  const eventId = buildDeterministicCapiEventId(input.stage, input.candidateId, input.positionId, eventTime)

  // סיווג תחום גנרי בלבד (אף פעם לא שולח שם מעסיק!)
  const domainClassification = input.positionTitle
    ? classifyPositionCampaignDomains({
        id: input.positionId || 'pos',
        title: input.positionTitle,
        location: input.positionLocation || input.city || '',
        active: true,
      })
    : null

  const geoInfo = input.positionLocation || input.city
    ? resolvePositionSmartGeography({
        id: input.positionId || 'pos',
        title: input.positionTitle || '',
        location: input.positionLocation || input.city || '',
        active: true,
      })
    : null

  const userData: Record<string, unknown> = {
    external_id: [externalId],
    country: [country],
  }
  if (ph) userData.ph = [ph]
  if (em) userData.em = [em]
  if (fn) userData.fn = [fn]
  if (ln) userData.ln = [ln]
  if (ct) userData.ct = [ct]

  const domainKey: CrmCampaignDomainKey = domainClassification?.primaryDomain || 'general'
  const domainLabelHe = getDomainLabelHe(domainKey)
  const roleLabel = domainClassification?.detectedRolesHe?.[0] || stageMeta.labelHe
  const jobCity = geoInfo?.metaAnchorCity || geoInfo?.primaryCity || undefined

  return {
    event_name: stageMeta.eventName,
    event_time: eventTime,
    event_id: eventId,
    action_source: 'system_generated',
    user_data: userData,
    custom_data: {
      event_source: 'crm',
      lead_event_source: 'TWENTY2CRM',
      currency: 'ILS',
      value: stageMeta.valueIls,
      content_type: 'job',
      ...(input.positionId ? { content_ids: [input.positionId] } : {}),
      content_category: domainKey,
      content_name: `${domainLabelHe} | ${roleLabel}`,
      crm_stage: input.stage,
      crm_domain: domainKey,
      crm_domain_label: domainLabelHe,
      crm_was_dropped: Boolean(input.wasDroppedFromProcess),
      job_city: jobCity,
      job_region: geoInfo?.macroRegion || undefined,
    },
  }
}

async function recordMetaCapiActivityLog(entry: {
  candidateId: string
  candidateName?: string | null
  eventName: string
  eventId: string
  stage: CrmFunnelSignalStage
  positionId?: string | null
  positionTitle?: string | null
  domainKey: CrmCampaignDomainKey
  domainLabelHe: string
  jobCity?: string
  wasDroppedFromProcess?: boolean
}): Promise<void> {
  if (process.env.VITEST || !prisma.activityLog?.create) return
  try {
    const existing = await prisma.activityLog.findFirst({
      where: {
        type: 'META_CAPI_SIGNAL_SENT',
        metadata: { contains: entry.eventId },
      },
      select: { id: true },
    })
    if (existing) return

    await prisma.activityLog.create({
      data: {
        type: 'META_CAPI_SIGNAL_SENT',
        description: `סונכרן ל-Meta (${entry.eventName}): ${entry.candidateName || entry.candidateId} — ${entry.domainLabelHe}`,
        metadata: JSON.stringify(entry),
      },
    })
  } catch (err) {
    console.error('[meta-crm-bridge] Failed to persist META_CAPI_SIGNAL_SENT log:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * שולח אירוע המרת גיוס בודד (Lead / Schedule / Purchase) לפיקסל Meta CAPI (1945417373524378).
 * מוגן לחלוטין — לעולם לא זורק שגיאה החוצה כדי לא לעכב או לשבור פעולות CRM.
 */
export async function sendCrmConversionSignalToMeta(
  input: CrmConversionSignalInput
): Promise<CrmConversionSignalResult> {
  try {
    const token = await resolveMetaBridgeToken()
    if (!token) {
      return { ok: false, skipped: true, reason: 'META_ADS_ACCESS_TOKEN not configured' }
    }

    const eventPayload = buildMetaCapiEventPayload(input)
    if (!eventPayload) {
      return { ok: false, skipped: true, reason: 'No valid candidate phone or email for Meta matching' }
    }

    const requestBody: Record<string, unknown> = {
      data: [eventPayload],
      partner_agent: 'twenty2crm-capi-v1',
      ...(input.testEventCode ? { test_event_code: input.testEventCode } : {}),
    }

    const res = await metaBridgeFetch<{ events_received?: number; fbtrace_id?: string }>(
      'POST',
      `${META_PIXEL_ID}/events`,
      requestBody
    )

    const customData = (eventPayload.custom_data || {}) as Record<string, unknown>
    await recordMetaCapiActivityLog({
      candidateId: input.candidateId,
      candidateName: input.candidateName,
      eventName: String(eventPayload.event_name),
      eventId: String(eventPayload.event_id),
      stage: input.stage,
      positionId: input.positionId,
      positionTitle: input.positionTitle,
      domainKey: (customData.crm_domain as CrmCampaignDomainKey) || 'general',
      domainLabelHe: String(customData.crm_domain_label || 'משרות כלליות'),
      jobCity: typeof customData.job_city === 'string' ? customData.job_city : undefined,
      wasDroppedFromProcess: Boolean(input.wasDroppedFromProcess),
    })

    return {
      ok: true,
      eventName: String(eventPayload.event_name),
      eventId: String(eventPayload.event_id),
      eventsReceived: Number(res.events_received ?? 1),
      fbtraceId: res.fbtrace_id,
    }
  } catch (err) {
    console.error('[meta-crm-bridge] CAPI signal failed:', err instanceof Error ? err.message : String(err))
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    }
  }
}

/**
 * שולח בצורה מרוכזת (Backfill של 7 הימים האחרונים) את כל אותות ההשמות, הראיונות והמועמדים בתהליך
 * מה-CRM אל פיקסל Meta CAPI, כדי שהאלגוריתם של פייסבוק ילמד מיד מי המועמדים שאנחנו מחפשים!
 */
export async function syncRecentCrmSignalsToMetaCapi(options?: {
  daysBack?: number
  testEventCode?: string
}): Promise<{
  ok: boolean
  sentEventsCount: number
  eventsReceivedByMeta: number
  breakdown: { hired: number; interviews: number; inProcess: number; droppedAfterProcess: number }
  error?: string
}> {
  const token = await resolveMetaBridgeToken()
  if (!token) {
    return {
      ok: false,
      sentEventsCount: 0,
      eventsReceivedByMeta: 0,
      breakdown: { hired: 0, interviews: 0, inProcess: 0, droppedAfterProcess: 0 },
      error: 'META_ADS_ACCESS_TOKEN אינו מוגדר בסביבה.',
    }
  }

  const daysBack = Math.min(Math.max(Number(options?.daysBack || 7), 1), 7)
  const sinceDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000)

  const [recentHired, recentInterviews, recentCandidateInterviewDates, recentInProcess] = await Promise.all([
    prisma.candidate.findMany({
      where: {
        OR: [
          { hiredAt: { gte: sinceDate } },
          { employmentStatus: 'EMPLOYED', updatedAt: { gte: sinceDate } },
        ],
      },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        city: true,
        hiredAt: true,
        updatedAt: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
      },
      take: 150,
    }),
    prisma.interview.findMany({
      where: {
        OR: [{ createdAt: { gte: sinceDate } }, { scheduledAt: { gte: sinceDate } }],
      },
      select: {
        id: true,
        createdAt: true,
        scheduledAt: true,
        candidate: { select: { id: true, name: true, phone: true, email: true, city: true } },
        position: { select: { id: true, title: true, location: true } },
      },
      take: 150,
    }),
    prisma.candidate.findMany({
      where: {
        interviewDate: { gte: sinceDate },
      },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        city: true,
        interviewDate: true,
        updatedAt: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
      },
      take: 150,
    }),
    prisma.candidate.findMany({
      where: {
        OR: [
          { employmentStatus: 'IN_PROCESS', updatedAt: { gte: sinceDate } },
          { inProcessAt: { gte: sinceDate } },
        ],
      },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        city: true,
        employmentStatus: true,
        inProcessAt: true,
        updatedAt: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
      },
      take: 150,
    }),
  ])

  const events: Array<Record<string, unknown>> = []
  const logQueue: Array<{
    candidateId: string
    candidateName?: string | null
    eventName: string
    eventId: string
    stage: CrmFunnelSignalStage
    positionId?: string | null
    positionTitle?: string | null
    domainKey: CrmCampaignDomainKey
    domainLabelHe: string
    jobCity?: string
    wasDroppedFromProcess?: boolean
  }> = []
  const seenEventIds = new Set<string>()
  const pushUniqueEvent = (
    ev: Record<string, unknown> | null,
    meta: {
      candidateId: string
      candidateName?: string | null
      stage: CrmFunnelSignalStage
      positionId?: string | null
      positionTitle?: string | null
      wasDroppedFromProcess?: boolean
    }
  ): boolean => {
    if (!ev) return false
    const eid = String(ev.event_id || '')
    if (eid && seenEventIds.has(eid)) return false
    if (eid) seenEventIds.add(eid)
    events.push(ev)
    const cd = (ev.custom_data || {}) as Record<string, unknown>
    logQueue.push({
      candidateId: meta.candidateId,
      candidateName: meta.candidateName,
      eventName: String(ev.event_name || ''),
      eventId: eid,
      stage: meta.stage,
      positionId: meta.positionId,
      positionTitle: meta.positionTitle,
      domainKey: (cd.crm_domain as CrmCampaignDomainKey) || 'general',
      domainLabelHe: String(cd.crm_domain_label || 'משרות כלליות'),
      jobCity: typeof cd.job_city === 'string' ? cd.job_city : undefined,
      wasDroppedFromProcess: meta.wasDroppedFromProcess,
    })
    return true
  }

  let hiredCount = 0
  let interviewCount = 0
  let inProcessCount = 0
  let droppedAfterProcessCount = 0

  for (const c of recentHired) {
    const ev = buildMetaCapiEventPayload({
      stage: 'HIRED',
      candidateId: c.id,
      candidateName: c.name,
      phone: c.phone,
      email: c.email,
      city: c.city,
      positionId: c.inProcessPosition?.id,
      positionTitle: c.inProcessPosition?.title,
      positionLocation: c.inProcessPosition?.location,
      eventTimeSec: Math.floor((c.hiredAt || c.updatedAt).getTime() / 1000),
    })
    if (
      pushUniqueEvent(ev, {
        candidateId: c.id,
        candidateName: c.name,
        stage: 'HIRED',
        positionId: c.inProcessPosition?.id,
        positionTitle: c.inProcessPosition?.title,
      })
    ) {
      hiredCount += 1
    }
  }

  for (const iv of recentInterviews) {
    if (!iv.candidate) continue
    const ev = buildMetaCapiEventPayload({
      stage: 'INTERVIEW',
      candidateId: iv.candidate.id,
      candidateName: iv.candidate.name,
      phone: iv.candidate.phone,
      email: iv.candidate.email,
      city: iv.candidate.city,
      positionId: iv.position?.id,
      positionTitle: iv.position?.title,
      positionLocation: iv.position?.location,
      eventTimeSec: Math.floor(iv.createdAt.getTime() / 1000),
    })
    if (
      pushUniqueEvent(ev, {
        candidateId: iv.candidate.id,
        candidateName: iv.candidate.name,
        stage: 'INTERVIEW',
        positionId: iv.position?.id,
        positionTitle: iv.position?.title,
      })
    ) {
      interviewCount += 1
    }
  }

  for (const c of recentCandidateInterviewDates) {
    const ev = buildMetaCapiEventPayload({
      stage: 'INTERVIEW',
      candidateId: c.id,
      candidateName: c.name,
      phone: c.phone,
      email: c.email,
      city: c.city,
      positionId: c.inProcessPosition?.id,
      positionTitle: c.inProcessPosition?.title,
      positionLocation: c.inProcessPosition?.location,
      eventTimeSec: Math.floor((c.updatedAt || c.interviewDate || new Date()).getTime() / 1000),
    })
    if (
      pushUniqueEvent(ev, {
        candidateId: c.id,
        candidateName: c.name,
        stage: 'INTERVIEW',
        positionId: c.inProcessPosition?.id,
        positionTitle: c.inProcessPosition?.title,
      })
    ) {
      interviewCount += 1
    }
  }

  for (const c of recentInProcess) {
    const wasDropped = Boolean(c.employmentStatus && c.employmentStatus !== 'IN_PROCESS' && c.employmentStatus !== 'EMPLOYED')
    const ev = buildMetaCapiEventPayload({
      stage: 'IN_PROCESS',
      candidateId: c.id,
      candidateName: c.name,
      phone: c.phone,
      email: c.email,
      city: c.city,
      positionId: c.inProcessPosition?.id,
      positionTitle: c.inProcessPosition?.title,
      positionLocation: c.inProcessPosition?.location,
      wasDroppedFromProcess: wasDropped,
      eventTimeSec: Math.floor((c.inProcessAt || c.updatedAt).getTime() / 1000),
    })
    if (
      pushUniqueEvent(ev, {
        candidateId: c.id,
        candidateName: c.name,
        stage: 'IN_PROCESS',
        positionId: c.inProcessPosition?.id,
        positionTitle: c.inProcessPosition?.title,
        wasDroppedFromProcess: wasDropped,
      })
    ) {
      if (wasDropped) droppedAfterProcessCount += 1
      else inProcessCount += 1
    }
  }

  if (events.length === 0) {
    return {
      ok: true,
      sentEventsCount: 0,
      eventsReceivedByMeta: 0,
      breakdown: { hired: 0, interviews: 0, inProcess: 0, droppedAfterProcess: 0 },
    }
  }

  let totalReceived = 0
  // שליחה בבאצ'ים של עד 100 אירועים לקריאה
  for (let i = 0; i < events.length; i += 100) {
    const batch = events.slice(i, i + 100)
    const res = await metaBridgeFetch<{ events_received?: number }>('POST', `${META_PIXEL_ID}/events`, {
      data: batch,
      partner_agent: 'twenty2crm-capi-v1',
      ...(options?.testEventCode ? { test_event_code: options.testEventCode } : {}),
    })
    totalReceived += Number(res.events_received ?? batch.length)
  }

  for (const logItem of logQueue) {
    await recordMetaCapiActivityLog(logItem)
  }

  return {
    ok: true,
    sentEventsCount: events.length,
    eventsReceivedByMeta: totalReceived,
    breakdown: {
      hired: hiredCount,
      interviews: interviewCount,
      inProcess: inProcessCount,
      droppedAfterProcess: droppedAfterProcessCount,
    },
  }
}

/**
 * מסנכרן מועמדים איכותיים ומושמים מה-CRM אל Custom Audience בחשבון המודעות של 22JOBS (מוצפן SHA-256).
 * מאפשר ל-Meta לבנות Lookalike Audience (1%–3%) של אנשים הדומים בדיוק למועמדים שאנחנו מגייסים!
 */
export async function syncQualifiedCandidatesToMetaAudience(options?: {
  audienceName?: string
  maxCandidates?: number
}): Promise<{
  ok: boolean
  audienceId?: string
  audienceName: string
  uploadedCandidatesCount: number
  numReceivedByMeta?: number
  error?: string
}> {
  const audienceName =
    options?.audienceName?.trim() || '22JOBS CRM — מועמדים איכותיים ומושמים (API)'
  const maxCandidates = Math.min(Math.max(Number(options?.maxCandidates || 1500), 20), 5000)

  const token = await resolveMetaBridgeToken()
  if (!token) {
    return {
      ok: false,
      audienceName,
      uploadedCandidatesCount: 0,
      error: 'META_ADS_ACCESS_TOKEN אינו מוגדר בסביבה.',
    }
  }

  // שליפת מועמדים איכותיים: הושמו / בתהליך / זומנו לראיון / דירוג גבוה (4-5)
  const candidates = await prisma.candidate.findMany({
    where: {
      OR: [
        { hiredAt: { not: null } },
        { employmentStatus: { in: ['EMPLOYED', 'IN_PROCESS'] } },
        { rating: { gte: 4 } },
        { interviews: { some: {} } },
      ],
    },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      city: true,
    },
    orderBy: { updatedAt: 'desc' },
    take: maxCandidates,
  })

  const countryHash = sha256Hex('il')
  const rows: string[][] = []
  for (const c of candidates) {
    const ph = hashPhoneForMeta(c.phone) || ''
    const em = hashEmailForMeta(c.email) || ''
    if (!ph && !em) continue
    const { fn, ln } = hashNamePartsForMeta(c.name)
    const ct = hashCityForMeta(c.city) || ''
    rows.push([ph, em, fn || '', ln || '', ct, countryHash])
  }

  if (rows.length === 0) {
    return {
      ok: true,
      audienceName,
      uploadedCandidatesCount: 0,
    }
  }

  // בדיקה אם הקהל כבר קיים בחשבון, ואם לא — יצירה אוטומטית
  const existingAudiences = await metaBridgePaginated<{ id: string; name?: string }>(
    `${META_AD_ACCOUNT_ID}/customaudiences?fields=id,name&limit=100`
  )
  let audienceId = existingAudiences.find((a) => a.name === audienceName)?.id

  if (!audienceId) {
    const created = await metaBridgeFetch<{ id: string }>('POST', `${META_AD_ACCOUNT_ID}/customaudiences`, {
      name: audienceName,
      subtype: 'CUSTOM',
      description: 'קהל מועמדים איכותיים ומושמים מסונכרן אוטומטית מ-TWENTY2CRM (SHA-256) עבור Lookalike ואופטימיזציה',
      customer_file_source: 'USER_PROVIDED_ONLY',
    })
    audienceId = created.id
  }

  const uploadRes = await metaBridgeFetch<{ num_received?: number; num_invalid_entries?: number }>(
    'POST',
    `${audienceId}/users`,
    {
      payload: {
        schema: ['PHONE', 'EMAIL', 'FN', 'LN', 'CT', 'COUNTRY'],
        data: rows,
      },
    }
  )

  return {
    ok: true,
    audienceId,
    audienceName,
    uploadedCandidatesCount: rows.length,
    numReceivedByMeta: Number(uploadRes.num_received ?? rows.length),
  }
}

export interface MetaCrmIntelligenceSnapshot {
  generatedAt: string
  metaConnected: boolean
  metaError?: string
  pixelId: string
  adAccountId: string
  crmSummary: {
    totalActivePositions: number
    totalOpenings: number
    domainsBreakdown: Array<{
      domainKey: CrmCampaignDomainKey
      labelHe: string
      positionsCount: number
      totalOpenings: number
      topCities: string[]
    }>
    recent7dSignalsAvailable: {
      hired: number
      interviews: number
      inProcess: number
    }
  }
  metaSummary: {
    activeCampaignsCount: number
    activeAdsetsCount: number
    spendLast7dIls: number
    conversationsLast7d: number
    avgCostPerConversationIls: number | null
    activeCampaigns: Array<{
      id: string
      name: string
      status: string
      effectiveStatus: string
    }>
  }
  alignment: {
    topUncoveredCrmClusters: Array<{
      hubCity: string
      domainKey: CrmCampaignDomainKey
      domainLabelHe: string
      positionsCount: number
      totalOpenings: number
      recommendedRolePack: string
      recommendedAgeRange: string
      synthesizedSalary: string
      coveredCities: string[]
    }>
    coveredCrmClustersCount: number
    uncoveredCrmClustersCount: number
  }
}

/**
 * בונה תמונת מודיעין משותפת מלאה בין ה-CRM לבין Meta API:
 * מראה בדיוק על מה אנחנו עובדים, מה אנחנו מחפשים, מה רץ בפייסבוק ואיפה יש פערים!
 */
export async function buildMetaCrmIntelligenceSnapshot(): Promise<MetaCrmIntelligenceSnapshot> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const [crmSnapshot, hired7d, interviewsTable7d, candidateInterviewDates7d, inProcess7d] = await Promise.all([
    loadActiveEnrichedCrmPositions(false),
    prisma.candidate.count({
      where: {
        OR: [
          { hiredAt: { gte: sevenDaysAgo } },
          { employmentStatus: 'EMPLOYED', updatedAt: { gte: sevenDaysAgo } },
        ],
      },
    }),
    prisma.interview.count({
      where: { OR: [{ createdAt: { gte: sevenDaysAgo } }, { scheduledAt: { gte: sevenDaysAgo } }] },
    }).catch(() => 0),
    prisma.candidate.count({
      where: { interviewDate: { gte: sevenDaysAgo } },
    }).catch(() => 0),
    prisma.candidate.count({
      where: {
        OR: [
          { employmentStatus: 'IN_PROCESS', updatedAt: { gte: sevenDaysAgo } },
          { inProcessAt: { gte: sevenDaysAgo } },
        ],
      },
    }),
  ])
  const interviews7d = interviewsTable7d + candidateInterviewDates7d

  // בניית אשכולות חכמים לכל תחום עיקרי ב-CRM
  const allDomainClusters: SmartCampaignCluster[] = []
  for (const dom of crmSnapshot.domainSummary.slice(0, 6)) {
    const res = clusterSmartCrmPositions(crmSnapshot.positions, {
      domain: dom.domainKey,
      clusterRadiusKm: 15,
      knownEmployerNames: crmSnapshot.knownEmployerNames,
    })
    allDomainClusters.push(...res.clusters.slice(0, 4))
  }

  let metaConnected = false
  let metaError: string | undefined
  let activeCampaigns: Array<{ id: string; name: string; status: string; effectiveStatus: string }> = []
  let activeAdsets: Array<Record<string, unknown>> = []
  let spendLast7dIls = 0
  let conversationsLast7d = 0

  if (await resolveMetaBridgeToken()) {
    try {
      const [campaigns, adsets, insights] = await Promise.all([
        metaBridgePaginated<Record<string, unknown>>(
          `${META_AD_ACCOUNT_ID}/campaigns?fields=id,name,status,effective_status&limit=100`
        ),
        metaBridgePaginated<Record<string, unknown>>(
          `${META_AD_ACCOUNT_ID}/adsets?fields=id,name,status,effective_status,campaign{id,name,effective_status}&limit=100`
        ),
        metaBridgePaginated<Record<string, unknown>>(
          `${META_AD_ACCOUNT_ID}/insights?level=account&date_preset=last_7d&fields=spend,actions`
        ),
      ])

      metaConnected = true
      activeCampaigns = campaigns
        .filter((c) => String(c.effective_status || '') === 'ACTIVE')
        .map((c) => ({
          id: String(c.id),
          name: String(c.name || ''),
          status: String(c.status || ''),
          effectiveStatus: String(c.effective_status || ''),
        }))

      activeAdsets = adsets.filter((a) => {
        const camp = a.campaign as Record<string, unknown> | undefined
        return String(a.effective_status || '') === 'ACTIVE' && (!camp || String(camp.effective_status || '') === 'ACTIVE')
      })

      for (const row of insights) {
        spendLast7dIls += Number(row.spend || 0)
        const actions = Array.isArray(row.actions) ? (row.actions as Array<{ action_type?: string; value?: string }>) : []
        const msgAction = actions.find(
          (a) =>
            a.action_type === 'onsite_conversion.messaging_conversation_started_7d' ||
            a.action_type === 'onsite_conversion.total_messaging_connection'
        )
        if (msgAction) {
          conversationsLast7d += Number(msgAction.value || 0)
        }
      }
    } catch (err) {
      metaError = err instanceof Error ? err.message : String(err)
    }
  } else {
    metaError = 'META_ADS_ACCESS_TOKEN אינו מוגדר בסביבת השרת'
  }

  const activeNamesBlob = activeAdsets
    .map((a) => {
      const camp = a.campaign as Record<string, unknown> | undefined
      return `${String(camp?.name || '')} ${String(a.name || '')}`
    })
    .join(' | ')

  const uncoveredClusters: SmartCampaignCluster[] = []
  let coveredCount = 0

  for (const cluster of allDomainClusters) {
    const isCovered =
      metaConnected &&
      (activeNamesBlob.includes(cluster.hubCity) ||
        cluster.coveredCities.some((c) => c.length >= 3 && activeNamesBlob.includes(c)))
    if (isCovered) coveredCount += 1
    else uncoveredClusters.push(cluster)
  }

  uncoveredClusters.sort((a, b) => b.totalOpenings - a.totalOpenings)

  return {
    generatedAt: new Date().toISOString(),
    metaConnected,
    ...(metaError ? { metaError } : {}),
    pixelId: META_PIXEL_ID,
    adAccountId: META_AD_ACCOUNT_ID,
    crmSummary: {
      totalActivePositions: crmSnapshot.totalActivePositions,
      totalOpenings: crmSnapshot.positions.reduce((s, p) => s + p.openings, 0),
      domainsBreakdown: crmSnapshot.domainSummary,
      recent7dSignalsAvailable: {
        hired: hired7d,
        interviews: interviews7d,
        inProcess: inProcess7d,
      },
    },
    metaSummary: {
      activeCampaignsCount: activeCampaigns.length,
      activeAdsetsCount: activeAdsets.length,
      spendLast7dIls: Math.round(spendLast7dIls * 100) / 100,
      conversationsLast7d,
      avgCostPerConversationIls:
        conversationsLast7d > 0 ? Math.round((spendLast7dIls / conversationsLast7d) * 100) / 100 : null,
      activeCampaigns,
    },
    alignment: {
      topUncoveredCrmClusters: uncoveredClusters.slice(0, 10).map((c) => ({
        hubCity: c.hubCity,
        domainKey: c.domainKey,
        domainLabelHe: c.domainLabelHe,
        positionsCount: c.positionsCount,
        totalOpenings: c.totalOpenings,
        recommendedRolePack: c.recommendedRolePack,
        recommendedAgeRange: `${c.recommendedAgeMin}–${c.recommendedAgeMax}`,
        synthesizedSalary: c.synthesizedSalary,
        coveredCities: c.coveredCities,
      })),
      coveredCrmClustersCount: coveredCount,
      uncoveredCrmClustersCount: uncoveredClusters.length,
    },
  }
}

export interface PositionRoleClassification {
  positionId: string | null
  positionTitle: string | null
  positionLocation: string | null
  domainKey: CrmCampaignDomainKey
  domainLabelHe: string
  recommendedRolePack: CampaignMetaRolePackKey
}

function classifyPositionForMemory(input: {
  positionId?: string | null
  positionTitle?: string | null
  positionLocation?: string | null
}): PositionRoleClassification {
  if (!input.positionTitle) {
    return {
      positionId: input.positionId || null,
      positionTitle: null,
      positionLocation: input.positionLocation || null,
      domainKey: 'general',
      domainLabelHe: 'ללא משרה משויכת',
      recommendedRolePack: 'warehouse_forklift_logistics',
    }
  }
  const classified = classifyPositionCampaignDomains({
    id: input.positionId || 'pos',
    title: input.positionTitle,
    location: input.positionLocation || '',
    active: true,
  })
  return {
    positionId: input.positionId || null,
    positionTitle: input.positionTitle,
    positionLocation: input.positionLocation || null,
    domainKey: classified.primaryDomain,
    domainLabelHe: getDomainLabelHe(classified.primaryDomain),
    recommendedRolePack: classified.recommendedRolePack,
  }
}

export interface MetaSyncCandidateMark {
  candidateId: string
  eventName: string
  stage: string
  domainKey: CrmCampaignDomainKey
  domainLabelHe: string
  positionTitle: string | null
  wasDroppedFromProcess: boolean
  syncedAt: string
}

export interface CrmRecruitmentMemoryAndCalendar {
  generatedAt: string
  daysBack: number
  upcomingDays: number
  summary: {
    hiredCount: number
    inProcessCount: number
    interviewsCalendarCount: number
    droppedFromProcessCount: number
    metaScheduleSignalsCount: number
    metaSyncedCandidatesCount: number
  }
  byDomain: Array<{
    domainKey: CrmCampaignDomainKey
    domainLabelHe: string
    recommendedRolePack: CampaignMetaRolePackKey
    hiredCount: number
    inProcessCount: number
    interviewsCount: number
    droppedFromProcessCount: number
    samplePositions: string[]
  }>
  hired: Array<
    PositionRoleClassification & {
      candidateId: string
      name: string
      city: string | null
      hiredAt: string
    }
  >
  inProcess: Array<
    PositionRoleClassification & {
      candidateId: string
      name: string
      city: string | null
      inProcessAt: string
      interviewDate: string | null
    }
  >
  droppedFromProcess: Array<
    PositionRoleClassification & {
      candidateId: string
      name: string
      city: string | null
      droppedAt: string
      dropSource: 'activity_log' | 'application' | 'candidate_history'
      dropReasonHe: string
    }
  >
  interviewsCalendar: Array<
    PositionRoleClassification & {
      source: 'interview_table' | 'candidate_calendar_field'
      candidateId: string
      candidateName: string
      city: string | null
      scheduledAt: string
      status: string
    }
  >
  metaSyncByCandidate: Record<string, MetaSyncCandidateMark>
}

/**
 * מחבר את זיכרון הגיוס ויומן הראיונות של ה-CRM בחלוקה מדויקת לפי משרה ותחום (ללא ערבוב בין משרות):
 * - מי התקבל לעבודה (Purchase)
 * - מי בתהליך / נכנס לתהליך (Schedule)
 * - מי ביומן הראיונות (Schedule)
 * - מי שהיה בתהליך וירד בעבר (היסטוריה מתועדת לפי משרה ותחום!)
 * - מי כבר סונכרן ל-Meta CAPI (לסימון גלוי במערכת!)
 */
export async function getCrmRecruitmentMemoryAndCalendar(options?: {
  daysBack?: number
  upcomingDays?: number
  limit?: number
}): Promise<CrmRecruitmentMemoryAndCalendar> {
  const daysBack = Math.min(Math.max(Number(options?.daysBack || 30), 1), 180)
  const upcomingDays = Math.min(Math.max(Number(options?.upcomingDays || 14), 1), 60)
  const limit = Math.min(Math.max(Number(options?.limit || 60), 5), 150)

  const sinceDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000)
  const untilDate = new Date(Date.now() + upcomingDays * 24 * 60 * 60 * 1000)

  const [
    hiredRows,
    inProcessRows,
    interviewTableRows,
    candidateCalendarRows,
    droppedCandidateRows,
    droppedAppRows,
    droppedActivityLogs,
    metaSyncLogs,
  ] = await Promise.all([
    prisma.candidate.findMany({
      where: {
        OR: [
          { hiredAt: { gte: sinceDate } },
          { employmentStatus: 'EMPLOYED', updatedAt: { gte: sinceDate } },
        ],
      },
      select: {
        id: true,
        name: true,
        city: true,
        hiredAt: true,
        updatedAt: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
        applications: {
          where: { status: 'HIRED' },
          select: { position: { select: { id: true, title: true, location: true } } },
          orderBy: { updatedAt: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ hiredAt: 'desc' }, { updatedAt: 'desc' }],
      take: limit,
    }),
    prisma.candidate.findMany({
      where: {
        employmentStatus: 'IN_PROCESS',
        OR: [{ updatedAt: { gte: sinceDate } }, { inProcessAt: { gte: sinceDate } }],
      },
      select: {
        id: true,
        name: true,
        city: true,
        inProcessAt: true,
        interviewDate: true,
        updatedAt: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
      },
      orderBy: [{ inProcessAt: 'desc' }, { updatedAt: 'desc' }],
      take: limit,
    }),
    prisma.interview.findMany({
      where: {
        scheduledAt: { gte: sinceDate, lte: untilDate },
      },
      select: {
        id: true,
        scheduledAt: true,
        status: true,
        candidate: { select: { id: true, name: true, city: true } },
        position: { select: { id: true, title: true, location: true } },
      },
      orderBy: { scheduledAt: 'asc' },
      take: limit,
    }),
    prisma.candidate.findMany({
      where: {
        interviewDate: { gte: sinceDate, lte: untilDate },
      },
      select: {
        id: true,
        name: true,
        city: true,
        interviewDate: true,
        employmentStatus: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
      },
      orderBy: { interviewDate: 'asc' },
      take: limit,
    }),
    // מועמדים שהיו בתהליך (inProcessAt / interviewDate / סטטוס REJECTED / ENDED) וירדו בעבר
    prisma.candidate.findMany({
      where: {
        updatedAt: { gte: sinceDate },
        OR: [
          { employmentStatus: { in: ['REJECTED', 'ENDED'] } },
          {
            inProcessAt: { not: null },
            NOT: { employmentStatus: { in: ['IN_PROCESS', 'EMPLOYED'] } },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        city: true,
        employmentStatus: true,
        inProcessAt: true,
        employmentEndAt: true,
        updatedAt: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
        applications: {
          select: {
            status: true,
            position: { select: { id: true, title: true, location: true } },
          },
          orderBy: { updatedAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    }),
    prisma.application.findMany({
      where: {
        status: { in: ['REJECTED', 'WITHDRAWN'] },
        updatedAt: { gte: sinceDate },
      },
      select: {
        id: true,
        status: true,
        updatedAt: true,
        candidate: { select: { id: true, name: true, city: true } },
        position: { select: { id: true, title: true, location: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    }),
    prisma.activityLog
      .findMany({
        where: {
          type: { in: ['CANDIDATE_DROPPED_FROM_IN_PROCESS', 'CANDIDATE_REJECTED', 'CANDIDATE_DROPPED_FROM_HIRED'] },
          createdAt: { gte: sinceDate },
        },
        select: { type: true, description: true, metadata: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: limit,
      })
      .catch(() => []),
    prisma.activityLog
      .findMany({
        where: {
          type: 'META_CAPI_SIGNAL_SENT',
          createdAt: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) },
        },
        select: { metadata: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 400,
      })
      .catch(() => []),
  ])

  const hired = hiredRows.map((c) => {
    const pos = c.inProcessPosition || c.applications[0]?.position || null
    return {
      candidateId: c.id,
      name: c.name,
      city: c.city,
      hiredAt: (c.hiredAt || c.updatedAt).toISOString(),
      ...classifyPositionForMemory({
        positionId: pos?.id,
        positionTitle: pos?.title,
        positionLocation: pos?.location,
      }),
    }
  })

  const inProcess = inProcessRows.map((c) => ({
    candidateId: c.id,
    name: c.name,
    city: c.city,
    inProcessAt: (c.inProcessAt || c.updatedAt).toISOString(),
    interviewDate: c.interviewDate ? c.interviewDate.toISOString() : null,
    ...classifyPositionForMemory({
      positionId: c.inProcessPosition?.id,
      positionTitle: c.inProcessPosition?.title,
      positionLocation: c.inProcessPosition?.location,
    }),
  }))

  const calendarItems: CrmRecruitmentMemoryAndCalendar['interviewsCalendar'] = []
  const seenCalendarKeys = new Set<string>()

  for (const iv of interviewTableRows) {
    if (!iv.candidate) continue
    const dayKey = `${iv.candidate.id}:${iv.scheduledAt.toISOString().slice(0, 10)}`
    seenCalendarKeys.add(dayKey)
    calendarItems.push({
      source: 'interview_table',
      candidateId: iv.candidate.id,
      candidateName: iv.candidate.name,
      city: iv.candidate.city,
      scheduledAt: iv.scheduledAt.toISOString(),
      status: iv.status,
      ...classifyPositionForMemory({
        positionId: iv.position?.id,
        positionTitle: iv.position?.title,
        positionLocation: iv.position?.location,
      }),
    })
  }

  for (const c of candidateCalendarRows) {
    if (!c.interviewDate) continue
    const dayKey = `${c.id}:${c.interviewDate.toISOString().slice(0, 10)}`
    if (seenCalendarKeys.has(dayKey)) continue
    seenCalendarKeys.add(dayKey)
    calendarItems.push({
      source: 'candidate_calendar_field',
      candidateId: c.id,
      candidateName: c.name,
      city: c.city,
      scheduledAt: c.interviewDate.toISOString(),
      status: c.employmentStatus || 'SCHEDULED',
      ...classifyPositionForMemory({
        positionId: c.inProcessPosition?.id,
        positionTitle: c.inProcessPosition?.title,
        positionLocation: c.inProcessPosition?.location,
      }),
    })
  }
  calendarItems.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))

  // איחוד כל מי שהיה בתהליך וירד בעבר (לפי משרה ותחום, ללא כפילויות)
  const droppedFromProcess: CrmRecruitmentMemoryAndCalendar['droppedFromProcess'] = []
  const seenDroppedKeys = new Set<string>()

  for (const log of droppedActivityLogs) {
    if (!log.metadata) continue
    try {
      const m = JSON.parse(log.metadata) as Record<string, unknown>
      const cid = String(m.candidateId || '')
      if (!cid) continue
      const posTitle = typeof m.positionTitle === 'string' ? m.positionTitle : null
      const posId = typeof m.positionId === 'string' ? m.positionId : null
      const dedupeKey = `${cid}:${posId || posTitle || 'general'}`
      if (seenDroppedKeys.has(dedupeKey)) continue
      seenDroppedKeys.add(dedupeKey)
      droppedFromProcess.push({
        candidateId: cid,
        name: String(m.candidateName || 'מועמד'),
        city: typeof m.city === 'string' ? m.city : null,
        droppedAt: log.createdAt.toISOString(),
        dropSource: 'activity_log',
        dropReasonHe:
          log.type === 'CANDIDATE_DROPPED_FROM_HIRED'
            ? 'ירד מהתקבלו'
            : log.type === 'CANDIDATE_REJECTED'
              ? 'לא התקבל אחרי תהליך'
              : 'ירד מהתהליך',
        ...classifyPositionForMemory({
          positionId: posId,
          positionTitle: posTitle,
          positionLocation: typeof m.positionLocation === 'string' ? m.positionLocation : null,
        }),
      })
    } catch {
      // מתעלמים ממטא-דאטה פגום
    }
  }

  for (const app of droppedAppRows) {
    if (!app.candidate) continue
    const dedupeKey = `${app.candidate.id}:${app.position?.id || app.position?.title || 'general'}`
    if (seenDroppedKeys.has(dedupeKey)) continue
    seenDroppedKeys.add(dedupeKey)
    droppedFromProcess.push({
      candidateId: app.candidate.id,
      name: app.candidate.name,
      city: app.candidate.city,
      droppedAt: app.updatedAt.toISOString(),
      dropSource: 'application',
      dropReasonHe: app.status === 'WITHDRAWN' ? 'פרש מהתהליך' : 'לא התקבל למשרה',
      ...classifyPositionForMemory({
        positionId: app.position?.id,
        positionTitle: app.position?.title,
        positionLocation: app.position?.location,
      }),
    })
  }

  for (const c of droppedCandidateRows) {
    const pos = c.inProcessPosition || c.applications[0]?.position || null
    const dedupeKey = `${c.id}:${pos?.id || pos?.title || 'general'}`
    if (seenDroppedKeys.has(dedupeKey)) continue
    seenDroppedKeys.add(dedupeKey)
    droppedFromProcess.push({
      candidateId: c.id,
      name: c.name,
      city: c.city,
      droppedAt: (c.employmentEndAt || c.updatedAt).toISOString(),
      dropSource: 'candidate_history',
      dropReasonHe:
        c.employmentStatus === 'ENDED'
          ? 'ירד מהתקבלו / הסתיים'
          : c.employmentStatus === 'REJECTED'
            ? 'לא התקבל'
            : 'היה בתהליך וירד',
      ...classifyPositionForMemory({
        positionId: pos?.id,
        positionTitle: pos?.title,
        positionLocation: pos?.location,
      }),
    })
  }

  // מיפוי סימון Meta CAPI לכל מועמד (האירוע האחרון שלו)
  const metaSyncByCandidate: Record<string, MetaSyncCandidateMark> = {}
  for (const log of metaSyncLogs) {
    if (!log.metadata) continue
    try {
      const m = JSON.parse(log.metadata) as Record<string, unknown>
      const cid = String(m.candidateId || '')
      if (!cid || metaSyncByCandidate[cid]) continue
      metaSyncByCandidate[cid] = {
        candidateId: cid,
        eventName: String(m.eventName || 'Schedule'),
        stage: String(m.stage || ''),
        domainKey: (m.domainKey as CrmCampaignDomainKey) || 'general',
        domainLabelHe: String(m.domainLabelHe || 'משרות כלליות'),
        positionTitle: typeof m.positionTitle === 'string' ? m.positionTitle : null,
        wasDroppedFromProcess: Boolean(m.wasDroppedFromProcess),
        syncedAt: log.createdAt.toISOString(),
      }
    } catch {
      // מתעלמים ממטא-דאטה פגום
    }
  }

  // חלוקה מסודרת לפי תחום (byDomain) — כך Meta והבוט לעולם לא מתבלבלים בין מחסנאים, מכירות, שירות וכו'!
  const domainAgg = new Map<
    CrmCampaignDomainKey,
    {
      domainKey: CrmCampaignDomainKey
      domainLabelHe: string
      recommendedRolePack: CampaignMetaRolePackKey
      hiredCount: number
      inProcessCount: number
      interviewsCount: number
      droppedFromProcessCount: number
      positionsSet: Set<string>
    }
  >()

  const touchDomain = (item: PositionRoleClassification) => {
    let bucket = domainAgg.get(item.domainKey)
    if (!bucket) {
      bucket = {
        domainKey: item.domainKey,
        domainLabelHe: item.domainLabelHe,
        recommendedRolePack: item.recommendedRolePack,
        hiredCount: 0,
        inProcessCount: 0,
        interviewsCount: 0,
        droppedFromProcessCount: 0,
        positionsSet: new Set<string>(),
      }
      domainAgg.set(item.domainKey, bucket)
    }
    if (item.positionTitle) bucket.positionsSet.add(item.positionTitle)
    return bucket
  }

  for (const item of hired) touchDomain(item).hiredCount += 1
  for (const item of inProcess) touchDomain(item).inProcessCount += 1
  for (const item of calendarItems) touchDomain(item).interviewsCount += 1
  for (const item of droppedFromProcess) touchDomain(item).droppedFromProcessCount += 1

  const byDomain = [...domainAgg.values()]
    .map((b) => ({
      domainKey: b.domainKey,
      domainLabelHe: b.domainLabelHe,
      recommendedRolePack: b.recommendedRolePack,
      hiredCount: b.hiredCount,
      inProcessCount: b.inProcessCount,
      interviewsCount: b.interviewsCount,
      droppedFromProcessCount: b.droppedFromProcessCount,
      samplePositions: [...b.positionsSet].slice(0, 6),
    }))
    .sort(
      (a, b) =>
        b.hiredCount + b.inProcessCount + b.interviewsCount + b.droppedFromProcessCount -
        (a.hiredCount + a.inProcessCount + a.interviewsCount + a.droppedFromProcessCount)
    )

  const scheduleCandidateIds = new Set<string>([
    ...inProcess.map((c) => c.candidateId),
    ...calendarItems.map((i) => i.candidateId),
  ])

  return {
    generatedAt: new Date().toISOString(),
    daysBack,
    upcomingDays,
    summary: {
      hiredCount: hired.length,
      inProcessCount: inProcess.length,
      interviewsCalendarCount: calendarItems.length,
      droppedFromProcessCount: droppedFromProcess.length,
      metaScheduleSignalsCount: scheduleCandidateIds.size,
      metaSyncedCandidatesCount: Object.keys(metaSyncByCandidate).length,
    },
    byDomain,
    hired,
    inProcess,
    droppedFromProcess: droppedFromProcess.slice(0, limit),
    interviewsCalendar: calendarItems,
    metaSyncByCandidate,
  }
}
