import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { getBusinessDomain, normalizeDomain } from "@/lib/client-lead-filter"

export const runtime = "nodejs"

function csvCell(value: string): string {
  const safe = (value || "").replace(/\r?\n/g, " ")
  if (safe.includes(",") || safe.includes('"')) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

function extractWebsiteFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null
  const match = notes.match(/אתר:\s*(https?:\/\/\S+)/i)
  return match ? match[1].replace(/[|,]+$/, "") : null
}

/**
 * GET /api/client-leads/export-exclusions?format=csv|json
 * מייצא את כל הדומיינים, המיילים ושמות החברות הקיימים ב-CRM (גם ClientLead וגם Employer)
 * בפורמט תואם ישירות לפרמטר --existing-crm של סקריפט הגילוי B2B.
 */
export async function GET(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const format = (request.nextUrl.searchParams.get("format") || "csv").toLowerCase()

    const [leads, employers] = await Promise.all([
      prisma.clientLead.findMany({
        select: { name: true, email: true, notes: true },
      }),
      prisma.employer.findMany({
        select: { name: true, email: true, website: true },
      }),
    ])

    const rows: Array<{ company_name: string; domain: string; email: string; origin: "lead" | "employer" }> = []
    const seenKeys = new Set<string>()

    const addRow = (
      name: string | null | undefined,
      email: string | null | undefined,
      website: string | null | undefined,
      origin: "lead" | "employer"
    ) => {
      const cleanEmail = (email || "").trim().toLowerCase()
      const domain =
        getBusinessDomain({ email: cleanEmail, website }) ||
        normalizeDomain(website)
      const cleanName = (name || "").trim()
      if (!cleanEmail && !domain && !cleanName) return

      const dedupeKey = `${cleanEmail}|${domain}|${cleanName.toLowerCase()}`
      if (seenKeys.has(dedupeKey)) return
      seenKeys.add(dedupeKey)

      rows.push({
        company_name: cleanName,
        domain,
        email: cleanEmail,
        origin,
      })
    }

    for (const emp of employers) {
      addRow(emp.name, emp.email, emp.website, "employer")
    }
    for (const lead of leads) {
      addRow(lead.name, lead.email, extractWebsiteFromNotes(lead.notes), "lead")
    }

    if (format === "json") {
      return NextResponse.json(
        { count: rows.length, leads: rows },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    const header = "company_name,domain,email,origin"
    const bodyLines = rows.map((r) =>
      [csvCell(r.company_name), csvCell(r.domain), csvCell(r.email), csvCell(r.origin)].join(",")
    )
    const csvContent = "\uFEFF" + [header, ...bodyLines].join("\r\n")

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="twenty2crm-existing-leads.csv"',
        "Cache-Control": "no-store",
      },
    })
  } catch (err) {
    console.error("[client-leads/export-exclusions] error", err)
    return NextResponse.json({ error: "שגיאה בייצוא רשימת ההחרגות" }, { status: 500 })
  }
}
