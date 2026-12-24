import { NextRequest, NextResponse } from 'next/server'
import {
  authenticateMuseBridgeRequest,
  buildMuseBridgeSnapshotPayload,
  extractMuseClientIdentifier,
  museBridgeGetQuerySchema,
  museBridgePostBodySchema,
  museBridgeRateLimiter,
  runMuseBridgeSyncAction,
} from '@/lib/muse-crm-bridge'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
} as const

export async function GET(request: NextRequest) {
  try {
    const auth = authenticateMuseBridgeRequest(request)
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error, code: auth.code },
        { status: auth.status, headers: PRIVATE_HEADERS }
      )
    }

    if (auth.actor === 'team') {
      return NextResponse.json(
        { error: 'Team key is recruitment only, use list_jobs/list_candidates', code: 'TEAM_KEY_RECRUITMENT_ONLY' },
        { status: 403, headers: PRIVATE_HEADERS }
      )
    }
    const rate = museBridgeRateLimiter.check(`${auth.actor}:${extractMuseClientIdentifier(request)}`)
    if (!rate.ok) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', code: 'MUSE_BRIDGE_RATE_LIMITED' },
        {
          status: rate.status,
          headers: {
            ...PRIVATE_HEADERS,
            'Retry-After': String(rate.retryAfterSeconds),
          },
        }
      )
    }

    const { searchParams } = new URL(request.url)
    const parsed = museBridgeGetQuerySchema.safeParse({
      domain: searchParams.get('domain') || undefined,
      city: searchParams.get('city') || undefined,
      search: searchParams.get('search') || undefined,
      includePositions: searchParams.get('includePositions') || undefined,
      limit: searchParams.get('limit') || undefined,
      daysBack: searchParams.get('daysBack') || undefined,
    })

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid query parameters', code: 'INVALID_INPUT' },
        { status: 400, headers: PRIVATE_HEADERS }
      )
    }

    const data = await buildMuseBridgeSnapshotPayload(parsed.data)
    return NextResponse.json(data, { status: 200, headers: PRIVATE_HEADERS })
  } catch {
    console.error('[api/muse/bridge GET] Request failed')
    return NextResponse.json(
      { error: 'Internal server error', code: 'INTERNAL_ERROR' },
      { status: 500, headers: PRIVATE_HEADERS }
    )
  }
}

/**
 * POST /api/muse/bridge
 * מאפשר לסוכן Meta Muse להפעיל:
 * - evaluate_candidate_matches: התאמת מאגר מועמדים קיימים למשרות פתוחות לפי עיר/תחום (או לפי candidateId), עם הגנת PII קשיחה.
 * - list_candidates / list_jobs / candidate_history / job_pipeline / recruiter_report_data: קריאה בלבד לדוחות מגייסים.
 * - ingest_whatsapp_lead: קליטת ליד וואטסאפ חדש ל-CRM.
 * - sync_recent_capi_signals / sync_custom_audience: סנכרון SHA-256 ל-Meta CAPI או Custom Audience.
 * - create_job / update_job / close_job: כתיבת משרות רק עם approved=true ואישור אבירן, עם יומן ביקורת ובלי מחיקה. tags[] מתמזג לתגיות הקיימות בלי כפילות ובלי הסרה, ו-list_jobs מחזיר tags. employerName/employerId פנימיים ל-Muse בלבד.
 * - backfill_candidate_stories: מילוי אחורה מוגבל של story v2 (scope=recent90 כל הארץ/90 יום, scope=all כל המאגר עם CV), מקסימום 50 למנה.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = authenticateMuseBridgeRequest(request)
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error, code: auth.code },
        { status: auth.status, headers: PRIVATE_HEADERS }
      )
    }

    const rate = museBridgeRateLimiter.check(`${auth.actor}:${extractMuseClientIdentifier(request)}`)
    if (!rate.ok) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', code: 'MUSE_BRIDGE_RATE_LIMITED' },
        {
          status: rate.status,
          headers: {
            ...PRIVATE_HEADERS,
            'Retry-After': String(rate.retryAfterSeconds),
          },
        }
      )
    }

    const rawBody = await request.json().catch(() => null)
    const parsed = museBridgePostBodySchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request body', code: 'INVALID_INPUT' },
        { status: 400, headers: PRIVATE_HEADERS }
      )
    }

    const { httpStatus, ...body } = await runMuseBridgeSyncAction(parsed.data, auth.actor)
    return NextResponse.json(body, {
      status: httpStatus,
      headers: PRIVATE_HEADERS,
    })
  } catch {
    console.error('[api/muse/bridge POST] Request failed')
    return NextResponse.json(
      { error: 'Internal server error', code: 'INTERNAL_ERROR' },
      { status: 500, headers: PRIVATE_HEADERS }
    )
  }
}
