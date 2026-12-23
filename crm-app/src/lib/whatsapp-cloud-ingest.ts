import crypto from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import twilio from 'twilio'
import { z } from 'zod'
import { prisma } from './prisma'
import { createCandidateUpdate } from './candidate-updates'
import { extractTextFromJobFile, sanitizeExtractedText } from './document-text-extraction'
import { extractCandidateCity } from './matching-location'
import { sendCrmConversionSignalToMeta } from './meta-crm-bridge'
import { findMatchingTags } from './recruitment-tags'
import { ensureDirectoryExists, filePathToUrl, getResumesPath } from './storage-config'
import { sanitizeEmployerNamesFromText } from './crm-campaign-intelligence'
import { ensureCandidateStory } from './candidate-story'

export const WHATSAPP_MAX_MEDIA_BYTES = 10 * 1024 * 1024 // 10MB max per safety rules
const META_GRAPH_BASE = 'https://graph.facebook.com/v22.0'
const MAX_PROCESSED_MSG_CACHE = 2_000
const processedMessageIdsCache = new Set<string>()

const ALLOWED_META_MEDIA_HOST_SUFFIXES = ['.fbsbx.com', '.whatsapp.net', '.facebook.com'] as const
const ALLOWED_TWILIO_MEDIA_HOST_SUFFIXES = ['.twilio.com', '.twiliocdn.com'] as const

const MIME_TO_EXT: Record<string, 'pdf' | 'docx' | 'doc' | 'txt'> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'application/vnd.ms-word': 'doc',
  'text/plain': 'txt',
}

const SUPPORTED_EXTS = new Set(['pdf', 'docx', 'doc', 'txt'])

export interface WhatsAppAdReferral {
  sourceType?: string | null
  sourceId?: string | null
  campaignId?: string | null
  adsetId?: string | null
  headline?: string | null
  body?: string | null
  sourceUrl?: string | null
  ctwaClid?: string | null
}

export interface WhatsAppDocumentInput {
  fileName?: string | null
  mimeType?: string | null
  buffer: Buffer
}

export interface WhatsAppLeadIngestInput {
  channel: 'meta_cloud_webhook' | 'twilio_webhook' | 'muse_bridge'
  messageId?: string | null
  senderPhone: string
  profileName?: string | null
  messageText?: string | null
  adReferral?: WhatsAppAdReferral | null
  document?: WhatsAppDocumentInput | null
}

export interface WhatsAppLeadIngestResult {
  ok: boolean
  action: 'ingested' | 'duplicate_skipped' | 'unsubscribed'
  candidateId?: string
  isNewCandidate?: boolean
  resumeSaved?: boolean
  resumeExtractedChars?: number
  city?: string | null
  matchedTagsCount?: number
  attributedAdId?: string | null
}

export function clearWhatsAppIngestCacheForTest(): void {
  processedMessageIdsCache.clear()
}

function rememberMessageId(id: string): void {
  processedMessageIdsCache.add(id)
  if (processedMessageIdsCache.size > MAX_PROCESSED_MSG_CACHE) {
    const oldest = processedMessageIdsCache.values().next().value
    if (oldest) processedMessageIdsCache.delete(oldest)
  }
}

function timingSafeStringEquals(expected: string, provided: string): boolean {
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest()
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest()
  return crypto.timingSafeEqual(expectedDigest, providedDigest)
}

export function normalizeWhatsAppPhone(raw: string): {
  localPhone: string
  intlDigits: string
  lookupVariants: string[]
} | null {
  const cleaned = raw.replace(/^whatsapp:/i, '').trim()
  const digits = cleaned.replace(/\D+/g, '')
  if (digits.length < 9 || digits.length > 15) return null

  let localPhone = digits
  let intlDigits = digits

  if (digits.startsWith('972') && digits.length >= 11 && digits.length <= 12) {
    localPhone = `0${digits.slice(3)}`
    intlDigits = digits
  } else if (digits.startsWith('0') && digits.length === 10) {
    localPhone = digits
    intlDigits = `972${digits.slice(1)}`
  } else if (digits.length === 9 && digits.startsWith('5')) {
    localPhone = `0${digits}`
    intlDigits = `972${digits}`
  }

  const dashed =
    localPhone.length === 10 ? `${localPhone.slice(0, 3)}-${localPhone.slice(3)}` : localPhone

  const lookupVariants = Array.from(
    new Set([localPhone, dashed, intlDigits, `+${intlDigits}`].filter(Boolean))
  )

  return { localPhone, intlDigits, lookupVariants }
}

export function isWhatsAppUnsubscribeMessage(text?: string | null): boolean {
  if (!text) return false
  const clean = text.trim().toLowerCase()
  if (!clean || clean.length > 40) return false
  return /^(0|stop|unsubscribe|הסר|הסרה|תסיר|הפסק|לא מעוניין בתפוצה)$/i.test(clean)
}

export function verifyMetaWebhookSubscription(params: {
  mode: string | null
  verifyToken: string | null
  challenge: string | null
}):
  | { ok: true; challenge: string }
  | { ok: false; status: 400 | 403 | 503; error: string } {
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()
  if (!expected || expected.length < 12) {
    return { ok: false, status: 503, error: 'Webhook verify token not configured' }
  }
  if (params.mode !== 'subscribe' || !params.challenge) {
    return { ok: false, status: 400, error: 'Invalid subscription query' }
  }
  if (!params.verifyToken || !timingSafeStringEquals(expected, params.verifyToken)) {
    return { ok: false, status: 403, error: 'Forbidden' }
  }
  return { ok: true, challenge: params.challenge }
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | null
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const appSecret =
    process.env.WHATSAPP_APP_SECRET?.trim() || process.env.META_APP_SECRET?.trim()
  if (!appSecret) {
    return { ok: false, status: 503, error: 'Webhook signature secret not configured' }
  }
  if (!signatureHeader) {
    return { ok: false, status: 401, error: 'Missing signature' }
  }
  const match = signatureHeader.trim().match(/^sha256=([a-f0-9]{64})$/i)
  if (!match?.[1]) {
    return { ok: false, status: 401, error: 'Invalid signature format' }
  }
  const providedBuf = Buffer.from(match[1].toLowerCase(), 'hex')
  const expectedBuf = crypto.createHmac('sha256', appSecret).update(rawBody).digest()
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { ok: false, status: 401, error: 'Invalid signature' }
  }
  return { ok: true }
}

export function verifyTwilioWebhookSignature(params: {
  signatureHeader: string | null
  webhookUrl: string
  formParams: Record<string, string>
}): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim()
  if (!authToken) {
    return { ok: false, status: 503, error: 'Twilio auth token not configured' }
  }
  if (!params.signatureHeader) {
    return { ok: false, status: 401, error: 'Missing Twilio signature' }
  }
  const valid = twilio.validateRequest(
    authToken,
    params.signatureHeader,
    params.webhookUrl,
    params.formParams
  )
  return valid ? { ok: true } : { ok: false, status: 401, error: 'Invalid Twilio signature' }
}

function isAllowedHttpsHost(
  rawUrl: string,
  allowedSuffixes: readonly string[]
): URL | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return null
    if (parsed.username || parsed.password) return null
    const host = parsed.hostname.toLowerCase()
    const allowed = allowedSuffixes.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
    )
    return allowed ? parsed : null
  } catch {
    return null
  }
}

export async function downloadMetaCloudDocument(mediaId: string): Promise<{
  buffer: Buffer
  mimeType: string | null
} | null> {
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(mediaId)) return null
  const token =
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() || process.env.META_ADS_ACCESS_TOKEN?.trim()
  if (!token) return null

  const metaRes = await fetch(`${META_GRAPH_BASE}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  })
  if (!metaRes.ok) return null

  const metaJson = (await metaRes.json()) as {
    url?: string
    mime_type?: string
    file_size?: number
  }
  if (!metaJson.url) return null
  if (typeof metaJson.file_size === 'number' && metaJson.file_size > WHATSAPP_MAX_MEDIA_BYTES) {
    return null
  }

  const safeUrl = isAllowedHttpsHost(metaJson.url, ALLOWED_META_MEDIA_HOST_SUFFIXES)
  if (!safeUrl) return null

  const fileRes = await fetch(safeUrl.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(25_000),
  })
  if (!fileRes.ok) return null

  const ab = await fileRes.arrayBuffer()
  if (ab.byteLength === 0 || ab.byteLength > WHATSAPP_MAX_MEDIA_BYTES) return null

  return {
    buffer: Buffer.from(ab),
    mimeType: metaJson.mime_type || fileRes.headers.get('content-type'),
  }
}

export async function downloadTwilioMediaDocument(mediaUrl: string): Promise<{
  buffer: Buffer
  mimeType: string | null
} | null> {
  const safeUrl = isAllowedHttpsHost(mediaUrl, ALLOWED_TWILIO_MEDIA_HOST_SUFFIXES)
  if (!safeUrl) return null

  const sid = process.env.TWILIO_ACCOUNT_SID?.trim()
  const token = process.env.TWILIO_AUTH_TOKEN?.trim()
  if (!sid || !token) return null

  const basic = Buffer.from(`${sid}:${token}`, 'utf8').toString('base64')
  const res = await fetch(safeUrl.toString(), {
    headers: { Authorization: `Basic ${basic}` },
    signal: AbortSignal.timeout(25_000),
  })
  if (!res.ok) return null

  const ab = await res.arrayBuffer()
  if (ab.byteLength === 0 || ab.byteLength > WHATSAPP_MAX_MEDIA_BYTES) return null

  return {
    buffer: Buffer.from(ab),
    mimeType: res.headers.get('content-type'),
  }
}

function resolveResumeExtension(
  fileName?: string | null,
  mimeType?: string | null
): 'pdf' | 'docx' | 'doc' | 'txt' | null {
  const ext = fileName?.split('.').pop()?.toLowerCase()?.trim() || ''
  if (SUPPORTED_EXTS.has(ext)) {
    return ext as 'pdf' | 'docx' | 'doc' | 'txt'
  }
  const cleanMime = mimeType?.toLowerCase().split(';')[0]?.trim() || ''
  return MIME_TO_EXT[cleanMime] ?? null
}

function sanitizeResumeTextPreservingLines(text: string): string {
  if (!text || typeof text !== 'string') return ''
  return text
    .replace(/<script[\s\S]*?<\/script>|<iframe[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h[1-6]|section|article)>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2028\u2029\u000B\u000C]/g, '\n')
    .replace(/[ \t\f\v\u00A0\u2007\u202F]+/g, ' ')
    .replace(/^ +| +$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function extractResumeTextSafe(
  buffer: Buffer,
  ext: 'pdf' | 'docx' | 'doc' | 'txt'
): Promise<string> {
  if (ext === 'pdf') {
    // חובה לפי cv-upload-safety: require('pdf-parse/lib/pdf-parse') עם fallback ל-require('pdf-parse')
    let pdfParseFn: (buf: Buffer) => Promise<{ text?: string }>
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      pdfParseFn = require('pdf-parse/lib/pdf-parse')
    } catch {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      pdfParseFn = require('pdf-parse')
    }
    const parsed = await pdfParseFn(buffer)
    return sanitizeResumeTextPreservingLines(parsed.text || '')
  }
  if (ext === 'txt') {
    return sanitizeResumeTextPreservingLines(buffer.toString('utf8'))
  }
  return extractTextFromJobFile(buffer, `resume.${ext}`)
}

function extractEmailFromText(text: string): string | null {
  const match = text.match(/[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}/)
  return match?.[0]?.toLowerCase() ?? null
}

function extractExplicitResidenceFromMessage(messageText: string): string | null {
  if (!messageText) return null
  const match = messageText.match(
    /(?:^|[\s,.!?;:])(?:אני\s+)?(?:גר|גרה|מתגורר|מתגוררת)\s+ב([א-ת"'\-\s]{2,28}?)(?=$|[\s,.!?;:]|\s+(?:ו|עם|מחפש|מחפשת|מעוניין|מעוניינת|הגעתי|ראיתי))/
  )
  if (!match?.[1]) return null
  return extractCandidateCity(`מגורים: ${match[1].trim()}`)
}

function extractCandidateNameFromResumeOrProfile(
  profileName?: string | null,
  resumeText?: string | null,
  fallbackPhone?: string
): string {
  const cleanProfile = (profileName || '')
    .replace(/[<>"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleanProfile.length >= 2 && !/^\+?\d+$/.test(cleanProfile)) {
    return cleanProfile.slice(0, 80)
  }

  if (resumeText) {
    const nameMatch = resumeText.match(
      /(?:שם(?:\s+מלא)?|name)\s*[:\-]\s*([א-תA-Za-z][א-תA-Za-z\s"'-]{2,45})/i
    )
    if (nameMatch?.[1]?.trim()) {
      return nameMatch[1].trim().slice(0, 80)
    }
  }

  return `מועמד וואטסאפ ${fallbackPhone?.slice(-4) || ''}`.trim()
}

async function isDuplicateInboundMessage(messageId?: string | null): Promise<boolean> {
  const cleanId = messageId?.trim()
  if (!cleanId) return false
  if (processedMessageIdsCache.has(cleanId)) return true

  const recentCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const existing = await prisma.activityLog.findFirst({
    where: {
      type: 'WHATSAPP_LEAD_INGESTED',
      createdAt: { gte: recentCutoff },
      metadata: { contains: `"messageId":${JSON.stringify(cleanId)}` },
    },
    select: { id: true },
  })

  if (existing) {
    rememberMessageId(cleanId)
    return true
  }
  return false
}

export async function ingestWhatsAppCandidateLead(
  input: WhatsAppLeadIngestInput
): Promise<WhatsAppLeadIngestResult> {
  const phoneInfo = normalizeWhatsAppPhone(input.senderPhone)
  if (!phoneInfo) {
    throw new Error('Invalid WhatsApp sender phone')
  }

  if (!input.document && isWhatsAppUnsubscribeMessage(input.messageText)) {
    const updated = await prisma.candidate.updateMany({
      where: {
        OR: phoneInfo.lookupVariants.flatMap((p) => [{ phone: p }, { alternatePhone: p }]),
      },
      data: {
        unsubscribed: true,
        unsubscribedAt: new Date(),
      },
    })
    return {
      ok: true,
      action: 'unsubscribed',
      isNewCandidate: updated.count === 0,
    }
  }

  if (await isDuplicateInboundMessage(input.messageId)) {
    return {
      ok: true,
      action: 'duplicate_skipped',
    }
  }

  let savedResumeUrl: string | null = null
  let savedDocumentMeta: { name: string; url: string; size: number; mimeType: string } | null = null
  let extractedResumeText = ''

  if (input.document && input.document.buffer.byteLength > 0) {
    if (input.document.buffer.byteLength <= WHATSAPP_MAX_MEDIA_BYTES) {
      const ext = resolveResumeExtension(input.document.fileName, input.document.mimeType)
      if (ext) {
        try {
          const resumesDir = getResumesPath()
          ensureDirectoryExists(resumesDir)
          const safeDiskName = `wa_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`
          const fullDiskPath = join(resumesDir, safeDiskName)
          await writeFile(fullDiskPath, input.document.buffer)
          savedResumeUrl = filePathToUrl(fullDiskPath)
          savedDocumentMeta = {
            name: (input.document.fileName || safeDiskName)
              .replace(/[^\p{L}\p{N}._-]+/gu, '_')
              .slice(0, 120),
            url: savedResumeUrl,
            size: input.document.buffer.byteLength,
            mimeType: input.document.mimeType || MIME_TO_EXT[ext] || 'application/octet-stream',
          }
        } catch {
          // בסביבה ללא דיסק כתיב עדיין מחלצים ושומרים את הטקסט המלא ב-DB
        }

        try {
          extractedResumeText = await extractResumeTextSafe(input.document.buffer, ext)
        } catch {
          extractedResumeText = ''
        }
      }
    }
  }

  const cleanMessage = sanitizeExtractedText(input.messageText || '').slice(0, 2000)
  const combinedForDiscovery = [extractedResumeText, cleanMessage].filter(Boolean).join('\n')
  const detectedEmail = extractedResumeText ? extractEmailFromText(extractedResumeText) : null
  const detectedCity =
    (extractedResumeText ? extractCandidateCity(extractedResumeText) : null) ||
    (cleanMessage
      ? extractCandidateCity(cleanMessage) || extractExplicitResidenceFromMessage(cleanMessage)
      : null)
  const candidateName = extractCandidateNameFromResumeOrProfile(
    input.profileName,
    extractedResumeText,
    phoneInfo.localPhone
  )

  const matchedTags = combinedForDiscovery ? findMatchingTags(combinedForDiscovery, 8).slice(0, 8) : []
  const tagIds: string[] = []
  for (const tag of matchedTags) {
    try {
      const dbTag = await prisma.tag.upsert({
        where: { name: tag.keyword },
        update: {},
        create: {
          name: tag.keyword,
          color: tag.color,
          category: tag.category,
        },
        select: { id: true },
      })
      tagIds.push(dbTag.id)
    } catch {
      // ממשיכים אם תגית בודדת נכשלה במקביליות
    }
  }

  const adId = input.adReferral?.sourceId?.trim() || null
  const adHeadline = input.adReferral?.headline?.trim().slice(0, 160) || null
  const ctwaClid = input.adReferral?.ctwaClid?.trim().slice(0, 180) || null
  const sourceValue = adId ? `WHATSAPP_CTWA_AD:${adId}` : 'WHATSAPP_BUSINESS_API'

  const bracketCodeMatch = cleanMessage.match(/\[([A-Za-z0-9][A-Za-z0-9_-]{2,47})\]/)
  const rawBracketCode = bracketCodeMatch?.[1]?.trim().toUpperCase() || null
  const detectedCampaignCode =
    rawBracketCode && (rawBracketCode.match(/[A-Z]/g) || []).length >= 2
      ? rawBracketCode
      : adId
        ? `AD-${adId.replace(/[^A-Za-z0-9_-]/g, '')}`
        : null

  const noteParts = [
    `📱 וואטסאפ עסקי (${new Date().toISOString().slice(0, 10)})`,
    adId ? `מודעת Meta #${adId}${adHeadline ? ` (${adHeadline})` : ''}` : null,
    cleanMessage ? `הודעה: ${cleanMessage.slice(0, 300)}` : null,
    extractedResumeText ? `קו"ח חולצו אוטומטית (${extractedResumeText.length} תווים)` : null,
  ].filter(Boolean)
  const attributionNoteLine = noteParts.join(' | ')

  const existing = await prisma.candidate.findFirst({
    where: {
      OR: [
        ...phoneInfo.lookupVariants.flatMap((p) => [{ phone: p }, { alternatePhone: p }]),
        ...(detectedEmail ? [{ email: detectedEmail }] : []),
      ],
    },
    select: {
      id: true,
      name: true,
      email: true,
      city: true,
      notes: true,
      resume: true,
      resumeUrl: true,
      source: true,
      sourceChannel: true,
      sourceCampaignCode: true,
      sourceCampaignName: true,
      firstMessageText: true,
    },
  })

  let candidateId: string
  let isNewCandidate = false
  let finalCity = detectedCity

  if (existing) {
    finalCity = existing.city || detectedCity
    const mergedNotes = existing.notes
      ? `${existing.notes}\n${attributionNoteLine}`.slice(-8000)
      : attributionNoteLine

    const updated = await prisma.candidate.update({
      where: { id: existing.id },
      data: {
        ...(existing.city ? {} : detectedCity ? { city: detectedCity } : {}),
        ...(extractedResumeText ? { resume: extractedResumeText } : {}),
        ...(savedResumeUrl ? { resumeUrl: savedResumeUrl } : {}),
        ...(adId && !existing.source?.startsWith('WHATSAPP_CTWA_AD:') ? { source: sourceValue } : {}),
        ...(!existing.sourceChannel ? { sourceChannel: 'meta_whatsapp' } : {}),
        ...(!existing.sourceCampaignCode && detectedCampaignCode
          ? { sourceCampaignCode: detectedCampaignCode }
          : {}),
        ...(!existing.sourceCampaignName && adHeadline
          ? { sourceCampaignName: adHeadline }
          : {}),
        ...(!existing.firstMessageText && cleanMessage
          ? { firstMessageText: cleanMessage.slice(0, 1000) }
          : {}),
        notes: mergedNotes,
        ...(tagIds.length > 0 ? { tags: { connect: tagIds.map((id) => ({ id })) } } : {}),
      },
      select: { id: true },
    })
    candidateId = updated.id
  } else {
    try {
      const created = await prisma.candidate.create({
        data: {
          name: candidateName,
          phone: phoneInfo.localPhone,
          ...(detectedEmail ? { email: detectedEmail } : {}),
          ...(detectedCity ? { city: detectedCity } : {}),
          ...(extractedResumeText
            ? { resume: extractedResumeText }
            : cleanMessage
              ? { resume: cleanMessage }
              : {}),
          ...(savedResumeUrl ? { resumeUrl: savedResumeUrl } : {}),
          source: sourceValue,
          sourceChannel: 'meta_whatsapp',
          ...(detectedCampaignCode ? { sourceCampaignCode: detectedCampaignCode } : {}),
          ...(adHeadline ? { sourceCampaignName: adHeadline } : {}),
          ...(cleanMessage ? { firstMessageText: cleanMessage.slice(0, 1000) } : {}),
          notes: attributionNoteLine,
          ...(tagIds.length > 0 ? { tags: { connect: tagIds.map((id) => ({ id })) } } : {}),
        },
        select: { id: true },
      })
      candidateId = created.id
      isNewCandidate = true
    } catch (err: unknown) {
      // טיפול ב-P2002 (כפילות מייל/מזהה במקביליות) לפי כללי cv-upload-safety
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002') {
        const fallback = await prisma.candidate.findFirst({
          where: {
            OR: [
              ...phoneInfo.lookupVariants.map((p) => ({ phone: p })),
              ...(detectedEmail ? [{ email: detectedEmail }] : []),
            ],
          },
          select: { id: true, city: true },
        })
        if (!fallback) throw err
        candidateId = fallback.id
        finalCity = fallback.city || detectedCity
      } else {
        throw err
      }
    }
  }

  if (savedDocumentMeta) {
    await prisma.document
      .create({
        data: {
          candidateId,
          name: savedDocumentMeta.name,
          type: 'RESUME',
          url: savedDocumentMeta.url,
          size: savedDocumentMeta.size,
          mimeType: savedDocumentMeta.mimeType,
        },
      })
      .catch(() => {})
  }

  await createCandidateUpdate({
    type: 'CV_UPLOADED',
    source: 'CRM',
    title: extractedResumeText
      ? `קורות חיים חדשים מוואטסאפ: ${candidateName}`
      : `פניית מועמד חדשה מוואטסאפ: ${candidateName}`,
    summary: attributionNoteLine,
    candidateId,
    sourceMessageId: input.messageId || undefined,
  })

  if (input.messageId?.trim()) {
    rememberMessageId(input.messageId.trim())
  }

  await prisma.activityLog
    .create({
      data: {
        type: 'WHATSAPP_LEAD_INGESTED',
        description: adId
          ? `ליד וואטסאפ נקלט אוטומטית ממודעת Meta #${adId}`
          : 'ליד וואטסאפ נקלט אוטומטית למערכת',
        metadata: JSON.stringify({
          channel: input.channel,
          messageId: input.messageId?.trim() || null,
          candidateId,
          isNewCandidate,
          adId,
          campaignId: input.adReferral?.campaignId || null,
          adsetId: input.adReferral?.adsetId || null,
          headline: adHeadline,
          ctwaClid,
          hasResume: Boolean(extractedResumeText),
          extractedChars: extractedResumeText.length,
          city: finalCity || null,
        }),
      },
    })
    .catch(() => {})

  // הבנת סיפור v2 רק כשחולץ טקסט CV אמיתי, לא מהודעת צ'אט בלבד. לא חוסם קליטה.
  if (extractedResumeText) void ensureCandidateStory(candidateId)

  // שידור מיידי של אות Lead מוצפן SHA-256 לפיקסל Meta CAPI
  await sendCrmConversionSignalToMeta({
    stage: 'NEW_LEAD',
    candidateId,
    candidateName,
    phone: phoneInfo.localPhone,
    email: detectedEmail,
    city: finalCity,
  }).catch(() => {})

  return {
    ok: true,
    action: 'ingested',
    candidateId,
    isNewCandidate,
    resumeSaved: Boolean(savedDocumentMeta || extractedResumeText),
    resumeExtractedChars: extractedResumeText.length,
    city: finalCity || null,
    matchedTagsCount: tagIds.length,
    attributedAdId: adId,
  }
}

export const metaCloudWebhookPayloadSchema = z.object({
  object: z.string(),
  entry: z
    .array(
      z.object({
        id: z.string().optional(),
        changes: z
          .array(
            z.object({
              field: z.string().optional(),
              value: z
                .object({
                  contacts: z
                    .array(
                      z.object({
                        wa_id: z.string().optional(),
                        profile: z.object({ name: z.string().optional() }).optional(),
                      })
                    )
                    .optional(),
                  messages: z
                    .array(
                      z.object({
                        id: z.string().optional(),
                        from: z.string(),
                        type: z.string(),
                        text: z.object({ body: z.string().optional() }).optional(),
                        button: z.object({ text: z.string().optional() }).optional(),
                        document: z
                          .object({
                            id: z.string(),
                            filename: z.string().optional(),
                            mime_type: z.string().optional(),
                            caption: z.string().optional(),
                          })
                          .optional(),
                        referral: z
                          .object({
                            source_type: z.string().optional(),
                            source_id: z.string().optional(),
                            source_url: z.string().optional(),
                            headline: z.string().optional(),
                            body: z.string().optional(),
                            ctwa_clid: z.string().optional(),
                          })
                          .optional(),
                      })
                    )
                    .optional(),
                })
                .optional(),
            })
          )
          .optional(),
      })
    )
    .optional(),
})

export async function processMetaCloudWebhookPayload(
  payload: z.infer<typeof metaCloudWebhookPayloadSchema>
): Promise<{ processed: number; ingested: number }> {
  if (payload.object !== 'whatsapp_business_account') {
    return { processed: 0, ingested: 0 }
  }

  let processed = 0
  let ingested = 0

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value
      if (!value?.messages?.length) continue

      const profileByWaId = new Map<string, string>()
      for (const contact of value.contacts ?? []) {
        if (contact.wa_id && contact.profile?.name) {
          profileByWaId.set(contact.wa_id, contact.profile.name)
        }
      }

      for (const msg of value.messages) {
        processed += 1
        let docInput: WhatsAppDocumentInput | null = null
        if (msg.type === 'document' && msg.document?.id) {
          const downloaded = await downloadMetaCloudDocument(msg.document.id).catch(() => null)
          if (downloaded) {
            docInput = {
              fileName: msg.document.filename || 'resume.pdf',
              mimeType: msg.document.mime_type || downloaded.mimeType,
              buffer: downloaded.buffer,
            }
          }
        }

        const textBody =
          msg.text?.body || msg.document?.caption || msg.button?.text || ''

        const res = await ingestWhatsAppCandidateLead({
          channel: 'meta_cloud_webhook',
          messageId: msg.id || null,
          senderPhone: msg.from,
          profileName: profileByWaId.get(msg.from) || null,
          messageText: textBody,
          adReferral: msg.referral
            ? {
                sourceType: msg.referral.source_type,
                sourceId: msg.referral.source_id,
                sourceUrl: msg.referral.source_url,
                headline: msg.referral.headline,
                body: msg.referral.body,
                ctwaClid: msg.referral.ctwa_clid,
              }
            : null,
          document: docInput,
        })

        if (res.action === 'ingested') {
          ingested += 1
        }
      }
    }
  }

  return { processed, ingested }
}

export interface WhatsAppAttributionSummary {
  cloudWebhookPath: '/api/whatsapp-cloud/webhook'
  twilioWebhookPath: '/api/whatsapp-webhook'
  cloudWebhookReady: boolean
  twilioWebhookReady: boolean
  whatsappWebWorkerConnected: boolean
  daysBack: number
  totals: {
    leads: number
    withResume: number
    fromPaidAds: number
    inProcess: number
    interviews: number
    hired: number
  }
  byAd: Array<{
    adId: string
    headline: string | null
    leadsCount: number
    resumesCount: number
    inProcessCount: number
    interviewsCount: number
    hiredCount: number
    lastLeadAt: string
  }>
}

export async function getWhatsAppCampaignAttributionSummary(options: {
  daysBack: number
  knownEmployerNames: readonly string[]
}): Promise<WhatsAppAttributionSummary> {
  const sinceDate = new Date(Date.now() - options.daysBack * 24 * 60 * 60 * 1000)

  const [logs, waWebRow] = await Promise.all([
    Promise.resolve()
      .then(() =>
        prisma.activityLog?.findMany({
          where: {
            type: 'WHATSAPP_LEAD_INGESTED',
            createdAt: { gte: sinceDate },
          },
          orderBy: { createdAt: 'desc' },
          take: 1_000,
          select: {
            createdAt: true,
            metadata: true,
          },
        })
      )
      .then((r) => r ?? [])
      .catch(() => []),
    Promise.resolve()
      .then(() =>
        prisma.whatsAppWebAuthState?.findUnique({
          where: { key: 'whatsapp_web_runtime_status' },
          select: { value: true },
        })
      )
      .then((r) => r ?? null)
      .catch(() => null),
  ])

  let whatsappWebWorkerConnected = false
  if (waWebRow?.value) {
    try {
      const parsed = JSON.parse(waWebRow.value) as { status?: string }
      whatsappWebWorkerConnected = parsed.status === 'connected'
    } catch {
      whatsappWebWorkerConnected = false
    }
  }

  type ParsedLeadLog = {
    candidateId: string | null
    adId: string | null
    headline: string | null
    hasResume: boolean
    createdAtIso: string
  }

  const parsedLogs: ParsedLeadLog[] = []
  const candidateIds = new Set<string>()

  for (const row of logs) {
    if (!row.metadata) continue
    try {
      const meta = JSON.parse(row.metadata) as Record<string, unknown>
      const candidateId = typeof meta.candidateId === 'string' ? meta.candidateId : null
      if (candidateId) candidateIds.add(candidateId)
      parsedLogs.push({
        candidateId,
        adId: typeof meta.adId === 'string' && meta.adId.trim() ? meta.adId.trim() : null,
        headline:
          typeof meta.headline === 'string' && meta.headline.trim()
            ? sanitizeEmployerNamesFromText(meta.headline.trim(), options.knownEmployerNames)
            : null,
        hasResume: Boolean(meta.hasResume),
        createdAtIso: row.createdAt.toISOString(),
      })
    } catch {
      // מתעלמים משורה לא תקנית
    }
  }

  const candidates =
    candidateIds.size > 0
      ? await prisma.candidate
          .findMany({
            where: { id: { in: Array.from(candidateIds) } },
            select: {
              id: true,
              hiredAt: true,
              employmentStatus: true,
              inProcessPositionId: true,
              inProcessAt: true,
              interviewDate: true,
              _count: { select: { interviews: true } },
            },
          })
          .catch(() => [])
      : []

  const statusByCandidateId = new Map<
    string,
    { isHired: boolean; isInProcess: boolean; hasInterview: boolean }
  >()
  for (const c of candidates) {
    const isHired = Boolean(c.hiredAt || c.employmentStatus === 'EMPLOYED')
    const hasInterview = Boolean(c.interviewDate || (c._count?.interviews ?? 0) > 0)
    const isInProcess = Boolean(
      isHired || hasInterview || c.inProcessPositionId || c.inProcessAt || c.employmentStatus === 'IN_PROCESS'
    )
    statusByCandidateId.set(c.id, { isHired, isInProcess, hasInterview })
  }

  const adMap = new Map<
    string,
    {
      adId: string
      headline: string | null
      candidateIds: Set<string>
      leadsCount: number
      resumesCount: number
      lastLeadAt: string
    }
  >()

  let withResumeTotal = 0
  let fromPaidAdsTotal = 0
  const allUniqueCandidates = new Set<string>()

  for (const item of parsedLogs) {
    if (item.hasResume) withResumeTotal += 1
    if (item.candidateId) allUniqueCandidates.add(item.candidateId)
    if (item.adId) {
      fromPaidAdsTotal += 1
      let bucket = adMap.get(item.adId)
      if (!bucket) {
        bucket = {
          adId: item.adId,
          headline: item.headline,
          candidateIds: new Set<string>(),
          leadsCount: 0,
          resumesCount: 0,
          lastLeadAt: item.createdAtIso,
        }
        adMap.set(item.adId, bucket)
      }
      bucket.leadsCount += 1
      if (item.hasResume) bucket.resumesCount += 1
      if (!bucket.headline && item.headline) bucket.headline = item.headline
      if (item.candidateId) bucket.candidateIds.add(item.candidateId)
      if (item.createdAtIso > bucket.lastLeadAt) bucket.lastLeadAt = item.createdAtIso
    }
  }

  let totalInProcess = 0
  let totalInterviews = 0
  let totalHired = 0
  for (const cid of allUniqueCandidates) {
    const st = statusByCandidateId.get(cid)
    if (!st) continue
    if (st.isInProcess) totalInProcess += 1
    if (st.hasInterview) totalInterviews += 1
    if (st.isHired) totalHired += 1
  }

  const byAd = Array.from(adMap.values())
    .map((bucket) => {
      let inProcessCount = 0
      let interviewsCount = 0
      let hiredCount = 0
      for (const cid of bucket.candidateIds) {
        const st = statusByCandidateId.get(cid)
        if (!st) continue
        if (st.isInProcess) inProcessCount += 1
        if (st.hasInterview) interviewsCount += 1
        if (st.isHired) hiredCount += 1
      }
      return {
        adId: bucket.adId,
        headline: bucket.headline,
        leadsCount: bucket.leadsCount,
        resumesCount: bucket.resumesCount,
        inProcessCount,
        interviewsCount,
        hiredCount,
        lastLeadAt: bucket.lastLeadAt,
      }
    })
    .sort((a, b) => b.hiredCount - a.hiredCount || b.leadsCount - a.leadsCount)
    .slice(0, 50)

  const cloudWebhookReady = Boolean(
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() &&
      (process.env.WHATSAPP_APP_SECRET?.trim() || process.env.META_APP_SECRET?.trim())
  )
  const twilioWebhookReady = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() && process.env.TWILIO_AUTH_TOKEN?.trim()
  )

  return {
    cloudWebhookPath: '/api/whatsapp-cloud/webhook',
    twilioWebhookPath: '/api/whatsapp-webhook',
    cloudWebhookReady,
    twilioWebhookReady,
    whatsappWebWorkerConnected,
    daysBack: options.daysBack,
    totals: {
      leads: parsedLogs.length,
      withResume: withResumeTotal,
      fromPaidAds: fromPaidAdsTotal,
      inProcess: totalInProcess,
      interviews: totalInterviews,
      hired: totalHired,
    },
    byAd,
  }
}
