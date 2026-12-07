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
  loadActiveEnrichedCrmPositions,
  resolvePositionSmartGeography,
  type CrmCampaignDomainKey,
  type SmartCampaignCluster,
} from './crm-campaign-intelligence'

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

  return {
    event_name: stageMeta.eventName,
    event_time: eventTime,
    event_id: eventId,
    action_source: 'system_generated',
    user_data: userData,
    custom_data: {
      currency: 'ILS',
      value: stageMeta.valueIls,
      content_category: domainClassification?.primaryDomain || 'general',
      content_name: domainClassification?.detectedRolesHe?.[0] || stageMeta.labelHe,
      crm_stage: input.stage,
      job_city: geoInfo?.metaAnchorCity || geoInfo?.primaryCity || undefined,
      job_region: geoInfo?.macroRegion || undefined,
    },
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
  breakdown: { hired: number; interviews: number; inProcess: number }
  error?: string
}> {
  const token = await resolveMetaBridgeToken()
  if (!token) {
    return {
      ok: false,
      sentEventsCount: 0,
      eventsReceivedByMeta: 0,
      breakdown: { hired: 0, interviews: 0, inProcess: 0 },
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
        inProcessAt: true,
        updatedAt: true,
        inProcessPosition: { select: { id: true, title: true, location: true } },
      },
      take: 150,
    }),
  ])

  const events: Array<Record<string, unknown>> = []
  const seenEventIds = new Set<string>()
  const pushUniqueEvent = (ev: Record<string, unknown> | null): boolean => {
    if (!ev) return false
    const eid = String(ev.event_id || '')
    if (eid && seenEventIds.has(eid)) return false
    if (eid) seenEventIds.add(eid)
    events.push(ev)
    return true
  }

  let hiredCount = 0
  let interviewCount = 0
  let inProcessCount = 0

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
    if (pushUniqueEvent(ev)) {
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
    if (pushUniqueEvent(ev)) {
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
    if (pushUniqueEvent(ev)) {
      interviewCount += 1
    }
  }

  for (const c of recentInProcess) {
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
      eventTimeSec: Math.floor((c.inProcessAt || c.updatedAt).getTime() / 1000),
    })
    if (pushUniqueEvent(ev)) {
      inProcessCount += 1
    }
  }

  if (events.length === 0) {
    return {
      ok: true,
      sentEventsCount: 0,
      eventsReceivedByMeta: 0,
      breakdown: { hired: 0, interviews: 0, inProcess: 0 },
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

  return {
    ok: true,
    sentEventsCount: events.length,
    eventsReceivedByMeta: totalReceived,
    breakdown: {
      hired: hiredCount,
      interviews: interviewCount,
      inProcess: inProcessCount,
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

export interface CrmRecruitmentMemoryAndCalendar {
  generatedAt: string
  daysBack: number
  upcomingDays: number
  summary: {
    hiredCount: number
    inProcessCount: number
    interviewsCalendarCount: number
    metaScheduleSignalsCount: number
  }
  hired: Array<{
    candidateId: string
    name: string
    city: string | null
    positionTitle: string | null
    positionLocation: string | null
    hiredAt: string
  }>
  inProcess: Array<{
    candidateId: string
    name: string
    city: string | null
    positionTitle: string | null
    positionLocation: string | null
    inProcessAt: string
    interviewDate: string | null
  }>
  interviewsCalendar: Array<{
    source: 'interview_table' | 'candidate_calendar_field'
    candidateId: string
    candidateName: string
    city: string | null
    positionTitle: string | null
    scheduledAt: string
    status: string
  }>
}

/**
 * מחבר את זיכרון הגיוס ויומן הראיונות של ה-CRM:
 * מחזיר בזמן אמת מי התקבל לעבודה, מי בתהליך / נכנס לתהליך, ומי ביומן הראיונות (כולל שדה interviewDate בכרטיס המועמד).
 */
export async function getCrmRecruitmentMemoryAndCalendar(options?: {
  daysBack?: number
  upcomingDays?: number
  limit?: number
}): Promise<CrmRecruitmentMemoryAndCalendar> {
  const daysBack = Math.min(Math.max(Number(options?.daysBack || 30), 1), 90)
  const upcomingDays = Math.min(Math.max(Number(options?.upcomingDays || 14), 1), 60)
  const limit = Math.min(Math.max(Number(options?.limit || 40), 5), 100)

  const sinceDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000)
  const untilDate = new Date(Date.now() + upcomingDays * 24 * 60 * 60 * 1000)

  const [hiredRows, inProcessRows, interviewTableRows, candidateCalendarRows] = await Promise.all([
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
        inProcessPosition: { select: { title: true, location: true } },
      },
      orderBy: [{ hiredAt: 'desc' }, { updatedAt: 'desc' }],
      take: limit,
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
        city: true,
        inProcessAt: true,
        interviewDate: true,
        updatedAt: true,
        inProcessPosition: { select: { title: true, location: true } },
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
        position: { select: { title: true } },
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
        inProcessPosition: { select: { title: true } },
      },
      orderBy: { interviewDate: 'asc' },
      take: limit,
    }),
  ])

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
      positionTitle: iv.position?.title || null,
      scheduledAt: iv.scheduledAt.toISOString(),
      status: iv.status,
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
      positionTitle: c.inProcessPosition?.title || null,
      scheduledAt: c.interviewDate.toISOString(),
      status: c.employmentStatus || 'SCHEDULED',
    })
  }

  calendarItems.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))

  const scheduleCandidateIds = new Set<string>([
    ...inProcessRows.map((c) => c.id),
    ...calendarItems.map((i) => i.candidateId),
  ])

  return {
    generatedAt: new Date().toISOString(),
    daysBack,
    upcomingDays,
    summary: {
      hiredCount: hiredRows.length,
      inProcessCount: inProcessRows.length,
      interviewsCalendarCount: calendarItems.length,
      metaScheduleSignalsCount: scheduleCandidateIds.size,
    },
    hired: hiredRows.map((c) => ({
      candidateId: c.id,
      name: c.name,
      city: c.city,
      positionTitle: c.inProcessPosition?.title || null,
      positionLocation: c.inProcessPosition?.location || null,
      hiredAt: (c.hiredAt || c.updatedAt).toISOString(),
    })),
    inProcess: inProcessRows.map((c) => ({
      candidateId: c.id,
      name: c.name,
      city: c.city,
      positionTitle: c.inProcessPosition?.title || null,
      positionLocation: c.inProcessPosition?.location || null,
      inProcessAt: (c.inProcessAt || c.updatedAt).toISOString(),
      interviewDate: c.interviewDate ? c.interviewDate.toISOString() : null,
    })),
    interviewsCalendar: calendarItems,
  }
}
