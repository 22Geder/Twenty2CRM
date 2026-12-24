import { prisma } from "@/lib/prisma"
import type { ParsedJob } from "@/lib/job-import-parser"
import { buildPositionKeywords, cleanTagName, mergeAutoTags } from "@/lib/job-text-extractors"

const DEFAULT_TAG_COLOR = "#1d4ed8"
const EMAIL_RE = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/

export type DuplicateHandlingMode = "skip" | "update" | "create"

export interface SaveParsedJobOptions {
  employerId: string
  recruiterId?: string | null
  active?: boolean
  allowDuplicate?: boolean
  onDuplicate?: DuplicateHandlingMode
}

export type SaveParsedJobResult =
  | { status: "saved"; id: string; title: string }
  | { status: "updated"; id: string; title: string }
  | { status: "duplicate"; id: string; title: string }
  | { status: "error"; error: string }

export async function findDuplicatePosition(employerId: string, title: string, location?: string | null) {
  return prisma.position.findFirst({
    where: {
      employerId,
      title: { equals: title.trim(), mode: "insensitive" },
      ...(location?.trim()
        ? { location: { equals: location.trim(), mode: "insensitive" } }
        : { OR: [{ location: null }, { location: "" }] }),
    },
    orderBy: [{ active: "desc" }, { updatedAt: "desc" }],
    select: { id: true, title: true, active: true },
  })
}

// שימוש חוזר בתגית קיימת (ללא רגישות לאותיות), אחרת יצירה כמו בסקריפטי add-*.js
export async function ensureTagId(name: string): Promise<string | null> {
  const clean = cleanTagName(name)
  if (!clean) return null
  const find = () => prisma.tag.findFirst({
    where: { name: { equals: clean, mode: "insensitive" } },
    select: { id: true },
  })
  try {
    const existing = await find()
    if (existing) return existing.id
    const created = await prisma.tag.create({
      data: { name: clean, type: "POSITION", color: DEFAULT_TAG_COLOR },
      select: { id: true },
    })
    return created.id
  } catch {
    // מרוץ יצירה (שם ייחודי) - ננסה לקרוא שוב
    try {
      return (await find())?.id ?? null
    } catch {
      return null
    }
  }
}

const orNull = (value?: string | null) => value?.trim() || null

export async function saveParsedJob(job: ParsedJob, options: SaveParsedJobOptions): Promise<SaveParsedJobResult> {
  if (!job.title?.trim()) {
    return { status: "error" as const, error: "חסר שם משרה" }
  }

  try {
    const duplicateMode: DuplicateHandlingMode =
      options.onDuplicate ?? (options.allowDuplicate ? "create" : "skip")

    const duplicate = duplicateMode !== "create"
      ? await findDuplicatePosition(options.employerId, job.title, job.location)
      : null

    if (duplicate && duplicateMode === "skip") {
      return { status: "duplicate" as const, id: duplicate.id, title: duplicate.title }
    }

    const employer = await prisma.employer.findUnique({
      where: { id: options.employerId },
      select: { name: true },
    }).catch(() => null)

    const employmentType = orNull(job.employmentType)
    const normalizedType = employmentType === "לא צוין" ? null : employmentType
    const tagNames = mergeAutoTags({
      tags: job.tags || [],
      employerName: employer?.name,
      location: job.location,
      employmentType: normalizedType,
    })

    const tagIds = new Set<string>()
    for (const name of tagNames) {
      const id = await ensureTagId(name)
      if (id) tagIds.add(id)
    }

    const contactEmailRaw = job.contactEmail?.trim()
    const validContactEmail = contactEmailRaw && EMAIL_RE.test(contactEmailRaw) ? contactEmailRaw : null

    if (duplicate && duplicateMode === "update") {
      const existing = await prisma.position.findUnique({
        where: { id: duplicate.id },
        select: {
          id: true,
          title: true,
          location: true,
          openings: true,
          recruiterId: true,
          active: true,
          tags: { select: { name: true } },
        },
      }).catch(() => null)

      const existingTagNames = existing?.tags?.map((t) => t.name) || []
      const mergedTagNames = Array.from(new Set([...tagNames, ...existingTagNames]))
      const effectiveLocation = orNull(job.location) ?? existing?.location ?? null
      const keywords = buildPositionKeywords({
        title: job.title,
        tags: mergedTagNames,
        location: effectiveLocation,
      })

      const updateData: Record<string, unknown> = {
        title: job.title.trim(),
      }

      const nextDescription = orNull(job.description)
      if (nextDescription !== null) updateData.description = nextDescription

      const nextRequirements = orNull(job.requirements)
      if (nextRequirements !== null) updateData.requirements = nextRequirements

      const nextLocation = orNull(job.location)
      if (nextLocation !== null) updateData.location = nextLocation

      const nextSalary = orNull(job.salaryRange)
      if (nextSalary !== null) updateData.salaryRange = nextSalary

      if (normalizedType !== null) updateData.employmentType = normalizedType

      const nextWorkHours = orNull(job.workHours)
      if (nextWorkHours !== null) updateData.workHours = nextWorkHours

      const nextBenefits = orNull(job.benefits)
      if (nextBenefits !== null) updateData.benefits = nextBenefits

      const nextTransportation = orNull(job.transportation)
      if (nextTransportation !== null) updateData.transportation = nextTransportation

      const nextContactName = orNull(job.contactName)
      if (nextContactName !== null) updateData.contactName = nextContactName

      if (validContactEmail !== null) updateData.contactEmail = validContactEmail

      if (keywords.length > 0) {
        updateData.keywords = JSON.stringify(keywords)
      }

      if (options.active !== undefined) {
        updateData.active = options.active
        if (options.active === true) {
          updateData.closedAt = null
        } else if (options.active === false && (existing?.active ?? duplicate.active)) {
          updateData.closedAt = new Date()
        }
      }

      if (options.recruiterId && !existing?.recruiterId) {
        updateData.recruiterId = options.recruiterId
      }

      if (
        typeof job.openings === "number" &&
        job.openings > 0 &&
        (job.openings !== 1 || !existing?.openings || existing.openings <= 1)
      ) {
        updateData.openings = job.openings
      }

      if (tagIds.size > 0) {
        updateData.tags = { connect: [...tagIds].map((id) => ({ id })) }
      }

      const updated = await prisma.position.update({
        where: { id: duplicate.id },
        data: updateData,
      })

      return { status: "updated" as const, id: updated.id, title: updated.title }
    }

    const keywords = buildPositionKeywords({ title: job.title, tags: tagNames, location: job.location })

    const isActive = options.active ?? false

    const position = await prisma.position.create({
      data: {
        title: job.title.trim(),
        description: orNull(job.description),
        requirements: orNull(job.requirements),
        location: orNull(job.location),
        salaryRange: orNull(job.salaryRange),
        employmentType: normalizedType,
        workHours: orNull(job.workHours),
        benefits: orNull(job.benefits),
        transportation: orNull(job.transportation),
        contactName: orNull(job.contactName),
        contactEmail: validContactEmail,
        keywords: keywords.length ? JSON.stringify(keywords) : null,
        employerId: options.employerId,
        recruiterId: options.recruiterId || null,
        active: isActive,
        ...(isActive ? { closedAt: null } : {}),
        openings: typeof job.openings === "number" && job.openings > 0 ? job.openings : 1,
        tags: tagIds.size > 0 ? { connect: [...tagIds].map((id) => ({ id })) } : undefined,
      },
    })

    return { status: "saved" as const, id: position.id, title: position.title }
  } catch {
    console.error("[job-position-save] שמירת משרה נכשלה")
    return { status: "error" as const, error: "שמירת המשרה נכשלה" }
  }
}
