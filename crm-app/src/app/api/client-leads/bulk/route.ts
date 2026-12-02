import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { LeadPatchSchema, buildLeadUpdateData, isEmptyLeadPatch } from "@/lib/client-lead-update"
import { LeadFilterSchema, leadSelectionWhere } from "@/lib/client-lead-filters"

export const runtime = "nodejs"

const BULK_SCHEMA = z
  .object({
    // ids = הלידים שסומנו; filter = "בחר את כולם" (כל מה שמתאים לסינון בטבלה)
    ids: z.array(z.string().trim().min(1).max(64)).min(1).max(2000).optional(),
    filter: LeadFilterSchema.optional(),
    // name/notes הם פר-ליד ולא מתאימים לעדכון מרובה
    patch: LeadPatchSchema.omit({ name: true, notes: true }),
  })
  .refine((value) => Boolean(value.ids) !== Boolean(value.filter))

// POST /api/client-leads/bulk - עדכון אותם שדות מעקב לכמה לידים יחד (סימון מרובה בטבלה)
export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = BULK_SCHEMA.safeParse(body)
    if (!parsed.success || isEmptyLeadPatch(parsed.data.patch)) {
      return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
    }

    const data = buildLeadUpdateData(parsed.data.patch)
    if (!data) {
      return NextResponse.json({ error: "תאריך החזרה לא תקין" }, { status: 400 })
    }

    const result = await prisma.clientLead.updateMany({
      where: leadSelectionWhere({ ids: parsed.data.ids, filter: parsed.data.filter }),
      data: data as Prisma.ClientLeadUpdateManyMutationInput,
    })

    return NextResponse.json({ updated: result.count })
  } catch (error) {
    console.error("[client-leads/bulk] error", error)
    return NextResponse.json({ error: "העדכון נכשל" }, { status: 500 })
  }
}
