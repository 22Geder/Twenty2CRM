// יצירת מועמד עבור Muse בלבד (bridge מאומת, אבירן או עובדים):
// approved=true חובה, כפילות לפי טלפון/מייל, יומן ביקורת עם מי העלה, בלי מחיקה.
// קובץ CV נשמר בדיסק אם אפשר והטקסט תמיד ב-DB; story נבנה אוטומטית; מוחזרות התאמות בלי שם מעסיק.
import crypto from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { prisma } from './prisma'
import { ensureCandidateStory, parseStoredStory } from './candidate-story'
import { extractTextFromJobFile, fileExtension, sanitizeExtractedText } from './document-text-extraction'
import { getCandidateMatchScan, type CandidateMatchScan } from './matching-api'
import { sanitizeEmployerNamesFromText } from './crm-campaign-intelligence'
import { ensureDirectoryExists, filePathToUrl, getResumesPath } from './storage-config'

export const CANDIDATE_CV_MAX_BYTES = 10 * 1024 * 1024
const SUPPORTED_CV_EXTS = new Set(['pdf', 'docx', 'doc', 'txt'])

export const createCandidateSchema = z.object({
  action: z.literal('create_candidate'),
  approved: z.literal(true),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(9).max(32).optional(),
  email: z.string().trim().email().max(200).optional(),
  city: z.string().trim().min(2).max(120).optional(),
  source: z.string().trim().min(2).max(200).optional(),
  sourceChannel: z.string().trim().min(2).max(80).optional(),
  currentTitle: z.string().trim().max(200).optional(),
  skills: z.string().trim().max(5000).optional(),
  notes: z.string().trim().max(5000).optional(),
  resumeText: z.string().trim().min(30).max(100_000).optional(),
  resumeFile: z.object({
    fileName: z.string().trim().min(1).max(140),
    mimeType: z.string().trim().max(120).optional(),
    contentBase64: z.string().trim().min(4).max(14_000_000),
  }).optional(),
  updateExisting: z.boolean().optional().default(false),
  isTest: z.boolean().optional().default(false),
}).superRefine((val, ctx) => {
  if (!val.phone && !val.email) {
    ctx.addIssue({ code: 'custom', path: ['phone'], message: 'phone or email is required for dedupe' })
  }
  if (!val.resumeText && !val.resumeFile) {
    ctx.addIssue({ code: 'custom', path: ['resumeText'], message: 'resumeText or resumeFile is required' })
  }
})

export type CreateCandidateRequest = z.infer<typeof createCandidateSchema>

export function normalizeCandidatePhone(raw: string | null | undefined):
  { localPhone: string; lookupVariants: string[] } | null {
  if (!raw) return null
  const digits = raw.replace(/^whatsapp:/i, '').replace(/\D+/g, '')
  if (digits.length < 9 || digits.length > 15) return null
  let localPhone = digits
  let intlDigits = digits
  if (digits.startsWith('972') && digits.length >= 11 && digits.length <= 12) {
    localPhone = `0${digits.slice(3)}`
    intlDigits = digits
  } else if (digits.startsWith('0') && digits.length === 10) {
    intlDigits = `972${digits.slice(1)}`
  } else if (digits.length === 9 && digits.startsWith('5')) {
    localPhone = `0${digits}`
    intlDigits = `972${digits}`
  }
  const dashed = localPhone.length === 10 ? `${localPhone.slice(0, 3)}-${localPhone.slice(3)}` : localPhone
  return {
    localPhone,
    lookupVariants: Array.from(new Set([localPhone, dashed, intlDigits, `+${intlDigits}`])),
  }
}

const CANDIDATE_SELECT = {
  id: true, name: true, phone: true, email: true, city: true, source: true,
  sourceChannel: true, currentTitle: true, resumeUrl: true, aiProfile: true,
  employmentStatus: true, inProcessPositionId: true, hiredAt: true, unsubscribed: true,
  createdAt: true, updatedAt: true,
} as const

type CandidateRow = {
  id: string; name: string; phone: string | null; email: string | null; city: string | null
  source: string | null; sourceChannel: string | null; currentTitle: string | null
  resumeUrl: string | null; aiProfile: string | null; employmentStatus: string | null
  inProcessPositionId: string | null; hiredAt: Date | null; unsubscribed: boolean
  createdAt: Date; updatedAt: Date
}

function candidateView(row: CandidateRow) {
  const { aiProfile, ...rest } = row
  return {
    ...rest,
    candidateId: row.id,
    story: parseStoredStory(aiProfile),
    createdAt: row.createdAt?.toISOString?.() ?? row.createdAt,
    updatedAt: row.updatedAt?.toISOString?.() ?? row.updatedAt,
    hiredAt: row.hiredAt?.toISOString?.() ?? row.hiredAt ?? null,
  }
}

const fail = (httpStatus: number, code: string) =>
  ({ ok: false as const, httpStatus, action: 'create_candidate' as const, code })

async function audit(
  tx: { activityLog: { create: (args: unknown) => Promise<unknown> } },
  actor: string, candidateId: string, created: boolean, updated: boolean,
  extra: Record<string, unknown>,
) {
  await tx.activityLog.create({
    data: {
      type: 'MUSE_CREATE_CANDIDATE',
      description: `Muse bridge create_candidate by ${actor}: candidate ${candidateId} (approved by Aviran)`,
      // בלי טקסט CV ובלי פרטי קשר ביומן — רק מטא־דאטה
      metadata: JSON.stringify({ action: 'create_candidate', actor, approved: true, candidateId, created, updated, ...extra }),
    },
  })
}

async function topMatches(candidateId: string) {
  try {
    const scan = await getCandidateMatchScan(candidateId)
    if (!scan) return []
    const pool = scan.suggested.length > 0 ? scan.suggested : scan.scored.filter((i: CandidateMatchScan['scored'][number]) => i.match.score > 0)
    return pool.slice(0, 5).map(({ position, match, isBlocked, hasApplied }: CandidateMatchScan['scored'][number]) => ({
      positionId: position.id,
      title: sanitizeEmployerNamesFromText(position.title, position.employer?.name ? [position.employer.name] : []),
      location: position.location,
      salaryRange: position.salaryRange,
      score: match.score,
      matchStatus: match.status,
      strengths: match.strengths.slice(0, 3),
      weaknesses: match.weaknesses.slice(0, 2),
      isBlocked,
      hasApplied,
    }))
  } catch {
    return []
  }
}

export async function createCandidate(input: CreateCandidateRequest, actor: string = 'aviran') {
  const phoneInfo = input.phone ? normalizeCandidatePhone(input.phone) : null
  if (input.phone && !phoneInfo) return fail(400, 'INVALID_PHONE')
  const email = input.email?.toLowerCase() ?? null

  // קובץ CV: בדיקת סוג/גודל, חילוץ טקסט, שמירה בדיסק אם אפשר
  let resumeText = input.resumeText ? sanitizeExtractedText(input.resumeText) : ''
  let savedUrl: string | null = null
  let documentMeta: { name: string; url: string; size: number; mimeType: string } | null = null
  if (input.resumeFile) {
    const ext = fileExtension(input.resumeFile.fileName)
    if (!SUPPORTED_CV_EXTS.has(ext)) return fail(400, 'UNSUPPORTED_CV_FILE_TYPE')
    const buffer = Buffer.from(input.resumeFile.contentBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
    if (buffer.byteLength === 0 || buffer.byteLength > CANDIDATE_CV_MAX_BYTES) {
      return fail(400, 'INVALID_CV_FILE_SIZE')
    }
    if (!resumeText) {
      try {
        resumeText = sanitizeExtractedText(await extractTextFromJobFile(buffer, input.resumeFile.fileName))
      } catch {
        resumeText = ''
      }
    }
    try {
      const resumesDir = getResumesPath()
      ensureDirectoryExists(resumesDir)
      const safeDiskName = `muse_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`
      const fullDiskPath = join(resumesDir, safeDiskName)
      await writeFile(fullDiskPath, buffer)
      savedUrl = filePathToUrl(fullDiskPath)
      documentMeta = {
        name: input.resumeFile.fileName.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 120),
        url: savedUrl,
        size: buffer.byteLength,
        mimeType: input.resumeFile.mimeType || 'application/octet-stream',
      }
    } catch {
      // בלי דיסק כתיב עדיין שומרים טקסט מלא ב-DB
    }
  }
  if (resumeText.length < 30) return fail(400, 'CV_TEXT_UNREADABLE')

  const existing = await prisma.candidate.findFirst({
    where: {
      OR: [
        ...(phoneInfo ? phoneInfo.lookupVariants.flatMap((p) => [{ phone: p }, { alternatePhone: p }]) : []),
        ...(email ? [{ email: { equals: email, mode: 'insensitive' as const } }] : []),
      ],
    },
    select: CANDIDATE_SELECT,
  }) as CandidateRow | null

  const source = input.source ?? (input.isTest ? 'muse_test' : `muse_${actor}`)
  const sourceChannel = input.sourceChannel ?? 'muse_chat'
  const noteLine = [
    `הועלה דרך Muse (${actor === 'team' ? 'עובדים' : 'אבירן'}) ${new Date().toISOString().slice(0, 10)}`,
    input.isTest ? 'מועמד בדיקה (test)' : null,
    input.notes ?? null,
  ].filter(Boolean).join(' | ')
  const auditExtra = {
    source, sourceChannel, isTest: input.isTest,
    resumeChars: resumeText.length, hasResumeFile: Boolean(documentMeta),
  }

  let row: CandidateRow
  let created = false
  let updated = false

  if (existing && !input.updateExisting) {
    row = existing
    await prisma.activityLog.create({
      data: {
        type: 'MUSE_CREATE_CANDIDATE',
        description: `Muse bridge create_candidate by ${actor}: duplicate of candidate ${existing.id}, not created`,
        metadata: JSON.stringify({ action: 'create_candidate', actor, approved: true, candidateId: existing.id, created: false, deduped: true, ...auditExtra }),
      },
    }).catch(() => {})
  } else if (existing) {
    row = await prisma.$transaction(async (tx: typeof prisma) => {
      const upd = await tx.candidate.update({
        where: { id: existing.id },
        data: {
          name: input.name,
          ...(phoneInfo ? { phone: phoneInfo.localPhone } : {}),
          ...(email ? { email } : {}),
          ...(input.city ? { city: input.city } : {}),
          ...(input.currentTitle ? { currentTitle: input.currentTitle } : {}),
          ...(input.skills ? { skills: input.skills } : {}),
          resume: resumeText,
          ...(savedUrl ? { resumeUrl: savedUrl } : {}),
        },
        select: CANDIDATE_SELECT,
      }) as CandidateRow
      if (documentMeta) {
        await tx.document.create({ data: { candidateId: upd.id, type: 'RESUME', ...documentMeta } })
      }
      await audit(tx, actor, upd.id, false, true, auditExtra)
      return upd
    })
    updated = true
  } else {
    try {
      row = await prisma.$transaction(async (tx: typeof prisma) => {
        const createdRow = await tx.candidate.create({
          data: {
            name: input.name,
            phone: phoneInfo?.localPhone ?? null,
            email,
            city: input.city ?? null,
            currentTitle: input.currentTitle ?? null,
            skills: input.skills ?? null,
            resume: resumeText,
            resumeUrl: savedUrl,
            source,
            sourceChannel,
            notes: noteLine,
          },
          select: CANDIDATE_SELECT,
        }) as CandidateRow
        if (documentMeta) {
          await tx.document.create({ data: { candidateId: createdRow.id, type: 'RESUME', ...documentMeta } })
        }
        await audit(tx, actor, createdRow.id, true, false, auditExtra)
        return createdRow
      })
      created = true
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002') {
        const fallback = await prisma.candidate.findFirst({
          where: { OR: [...(email ? [{ email }] : []), ...(phoneInfo ? [{ phone: phoneInfo.localPhone }] : [])] },
          select: CANDIDATE_SELECT,
        }) as CandidateRow | null
        if (!fallback) throw err
        row = fallback
      } else {
        throw err
      }
    }
  }

  // story אוטומטית: לא חוסם קליטה, כשל מכסה מחזיר story=null וסטטוס כן
  const story = await ensureCandidateStory(row.id).catch(() => null)
  const fresh = await prisma.candidate.findUnique({ where: { id: row.id }, select: CANDIDATE_SELECT }) as CandidateRow | null
  const view = candidateView(fresh ?? row)
  const matches = await topMatches(row.id)

  return {
    ok: true as const,
    httpStatus: created ? 201 : 200,
    action: 'create_candidate' as const,
    created,
    updated,
    deduped: !created && !updated,
    candidateId: row.id,
    candidate: view,
    story: story ?? view.story ?? null,
    storyStatus: (story ?? view.story) ? 'ready' as const : 'pending_or_unavailable' as const,
    matches,
  }
}
