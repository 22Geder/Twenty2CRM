import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { z } from "zod"
import { isValidEmail } from "@/lib/client-outreach"
import { requireAdminSession } from "@/lib/require-admin"
import { israelWallTimeToDate } from "@/lib/client-email-outreach-queue"
import { isLeadView, leadViewWhere } from "@/lib/client-lead-views"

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
// טבלת הלידים: view (תצוגה מוכנה), q (חיפוש), jobType, year/month/day (תאריך יצירה, שעון ישראל),
// page + pageSize. מחזיר גם total ואילו מהלידים בעמוד ממתינים בתור המיילים.
export async function GET(request: NextRequest) {
  const { session, error, status: authStatus } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status: authStatus })
  }

  const params = request.nextUrl.searchParams
  const status = params.get("status")
  const voiceInterested = params.get("voiceInterested")
  const limit = Math.min(Math.max(parseInt(params.get("limit") || "200", 10) || 200, 1), 1000)

  const and: Prisma.ClientLeadWhereInput[] = []
  if (status) and.push({ status })
  if (voiceInterested === "true") and.push({ voiceCallInterested: true })

  const view = params.get("view")
  if (isLeadView(view)) and.push(leadViewWhere(view))

  const q = params.get("q")?.trim().slice(0, 100)
  if (q) {
    and.push({
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { phone: { contains: q } },
        { notes: { contains: q, mode: "insensitive" } },
      ],
    })
  }

  const jobType = params.get("jobType")?.trim().slice(0, 100)
  if (jobType) and.push({ jobType })

  const year = parseInt(params.get("year") || "", 10)
  const month = parseInt(params.get("month") || "", 10)
  const day = parseInt(params.get("day") || "", 10)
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

  const where: Prisma.ClientLeadWhereInput = and.length > 0 ? { AND: and } : {}

  const pageSize = Math.min(Math.max(parseInt(params.get("pageSize") || "", 10) || limit, 1), 1000)
  const page = Math.max(parseInt(params.get("page") || "1", 10) || 1, 1)

  const [leads, total, counts] = await Promise.all([
    prisma.clientLead.findMany({
      where,
      orderBy: voiceInterested === "true" ? { voiceCallAt: "desc" } : { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.clientLead.count({ where }),
    prisma.clientLead.groupBy({ by: ["status"], _count: { status: true } }),
  ])

  const emails = leads.map((l) => l.email).filter((e): e is string => Boolean(e))
  const queued =
    emails.length > 0
      ? await prisma.clientEmailOutreachQueueItem.findMany({
          where: { targetEmail: { in: emails }, status: { in: ["QUEUED", "PROCESSING"] } },
          select: { targetEmail: true, scheduledAt: true },
        })
      : []

  return NextResponse.json({
    leads,
    total,
    page,
    pageSize,
    emailQueue: Object.fromEntries(queued.map((item) => [item.targetEmail, item.scheduledAt])),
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
