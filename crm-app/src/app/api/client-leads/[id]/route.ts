import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { LeadPatchSchema, buildLeadUpdateData, isEmptyLeadPatch } from "@/lib/client-lead-update"

export const runtime = "nodejs"

// PATCH /api/client-leads/[id] - עדכון שדות מעקב של ליד: סטטוס, הערות, תחום, האם מחפשים
// עובדים, תאריך חזרה, טופל, גויס, חיוג אוטומטי, וסימון "חזרנו אליו" אחרי שיחת בוט.
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { session, error, status: authStatus } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status: authStatus })
  }

  const { id } = await params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const parsed = LeadPatchSchema.safeParse(body)
  if (!parsed.success || isEmptyLeadPatch(parsed.data)) {
    return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
  }

  const data = buildLeadUpdateData(parsed.data)
  if (!data) {
    return NextResponse.json({ error: "תאריך החזרה לא תקין" }, { status: 400 })
  }

  try {
    const lead = await prisma.clientLead.update({ where: { id }, data })
    return NextResponse.json({ lead })
  } catch {
    console.error("[client-leads/[id]] update error")
    return NextResponse.json({ error: "ליד לא נמצא" }, { status: 404 })
  }
}
