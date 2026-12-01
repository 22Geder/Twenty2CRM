import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { z } from "zod"
import { isValidEmail } from "@/lib/client-outreach"
import { requireAdminSession } from "@/lib/require-admin"

export const runtime = "nodejs"

const MAX_LEADS_PER_REQUEST = 2000

const LeadInputSchema = z.object({
  name: z.string().trim().max(200).optional().nullable(),
  email: z.string().trim().max(200).optional().nullable(),
  phone: z.string().trim().max(50).optional().nullable(),
})

const POST_SCHEMA = z.object({
  leads: z.array(LeadInputSchema).min(1).max(MAX_LEADS_PER_REQUEST),
  source: z.enum(["manual", "csv", "excel"]).default("manual"),
})

// GET /api/client-leads?status=new - רשימת לידים שמורים (ברירת מחדל: כל הסטטוסים, חדשים קודם)
// GET /api/client-leads?voiceInterested=true - לידים שאמרו "כן" בשיחת בוט קולי (מסך מעקב, אדמינים בלבד)
// GET /api/client-leads?voiceCalled=true - כל הלידים שאי-פעם קיבלו שיחת בוט קולי (voiceCallAt קיים), מסך "מעקב שיחות בוט"
export async function GET(request: NextRequest) {
  const { session, error, status: authStatus } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status: authStatus })
  }

  const status = request.nextUrl.searchParams.get("status")
  const voiceInterested = request.nextUrl.searchParams.get("voiceInterested")
  const voiceCalled = request.nextUrl.searchParams.get("voiceCalled")
  const limit = Math.min(
    Math.max(parseInt(request.nextUrl.searchParams.get("limit") || "200", 10) || 200, 1),
    1000
  )

  const where: Record<string, unknown> = {}
  if (status) where.status = status
  if (voiceInterested === "true") where.voiceCallInterested = true
  if (voiceCalled === "true") where.voiceCallAt = { not: null }

  const leads = await prisma.clientLead.findMany({
    where,
    orderBy: voiceInterested === "true" || voiceCalled === "true" ? { voiceCallAt: "desc" } : { createdAt: "desc" },
    take: limit,
  })

  const counts = await prisma.clientLead.groupBy({
    by: ["status"],
    _count: { status: true },
  })

  return NextResponse.json({
    leads,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count.status])),
  })
}

// POST /api/client-leads - שמירת/עדכון לידים בבת אחת (upsert לפי מייל, ללא דריסת סטטוס קיים)
export async function POST(request: NextRequest) {
  const { session, error, status: authStatus } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status: authStatus })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const parsed = POST_SCHEMA.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
  }

  const { leads, source } = parsed.data

  let created = 0
  let updated = 0
  let skipped = 0
  const saved: Array<{ id: string; name: string | null; email: string | null; phone: string | null; status: string }> = []

  for (const lead of leads) {
    const email = lead.email?.trim().toLowerCase() || null
    const phone = lead.phone?.trim() || null
    const name = lead.name?.trim() || null

    if (!email && !phone) {
      skipped += 1
      continue
    }
    if (email && !isValidEmail(email)) {
      skipped += 1
      continue
    }

    if (email) {
      const existing = await prisma.clientLead.findUnique({ where: { email } })
      if (existing) {
        const row = await prisma.clientLead.update({
          where: { email },
          data: {
            name: existing.name || name,
            phone: existing.phone || phone,
          },
        })
        updated += 1
        saved.push({ id: row.id, name: row.name, email: row.email, phone: row.phone, status: row.status })
      } else {
        const row = await prisma.clientLead.create({
          data: { name, email, phone, source },
        })
        created += 1
        saved.push({ id: row.id, name: row.name, email: row.email, phone: row.phone, status: row.status })
      }
    } else {
      // ללא מייל - אין מפתח ייחודי לזיהוי כפילויות, נשמר כליד חדש (לרוב ל-WhatsApp)
      const row = await prisma.clientLead.create({
        data: { name, email, phone, source },
      })
      created += 1
      saved.push({ id: row.id, name: row.name, email: row.email, phone: row.phone, status: row.status })
    }
  }

  return NextResponse.json({ created, updated, skipped, leads: saved })
}
