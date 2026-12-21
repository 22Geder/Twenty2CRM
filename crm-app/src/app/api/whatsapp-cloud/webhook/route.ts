import { NextRequest, NextResponse } from 'next/server'
import {
  metaCloudWebhookPayloadSchema,
  processMetaCloudWebhookPayload,
  verifyMetaWebhookSignature,
  verifyMetaWebhookSubscription,
} from '@/lib/whatsapp-cloud-ingest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
} as const

const ipWindowMap = new Map<string, { resetAt: number; count: number }>()
const RATE_WINDOW_MS = 60_000
const MAX_REQ_PER_WINDOW = 120
const MAX_TRACKED_IPS = 1_000

function checkWebhookRateLimit(request: NextRequest): boolean {
  const now = Date.now()
  for (const [k, v] of ipWindowMap) {
    if (v.resetAt <= now) ipWindowMap.delete(k)
  }
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'meta-webhook'
  let entry = ipWindowMap.get(ip)
  if (!entry) {
    if (ipWindowMap.size >= MAX_TRACKED_IPS) return false
    entry = { resetAt: now + RATE_WINDOW_MS, count: 0 }
    ipWindowMap.set(ip, entry)
  }
  if (entry.count >= MAX_REQ_PER_WINDOW) return false
  entry.count += 1
  return true
}

/**
 * GET /api/whatsapp-cloud/webhook
 * אימות Webhook מול Meta Developers (hub.mode=subscribe, hub.verify_token, hub.challenge).
 */
export async function GET(request: NextRequest) {
  try {
    if (!checkWebhookRateLimit(request)) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: PRIVATE_HEADERS }
      )
    }

    const { searchParams } = new URL(request.url)
    const verification = verifyMetaWebhookSubscription({
      mode: searchParams.get('hub.mode'),
      verifyToken: searchParams.get('hub.verify_token'),
      challenge: searchParams.get('hub.challenge'),
    })

    if (!verification.ok) {
      return NextResponse.json(
        { error: verification.error },
        { status: verification.status, headers: PRIVATE_HEADERS }
      )
    }

    return new NextResponse(verification.challenge, {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  } catch {
    console.error('[api/whatsapp-cloud/webhook GET] Verification failed')
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: PRIVATE_HEADERS }
    )
  }
}

/**
 * POST /api/whatsapp-cloud/webhook
 * קולט הודעות וקובצי קורות חיים מ-WhatsApp Business Cloud API (מאומת ב-X-Hub-Signature-256),
 * שומר מועמד + קובץ קו"ח + שיוך למודעת Meta (referral / ctwa_clid), ומשדר Lead ל-Meta CAPI.
 */
export async function POST(request: NextRequest) {
  try {
    if (!checkWebhookRateLimit(request)) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: PRIVATE_HEADERS }
      )
    }

    const arrayBuf = await request.arrayBuffer()
    if (arrayBuf.byteLength > 2 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'Payload too large' },
        { status: 413, headers: PRIVATE_HEADERS }
      )
    }

    const rawBody = Buffer.from(arrayBuf)
    const sigCheck = verifyMetaWebhookSignature(
      rawBody,
      request.headers.get('x-hub-signature-256')
    )
    if (!sigCheck.ok) {
      return NextResponse.json(
        { error: sigCheck.error },
        { status: sigCheck.status, headers: PRIVATE_HEADERS }
      )
    }

    let rawJson: unknown
    try {
      rawJson = JSON.parse(rawBody.toString('utf8'))
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON payload' },
        { status: 400, headers: PRIVATE_HEADERS }
      )
    }

    const parsed = metaCloudWebhookPayloadSchema.safeParse(rawJson)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid webhook payload' },
        { status: 400, headers: PRIVATE_HEADERS }
      )
    }

    const summary = await processMetaCloudWebhookPayload(parsed.data)
    return NextResponse.json(
      { ok: true, ...summary },
      { status: 200, headers: PRIVATE_HEADERS }
    )
  } catch {
    console.error('[api/whatsapp-cloud/webhook POST] Processing failed')
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: PRIVATE_HEADERS }
    )
  }
}
