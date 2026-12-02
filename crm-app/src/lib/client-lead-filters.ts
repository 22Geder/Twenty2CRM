/**
 * סינון טבלת הלידים (תצוגה, חיפוש, תחום, תאריך יצירה). משותף לרשימה עצמה
 * ולפעולות "בחר את כולם", כדי שפעולה על כל הרשימה תחול בדיוק על מה שמוצג.
 */
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { israelWallTimeToDate } from './client-email-outreach-queue'
import { isLeadView, leadViewWhere } from './client-lead-views'

export const LeadFilterSchema = z.object({
  view: z.string().trim().max(40).optional().nullable(),
  q: z.string().trim().max(100).optional().nullable(),
  jobType: z.string().trim().max(100).optional().nullable(),
  hasEmail: z.boolean().optional().nullable(),
  hasPhone: z.boolean().optional().nullable(),
  year: z.coerce.number().int().optional().nullable(),
  month: z.coerce.number().int().optional().nullable(),
  day: z.coerce.number().int().optional().nullable(),
})

export type LeadFilter = z.infer<typeof LeadFilterSchema>

export function buildLeadFilterConditions(filter: LeadFilter, now: Date = new Date()): Prisma.ClientLeadWhereInput[] {
  const and: Prisma.ClientLeadWhereInput[] = []

  const view = filter.view ?? null
  if (isLeadView(view)) and.push(leadViewWhere(view, now))

  const q = filter.q?.trim().slice(0, 100)
  if (q) {
    and.push({
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { notes: { contains: q, mode: 'insensitive' } },
      ],
    })
  }

  const jobType = filter.jobType?.trim().slice(0, 100)
  if (jobType) and.push({ jobType })
  if (filter.hasEmail) and.push({ email: { not: null } })
  if (filter.hasPhone) and.push({ phone: { not: null } })

  const year = filter.year ?? NaN
  const month = filter.month ?? NaN
  const day = filter.day ?? NaN
  if (year >= 2000 && year <= 2100) {
    const hasMonth = month >= 1 && month <= 12
    const hasDay = hasMonth && day >= 1 && day <= 31
    const from = israelWallTimeToDate(year, hasMonth ? month : 1, hasDay ? day : 1, 0)
    const to = hasDay
      ? israelWallTimeToDate(year, month, day + 1, 0)
      : hasMonth
        ? israelWallTimeToDate(year, month + 1, 1, 0)
        : israelWallTimeToDate(year + 1, 1, 1, 0)
    and.push({ createdAt: { gte: from, lt: to } })
  }

  return and
}

export function buildLeadFilterWhere(filter: LeadFilter, now: Date = new Date()): Prisma.ClientLeadWhereInput {
  const and = buildLeadFilterConditions(filter, now)
  return and.length > 0 ? { AND: and } : {}
}

/** בחירת לידים לפעולה מרובה: רשימת מזהים שסומנו, או "כל מה שמתאים לסינון". */
export const LeadSelectionSchema = z
  .object({
    ids: z.array(z.string().trim().min(1).max(64)).min(1).max(2000).optional(),
    filter: LeadFilterSchema.optional(),
  })
  .refine((value) => Boolean(value.ids) !== Boolean(value.filter), {
    message: 'יש לספק ids או filter (אחד מהם)',
  })

export type LeadSelection = z.infer<typeof LeadSelectionSchema>

export function leadSelectionWhere(selection: LeadSelection, now: Date = new Date()): Prisma.ClientLeadWhereInput {
  if (selection.ids) return { id: { in: selection.ids } }
  return buildLeadFilterWhere(selection.filter ?? {}, now)
}
