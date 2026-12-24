// כתיבת משרות עבור Muse בלבד (bridge מאומת): יצירה/עדכון/סגירה עם approved=true,
// יומן ביקורת before/after ב-ActivityLog, מניעת כפילות מעסיק+כותרת+עיר, ולעולם לא מחיקה.
// שם/מזהה מעסיק הם פנימיים ל-Muse בלבד ואסור לפרסם אותם החוצה.
import { z } from 'zod'
import { prisma } from './prisma'
import { ensureTagId } from './job-position-save'
import { buildPositionKeywords, cleanTagName, mergeAutoTags } from './job-text-extractors'

const text = (max: number) => z.string().trim().max(max).nullable().optional()
const requiredText = (max: number) => z.string().trim().min(2).max(max)

const jobFieldsShape = {
  description: text(20000),
  requirements: text(20000),
  salaryRange: text(200),
  salary: text(200), // כינוי ל-salaryRange
  openings: z.number().int().min(1).max(1000).optional(),
  priority: z.number().int().min(0).max(100).optional(),
  workHours: text(300),
  benefits: text(5000),
  transportation: text(1000),
  employmentType: text(100),
  contactName: text(150),
  contactEmail: z.string().trim().email().max(200).nullable().optional(),
  // תגיות מתמזגות לקיימות דרך mergeAutoTags/ensureTagId: בלי כפילות ובלי הסרה.
  tags: z.array(z.string().trim().min(2).max(50)).max(30).optional(),
}

export const createJobSchema = z.object({
  action: z.literal('create_job'),
  approved: z.literal(true),
  employerId: z.string().trim().min(1).max(128).optional(),
  employerName: requiredText(200).optional(),
  employerEmail: z.string().trim().email().max(200).optional(),
  title: requiredText(300),
  city: requiredText(120).optional(),
  location: requiredText(300).optional(),
  active: z.boolean().optional().default(true),
  ...jobFieldsShape,
})

export const updateJobSchema = z.object({
  action: z.literal('update_job'),
  approved: z.literal(true),
  jobId: z.string().trim().min(1).max(128),
  title: requiredText(300).optional(),
  city: requiredText(120).optional(),
  location: requiredText(300).optional(),
  ...jobFieldsShape,
})

export const closeJobSchema = z.object({
  action: z.literal('close_job'),
  approved: z.literal(true),
  jobId: z.string().trim().min(1).max(128),
  reason: z.string().trim().max(500).optional(),
})

export type CreateJobRequest = z.infer<typeof createJobSchema>
export type UpdateJobRequest = z.infer<typeof updateJobSchema>
export type CloseJobRequest = z.infer<typeof closeJobSchema>

const JOB_SELECT = {
  id: true, title: true, description: true, requirements: true, location: true,
  salaryRange: true, employmentType: true, employerId: true, active: true,
  openings: true, priority: true, contactEmail: true, contactName: true,
  workHours: true, benefits: true, transportation: true,
  createdAt: true, updatedAt: true, closedAt: true,
  employer: { select: { id: true, name: true } },
  tags: { select: { name: true } },
} as const

type JobRow = {
  id: string; title: string; description: string | null; requirements: string | null
  location: string | null; salaryRange: string | null; employmentType: string | null
  employerId: string; active: boolean; openings: number; priority: number
  contactEmail: string | null; contactName: string | null; workHours: string | null
  benefits: string | null; transportation: string | null
  createdAt: Date; updatedAt: Date; closedAt: Date | null
  employer?: { id: string; name: string } | null
  tags?: Array<{ name: string }>
}

export function normalizeJobKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/["'׳״`.,;:!?()[\]{}|/\\_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isSameJob(
  a: { title: string; location?: string | null },
  b: { title: string; location?: string | null }
): boolean {
  return normalizeJobKey(a.title) === normalizeJobKey(b.title)
    && normalizeJobKey(a.location) === normalizeJobKey(b.location)
}

function jobView(job: JobRow) {
  const { employer, tags, ...rest } = job
  return {
    ...rest,
    tags: (tags ?? []).map((tag) => tag.name).sort((a, b) => a.localeCompare(b, 'he')),
    jobId: job.id,
    city: job.location,
    employerId: job.employerId,
    employerName: employer?.name ?? null, // פנימי ל-Muse בלבד, לא לפרסום
    createdAt: job.createdAt?.toISOString?.() ?? job.createdAt,
    updatedAt: job.updatedAt?.toISOString?.() ?? job.updatedAt,
    closedAt: job.closedAt?.toISOString?.() ?? job.closedAt ?? null,
  }
}

const fail = (action: string, httpStatus: number, code: string) =>
  ({ ok: false as const, httpStatus, action, code })

async function audit(
  tx: { activityLog: { create: (args: unknown) => Promise<unknown> } },
  action: string,
  actor: string = 'aviran',
  jobId: string,
  employerId: string,
  before: unknown,
  after: unknown,
  extra: Record<string, unknown> = {}
) {
  await tx.activityLog.create({
    data: {
      type: `MUSE_${action.toUpperCase()}`,
      description: `Muse bridge ${action} by ${actor}: job ${jobId} (approved by Aviran)`,
      metadata: JSON.stringify({ action, actor, approved: true, jobId, employerId, before, after, ...extra }),
    },
  })
}

type JobWriteData = {
  title?: string; location?: string | null; description?: string | null
  requirements?: string | null; salaryRange?: string | null; openings?: number
  priority?: number; workHours?: string | null; benefits?: string | null
  transportation?: string | null; employmentType?: string | null
  contactName?: string | null; contactEmail?: string | null
  keywords?: string
  tags?: { connect: Array<{ id: string }> }
}

// שימוש חוזר במנגנון התגיות הקיים: mergeAutoTags מנקה/ממזג כפילויות ומוסיף
// מעסיק/עיר/סוג העסקה, ensureTagId ממחזר תגית קיימת או יוצר חדשה (POSITION).
// מחזיר null אם תגית שנדרשה במפורש לא נשמרה, כדי לא לדווח הצלחה חלקית.
async function resolveTagConnect(
  requestedTags: string[],
  tagNames: string[],
  existingTagNames: string[] = []
): Promise<{ connect: Array<{ id: string }> } | null> {
  const existingKeys = new Set(existingTagNames.map((name) => cleanTagName(name).toLowerCase()))
  const ids = new Set<string>()
  const resolvedKeys = new Set(existingKeys)
  for (const name of tagNames) {
    const key = cleanTagName(name).toLowerCase()
    if (!key || existingKeys.has(key)) continue
    const id = await ensureTagId(name)
    if (id) {
      ids.add(id)
      resolvedKeys.add(key)
    }
  }
  const requestedKeys = [...new Set(requestedTags.map((name) => cleanTagName(name).toLowerCase()).filter(Boolean))]
  if (requestedKeys.some((key) => !resolvedKeys.has(key))) return null
  return ids.size > 0 ? { connect: [...ids].map((id) => ({ id })) } : { connect: [] }
}

function fieldsToData(input: CreateJobRequest | UpdateJobRequest): JobWriteData {
  const data: JobWriteData = {}
  const put = <K extends keyof JobWriteData>(key: K, value: JobWriteData[K] | undefined) => {
    if (value !== undefined) data[key] = value
  }
  put('title', 'title' in input ? input.title : undefined)
  put('location', input.location ?? input.city)
  put('description', input.description)
  put('requirements', input.requirements)
  put('salaryRange', input.salaryRange ?? input.salary)
  put('openings', input.openings)
  put('priority', input.priority)
  put('workHours', input.workHours)
  put('benefits', input.benefits)
  put('transportation', input.transportation)
  put('employmentType', input.employmentType)
  put('contactName', input.contactName)
  put('contactEmail', input.contactEmail)
  return data
}

async function resolveEmployer(input: CreateJobRequest) {
  if (input.employerId) {
    const employer = await prisma.employer.findUnique({
      where: { id: input.employerId }, select: { id: true, name: true, email: true },
    })
    return employer ? { employer, created: false } : { error: fail(input.action, 404, 'EMPLOYER_NOT_FOUND') }
  }
  if (!input.employerName) return { error: fail(input.action, 400, 'EMPLOYER_REQUIRED') }

  if (input.employerEmail) {
    const byEmail = await prisma.employer.findUnique({
      where: { email: input.employerEmail }, select: { id: true, name: true, email: true },
    })
    if (byEmail) return { employer: byEmail, created: false }
  }
  const byName = await prisma.employer.findMany({
    where: { name: { equals: input.employerName, mode: 'insensitive' } },
    select: { id: true, name: true, email: true },
    take: 2,
  })
  if (byName.length > 1) return { error: fail(input.action, 409, 'EMPLOYER_AMBIGUOUS') }
  if (byName.length === 1) return { employer: byName[0], created: false }
  if (!input.employerEmail) return { error: fail(input.action, 400, 'EMPLOYER_EMAIL_REQUIRED_FOR_NEW_EMPLOYER') }

  const employer = await prisma.employer.create({
    data: { name: input.employerName, email: input.employerEmail },
    select: { id: true, name: true, email: true },
  })
  return { employer, created: true }
}

export async function createJob(input: CreateJobRequest, actor: string = 'aviran') {
  const location = input.location ?? input.city
  if (!location) return fail(input.action, 400, 'CITY_REQUIRED')

  const resolved = await resolveEmployer(input)
  if ('error' in resolved) return resolved.error
  const { employer } = resolved

  const siblings = await prisma.position.findMany({
    where: { employerId: employer.id, active: true, closedAt: null },
    select: JOB_SELECT,
  }) as JobRow[]
  const duplicate = siblings.find((job) => isSameJob(job, { title: input.title, location }))
  if (duplicate) {
    return {
      ok: true as const, httpStatus: 200, action: input.action,
      created: false, deduped: true, employerCreated: resolved.created,
      job: jobView(duplicate),
    }
  }

  const tagNames = mergeAutoTags({
    tags: input.tags ?? [],
    employerName: employer.name,
    location,
    employmentType: input.employmentType,
    max: Math.max(15, (input.tags?.length ?? 0) + 3),
  })
  const tagConnect = await resolveTagConnect(input.tags ?? [], tagNames)
  if (!tagConnect) return fail(input.action, 500, 'TAG_SAVE_FAILED')
  const keywords = buildPositionKeywords({ title: input.title, tags: tagNames, location })

  const data = {
    ...fieldsToData(input),
    title: input.title,
    location,
    employerId: employer.id,
    active: input.active,
    closedAt: input.active ? null : new Date(),
    ...(keywords.length > 0 ? { keywords: JSON.stringify(keywords) } : {}),
    ...(tagConnect.connect.length > 0 ? { tags: tagConnect } : {}),
  }
  const job = await prisma.$transaction(async (tx) => {
    const created = await tx.position.create({ data, select: JOB_SELECT }) as JobRow
    await audit(tx, input.action, actor, created.id, employer.id, null, jobView(created),
      { employerCreated: resolved.created, tags: tagNames })
    return created
  })
  return {
    ok: true as const, httpStatus: 201, action: input.action,
    created: true, deduped: false, employerCreated: resolved.created,
    job: jobView(job),
  }
}

export async function updateJob(input: UpdateJobRequest, actor: string = 'aviran') {
  const data = fieldsToData(input)
  const hasTags = (input.tags?.length ?? 0) > 0
  if (Object.keys(data).length === 0 && !hasTags) return fail(input.action, 400, 'NO_FIELDS_TO_UPDATE')
  const before = await prisma.position.findUnique({ where: { id: input.jobId }, select: JOB_SELECT }) as JobRow | null
  if (!before) return fail(input.action, 404, 'JOB_NOT_FOUND')

  // מניעת יצירת כפילות בעדכון כותרת/עיר מול משרה פעילה אחרת של אותו מעסיק
  const nextTitle = (data.title as string | undefined) ?? before.title
  const nextLocation = (data.location as string | undefined) ?? before.location
  if (before.active && !before.closedAt) {
    const siblings = await prisma.position.findMany({
      where: { employerId: before.employerId, active: true, closedAt: null, id: { not: before.id } },
      select: JOB_SELECT,
    }) as JobRow[]
    const duplicate = siblings.find((job) => isSameJob(job, { title: nextTitle, location: nextLocation }))
    if (duplicate) return { ...fail(input.action, 409, 'DUPLICATE_JOB'), duplicateJobId: duplicate.id }
  }

  let tagNames: string[] = []
  if (hasTags) {
    tagNames = mergeAutoTags({
      tags: input.tags ?? [],
      employerName: before.employer?.name,
      location: nextLocation,
      employmentType: data.employmentType ?? before.employmentType,
      max: Math.max(15, (input.tags?.length ?? 0) + 3),
    })
    const existingTagNames = (before.tags ?? []).map((tag) => tag.name)
    const tagConnect = await resolveTagConnect(input.tags ?? [], tagNames, existingTagNames)
    if (!tagConnect) return fail(input.action, 500, 'TAG_SAVE_FAILED')
    if (tagConnect.connect.length > 0) data.tags = tagConnect
    const allTagNames = [...new Set([...tagNames, ...existingTagNames])]
    const keywords = buildPositionKeywords({ title: nextTitle, tags: allTagNames, location: nextLocation })
    if (keywords.length > 0) data.keywords = JSON.stringify(keywords)
  }

  const job = await prisma.$transaction(async (tx) => {
    const updated = await tx.position.update({ where: { id: input.jobId }, data, select: JOB_SELECT }) as JobRow
    await audit(tx, input.action, actor, updated.id, updated.employerId, jobView(before), jobView(updated),
      hasTags ? { tags: tagNames } : {})
    return updated
  })
  return { ok: true as const, httpStatus: 200, action: input.action, updated: true, job: jobView(job), before: jobView(before) }
}

export async function closeJob(input: CloseJobRequest, actor: string = 'aviran') {
  const before = await prisma.position.findUnique({ where: { id: input.jobId }, select: JOB_SELECT }) as JobRow | null
  if (!before) return fail(input.action, 404, 'JOB_NOT_FOUND')
  if (!before.active && before.closedAt) {
    return {
      ok: true as const, httpStatus: 200, action: input.action,
      closed: true, alreadyClosed: true, job: jobView(before),
    }
  }
  const job = await prisma.$transaction(async (tx) => {
    const updated = await tx.position.update({
      where: { id: input.jobId },
      data: { active: false, closedAt: before.closedAt ?? new Date() },
      select: JOB_SELECT,
    }) as JobRow
    await audit(tx, input.action, actor, updated.id, updated.employerId,
      jobView(before), jobView(updated), { reason: input.reason ?? null })
    return updated
  })
  return {
    ok: true as const, httpStatus: 200, action: input.action,
    closed: true, alreadyClosed: false, job: jobView(job), before: jobView(before),
  }
}
