import { NextRequest, NextResponse } from 'next/server'
import {
  downloadTwilioMediaDocument,
  ingestWhatsAppCandidateLead,
  verifyTwilioWebhookSignature,
  type WhatsAppDocumentInput,
} from '@/lib/whatsapp-cloud-ingest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'
const UNSUB_CONFIRM_TWIML =
  '<?xml version="1.0" encoding="UTF-8"?><Response><Message>הוסרת מרשימת התפוצה של 22JOBS בהצלחה.</Message></Response>'

function twimlResponse(xml: string, status = 200) {
  return new NextResponse(xml, {
    status,
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  })
}

function resolvePublicWebhookUrl(request: NextRequest): string {
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https'
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || request.headers.get('host')
  if (host) {
    const parsed = new URL(request.url)
    return `${proto}://${host}${parsed.pathname}${parsed.search}`
  }
  return request.url
}

export async function GET() {
  return NextResponse.json(
    { status: 'WhatsApp Business webhook is active' },
    { headers: { 'Cache-Control': 'private, no-store' } }
  )
}

/**
 * POST /api/whatsapp-webhook
 * Webhook מאובטח ל-Twilio WhatsApp Business API (מאומת עם X-Twilio-Signature):
 * קולט הודעות נכנסות, קובצי קורות חיים (PDF/DOCX/DOC/TXT) ושיוך למודעת Meta (ReferralSourceId / CtwaClid).
 */
export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData()
    const formParams: Record<string, string> = {}
    for (const [key, value] of formData.entries()) {
      if (typeof value === 'string') {
        formParams[key] = value
      }
    }

    const sigCheck = verifyTwilioWebhookSignature({
      signatureHeader: request.headers.get('x-twilio-signature'),
      webhookUrl: resolvePublicWebhookUrl(request),
      formParams,
    })
    if (!sigCheck.ok) {
      return NextResponse.json(
        { error: sigCheck.error },
        { status: sigCheck.status, headers: { 'Cache-Control': 'private, no-store' } }
      )
    }

    const from = (formParams.From || '').trim()
    if (!from) {
      return twimlResponse(EMPTY_TWIML)
    }

    const body = (formParams.Body || '').trim()
    const profileName = (formParams.ProfileName || '').trim() || null
    const messageSid = (formParams.MessageSid || formParams.SmsMessageSid || '').trim() || null
    const numMedia = Number.parseInt(formParams.NumMedia || '0', 10) || 0

    let docInput: WhatsAppDocumentInput | null = null
    if (numMedia > 0 && formParams.MediaUrl0) {
      const downloaded = await downloadTwilioMediaDocument(formParams.MediaUrl0).catch(() => null)
      if (downloaded) {
        const mimeType = formParams.MediaContentType0 || downloaded.mimeType
        docInput = {
          fileName: formParams.MediaFilename0 || undefined,
          mimeType,
          buffer: downloaded.buffer,
        }
      }
    }

    const referralSourceId = (formParams.ReferralSourceId || '').trim() || null
    const referralHeadline = (formParams.ReferralHeadline || '').trim() || null
    const referralBody = (formParams.ReferralBody || '').trim() || null
    const referralSourceUrl = (formParams.ReferralSourceUrl || '').trim() || null
    const referralCtwaClid = (formParams.ReferralCtwaClid || '').trim() || null

    const result = await ingestWhatsAppCandidateLead({
      channel: 'twilio_webhook',
      messageId: messageSid,
      senderPhone: from,
      profileName,
      messageText: body,
      adReferral:
        referralSourceId || referralCtwaClid || referralHeadline
          ? {
              sourceType: formParams.ReferralSourceType || 'ad',
              sourceId: referralSourceId,
              headline: referralHeadline,
              body: referralBody,
              sourceUrl: referralSourceUrl,
              ctwaClid: referralCtwaClid,
            }
          : null,
      document: docInput,
    })

    if (result.action === 'unsubscribed' && !result.isNewCandidate) {
      return twimlResponse(UNSUB_CONFIRM_TWIML)
    }

    return twimlResponse(EMPTY_TWIML)
  } catch {
    console.error('[api/whatsapp-webhook POST] Processing failed')
    return twimlResponse(EMPTY_TWIML)
  }
}
