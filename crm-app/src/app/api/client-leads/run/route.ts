import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireAdminSession } from "@/lib/require-admin"
import { LeadFilterSchema, leadSelectionWhere } from "@/lib/client-lead-filters"
import { startOutreachForLeads } from "@/lib/client-lead-run"

export const runtime = "nodejs"

const RUN_SCHEMA = z
  .object({
    ids: z.array(z.string().trim().min(1).max(64)).min(1).max(2000).optional(),
    filter: LeadFilterSchema.optional(),
    email: z.boolean().default(true),
    call: z.boolean().default(true),
  })
  .refine((value) => Boolean(value.ids) !== Boolean(value.filter))
  .refine((value) => value.email || value.call)

// POST /api/client-leads/run - "הפעל את הרשימה": מכניס לידים קיימים (שסומנו, או כל מה
// שמתאים לסינון) לתור המיילים המתוזמן ולתור החיוג האוטומטי. לא שולח ולא מחייג מיד.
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

    const parsed = RUN_SCHEMA.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
    }

    const { ids, filter, email, call } = parsed.data
    const result = await startOutreachForLeads(leadSelectionWhere({ ids, filter }), { email, call })
    return NextResponse.json(result)
  } catch (error) {
    console.error("[client-leads/run] error", error)
    return NextResponse.json({ error: "הפעלת הרשימה נכשלה" }, { status: 500 })
  }
}