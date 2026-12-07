import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import {
  buildMetaCrmIntelligenceSnapshot,
  getCrmRecruitmentMemoryAndCalendar,
  sendCrmConversionSignalToMeta,
  syncQualifiedCandidatesToMetaAudience,
  syncRecentCrmSignalsToMetaCapi,
} from '@/lib/meta-crm-bridge'

const postSyncSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('sync_recent_capi_signals'),
    daysBack: z.number().int().min(1).max(7).optional(),
    testEventCode: z.string().trim().min(2).max(64).optional(),
  }),
  z.object({
    action: z.literal('sync_custom_audience'),
    audienceName: z.string().trim().min(3).max(120).optional(),
    maxCandidates: z.number().int().min(20).max(5000).optional(),
  }),
  z.object({
    action: z.literal('send_single_capi_signal'),
    stage: z.enum(['NEW_LEAD', 'IN_PROCESS', 'INTERVIEW', 'HIRED']),
    candidateId: z.string().trim().min(1).max(120),
    candidateName: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(32).optional(),
    email: z.string().email().optional(),
    city: z.string().trim().max(80).optional(),
    positionId: z.string().trim().max(120).optional(),
    positionTitle: z.string().trim().max(160).optional(),
    positionLocation: z.string().trim().max(120).optional(),
    testEventCode: z.string().trim().min(2).max(64).optional(),
  }),
])

/**
 * GET /api/meta-ads/sync
 * מחזיר תמונת מודיעין חיה המאחדת בין המשרות הפעילות והמועמדים ב-CRM לבין הקמפיינים הפעילים ב-Meta API.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const [snapshot, recruitmentMemoryAndCalendar] = await Promise.all([
      buildMetaCrmIntelligenceSnapshot(),
      getCrmRecruitmentMemoryAndCalendar({ daysBack: 30, upcomingDays: 14, limit: 35 }),
    ])
    return NextResponse.json({
      ...snapshot,
      recruitmentMemoryAndCalendar,
    })
  } catch (error) {
    console.error('[api/meta-ads/sync GET] Error:', error instanceof Error ? error.message : String(error))
    return NextResponse.json({ error: 'שגיאה בקריאת סנכרון Meta מול ה-CRM' }, { status: 500 })
  }
}

/**
 * POST /api/meta-ads/sync
 * משדר ל-Meta API אותות המרה מה-CRM (CAPI) או מסנכרן קהל מותאם אישית (Custom Audience) של מועמדים איכותיים ומושמים.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    const parsed = postSyncSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'קלט לא תקין לבקשת הסנכרון', details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const payload = parsed.data

    if (payload.action === 'sync_recent_capi_signals') {
      const result = await syncRecentCrmSignalsToMetaCapi({
        daysBack: payload.daysBack,
        testEventCode: payload.testEventCode,
      })
      return NextResponse.json(result, { status: result.ok ? 200 : 502 })
    }

    if (payload.action === 'sync_custom_audience') {
      const result = await syncQualifiedCandidatesToMetaAudience({
        audienceName: payload.audienceName,
        maxCandidates: payload.maxCandidates,
      })
      return NextResponse.json(result, { status: result.ok ? 200 : 502 })
    }

    const singleRes = await sendCrmConversionSignalToMeta({
      stage: payload.stage,
      candidateId: payload.candidateId,
      candidateName: payload.candidateName,
      phone: payload.phone,
      email: payload.email,
      city: payload.city,
      positionId: payload.positionId,
      positionTitle: payload.positionTitle,
      positionLocation: payload.positionLocation,
      testEventCode: payload.testEventCode,
    })
    return NextResponse.json(singleRes, { status: singleRes.ok || singleRes.skipped ? 200 : 502 })
  } catch (error) {
    console.error('[api/meta-ads/sync POST] Error:', error instanceof Error ? error.message : String(error))
    return NextResponse.json({ error: 'שגיאה בשידור סנכרון ה-CRM ל-Meta' }, { status: 500 })
  }
}
