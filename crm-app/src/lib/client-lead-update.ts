/**
 * עדכון שדות מעקב של ליד - משותף לעדכון ליד בודד ולעדכון מרובה מהטבלה.
 */
import type { Prisma } from '@prisma/client'
import { z } from 'zod'

export const LeadPatchSchema = z.object({
  status: z.enum(['new', 'contacted', 'responded', 'not_relevant']).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  voiceCallFollowedUp: z.boolean().optional(),
  name: z.string().trim().max(200).optional().nullable(),
  jobType: z.string().trim().max(100).optional().nullable(),
  seekingWorkers: z.boolean().optional().nullable(),
  // תאריך בפורמט YYYY-MM-DD (או ISO מלא); null מנקה את התאריך
  followUpAt: z.string().trim().max(40).optional().nullable(),
  handled: z.boolean().optional(),
  recruited: z.boolean().optional(),
  autoCallEnabled: z.boolean().optional(),
})

export type LeadPatch = z.infer<typeof LeadPatchSchema>

export function isEmptyLeadPatch(patch: LeadPatch): boolean {
  return Object.values(patch).every((value) => value === undefined)
}

/** ממיר YYYY-MM-DD לצהריים UTC של אותו יום, כך שהתאריך נשאר זהה בכל אזור זמן. */
function parseFollowUpDate(value: string): Date | null {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const date = dateOnly
    ? new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 12))
    : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** בונה את נתוני העדכון. מחזיר null אם תאריך החזרה לא תקין. */
export function buildLeadUpdateData(patch: LeadPatch, now: Date = new Date()): Prisma.ClientLeadUpdateInput | null {
  const data: Prisma.ClientLeadUpdateInput = {}

  if (patch.status !== undefined) data.status = patch.status
  if (patch.notes !== undefined) data.notes = patch.notes || null
  if (patch.name !== undefined) data.name = patch.name || null
  if (patch.jobType !== undefined) data.jobType = patch.jobType || null
  if (patch.seekingWorkers !== undefined) data.seekingWorkers = patch.seekingWorkers
  if (patch.autoCallEnabled !== undefined) data.autoCallEnabled = patch.autoCallEnabled

  if (patch.voiceCallFollowedUp !== undefined) {
    data.voiceCallFollowedUp = patch.voiceCallFollowedUp
    data.voiceCallFollowedUpAt = patch.voiceCallFollowedUp ? now : null
  }
  if (patch.handled !== undefined) {
    data.handled = patch.handled
    data.handledAt = patch.handled ? now : null
  }
  if (patch.recruited !== undefined) {
    data.recruitedAt = patch.recruited ? now : null
  }
  if (patch.followUpAt !== undefined) {
    if (patch.followUpAt === null || patch.followUpAt === '') {
      data.followUpAt = null
    } else {
      const date = parseFollowUpDate(patch.followUpAt)
      if (!date) return null
      data.followUpAt = date
    }
  }
  // ליד שסומן "לא רלוונטי" יוצא מתור החיוג האוטומטי
  if (patch.status === 'not_relevant') data.autoCallEnabled = false

  return data
}
