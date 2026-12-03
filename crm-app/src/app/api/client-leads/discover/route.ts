import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { runAutonomousLeadDiscovery } from "@/lib/client-lead-discovery"
import {
  evaluateLeadExclusion,
  getBusinessDomain,
  normalizeDomain,
  normalizePhoneForDedupe,
} from "@/lib/client-lead-filter"
import { formatEnrichedLeadNotes } from "@/lib/client-lead-import"

export const runtime = "nodejs"

const DISCOVER_SCHEMA = z.object({
  mode: z.enum(["facebook_hiring", "linkedin_hiring", "company_lookup", "web_hiring"]).default("facebook_hiring"),
  query: z.string().trim().max(150).optional().default(""),
  city: z.string().trim().max(80).optional().default(""),
  limit: z.number().int().min(5).max(30).optional().default(15),
  autoSave: z.boolean().optional().default(true),
})

// Rate limit בסיסי בזיכרון (עד 12 הרצות ב-10 דקות לאדמין) לשמירה על מכסות Serper/Gemini
const RATE_WINDOW_MS = 10 * 60 * 1000
const RATE_MAX_CALLS = 12
const rateBuckets = new Map<string, number[]>()

function checkRateLimit(key: string): boolean {
  const now = Date.now()
  const recent = (rateBuckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS)
  if (recent.length >= RATE_MAX_CALLS) {
    rateBuckets.set(key, recent)
    return false
  }
  recent.push(now)
  rateBuckets.set(key, recent)
  return true
}

function extractWebsiteFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null
  const match = notes.match(/אתר:\s*(https?:\/\/\S+)/i)
  return match ? match[1].replace(/[|,]+$/, "") : null
}

/**
 * GET /api/client-leads/discover — בדיקת זמינות מנועי הגילוי (Serper + Gemini AI).
 */
export async function GET() {
  const { session, error, status } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status })
  }

  const serperConfigured = Boolean(process.env.SERPER_API_KEY?.trim())
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim())

  return NextResponse.json({
    serperConfigured,
    geminiConfigured,
    ready: serperConfigured || geminiConfigured,
    engineLabel:
      serperConfigured && geminiConfigured
        ? "Serper + Gemini AI"
        : serperConfigured
          ? "Serper"
          : geminiConfigured
            ? "Gemini AI (Google Search)"
            : "לא מוגדר",
  })
}

/**
 * POST /api/client-leads/discover — מריץ גילוי אוטומטי (פייסבוק + דרושים / חברה ספציפית / אתרים),
 * מסנן מתחרים וכפילויות מול הלידים והמעסיקים הקיימים, ושומר אוטומטית כלידים חדשים.
 */
export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const rateKey = (session.user as { id?: string; email?: string })?.id || session.user?.email || "admin"
    if (!checkRateLimit(rateKey)) {
      return NextResponse.json(
        { error: "בוצעו יותר מדי חיפושים בזמן קצר. נא להמתין כמה דקות ולנסות שוב." },
        { status: 429 }
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = DISCOVER_SCHEMA.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "פרמטרי חיפוש לא תקינים" }, { status: 400 })
    }

    const { mode, query, city, limit, autoSave } = parsed.data
    if (mode === "company_lookup" && !query) {
      return NextResponse.json({ error: "במצב חיפוש חברה יש להזין שם חברה" }, { status: 400 })
    }

    // טעינת לידים ומעסיקים קיימים לסינון כפילויות מראש
    const [existingLeads, existingEmployers] = await Promise.all([
      prisma.clientLead.findMany({
        select: { id: true, email: true, phone: true, notes: true },
      }),
      prisma.employer.findMany({
        select: { email: true, website: true, phone: true },
      }),
    ])

    const existingEmails = new Set<string>()
    const existingDomains = new Set<string>()
    const existingPhones = new Set<string>()

    for (const emp of existingEmployers) {
      if (emp.email) existingEmails.add(emp.email.toLowerCase())
      const d = getBusinessDomain({ email: emp.email, website: emp.website }) || normalizeDomain(emp.website)
      if (d) existingDomains.add(d)
      const p = normalizePhoneForDedupe(emp.phone)
      if (p) existingPhones.add(p)
    }

    for (const lead of existingLeads) {
      if (lead.email) existingEmails.add(lead.email.toLowerCase())
      const d = getBusinessDomain({ email: lead.email, website: extractWebsiteFromNotes(lead.notes) })
      if (d) existingDomains.add(d)
      const p = normalizePhoneForDedupe(lead.phone)
      if (p) existingPhones.add(p)
    }

    const discovery = await runAutonomousLeadDiscovery(
      { mode, query, city, limit },
      { existingDomains, existingEmails }
    )

    let created = 0
    let skippedDuplicates = 0
    let skippedExcluded = 0
    const savedLeads: Array<{
      id: string | null
      name: string | null
      email: string | null
      phone: string | null
      status: string
      originChannel: "facebook" | "linkedin" | "website"
      sourceUrl: string
      sectorHint: string
    }> = []

    const leadSource =
      mode === "facebook_hiring"
        ? "facebook_discovery"
        : mode === "linkedin_hiring"
          ? "linkedin_discovery"
          : "discovery"

    for (const item of discovery.leads) {
      const email = item.email?.toLowerCase() || null
      const phone = item.phone || null
      if (!email && !phone) continue

      const exclusion = evaluateLeadExclusion({
        name: item.companyName,
        email,
        domain: item.domain,
        website: item.website,
      })
      if (exclusion.excluded) {
        skippedExcluded += 1
        continue
      }

      const businessDomain = getBusinessDomain({
        domain: item.domain,
        website: item.website,
        email,
      })
      const phoneKey = normalizePhoneForDedupe(phone)

      if (
        (email && existingEmails.has(email)) ||
        (businessDomain && existingDomains.has(businessDomain)) ||
        (phoneKey && existingPhones.has(phoneKey))
      ) {
        skippedDuplicates += 1
        continue
      }

      const originTag =
        item.originChannel === "facebook"
          ? `מקור: פייסבוק (${item.sourceUrl})`
          : item.originChannel === "linkedin"
            ? `מקור: לינקדאין (${item.sourceUrl})`
            : `מקור: אתר (${item.sourceUrl})`
      const notes = formatEnrichedLeadNotes({
        hiringSignal: item.hiringSignal,
        sectorHint: item.sectorHint,
        website: item.website || undefined,
        domain: item.domain || undefined,
        secondaryPhone: item.secondaryPhone || undefined,
        notes: originTag,
      })

      if (autoSave) {
        const row = await prisma.clientLead.create({
          data: {
            name: item.companyName,
            email,
            phone,
            notes,
            source: leadSource,
          },
        })
        created += 1
        savedLeads.push({
          id: row.id,
          name: row.name,
          email: row.email,
          phone: row.phone,
          status: row.status,
          originChannel: item.originChannel,
          sourceUrl: item.sourceUrl,
          sectorHint: item.sectorHint,
        })
      } else {
        savedLeads.push({
          id: null,
          name: item.companyName,
          email,
          phone,
          status: "new",
          originChannel: item.originChannel,
          sourceUrl: item.sourceUrl,
          sectorHint: item.sectorHint,
        })
      }

      if (email) existingEmails.add(email)
      if (businessDomain) existingDomains.add(businessDomain)
      if (phoneKey) existingPhones.add(phoneKey)
    }

    return NextResponse.json({
      engineUsed: discovery.engineUsed,
      searchedQueries: discovery.searchedQueries,
      diagnostics: discovery.diagnostics,
      found: discovery.leads.length,
      created,
      skippedDuplicates,
      skippedExcluded,
      leads: savedLeads,
    })
  } catch (err) {
    console.error("[client-leads/discover] error:", err)
    const rawMsg = err instanceof Error ? err.message : ""
    if (rawMsg.includes("חסר SERPER_API_KEY")) {
      return NextResponse.json({ error: rawMsg, code: "NO_API_KEY" }, { status: 400 })
    }
    if (rawMsg.startsWith("GEMINI_SEARCH_FAILED:")) {
      return NextResponse.json(
        {
          error: "שגיאה בחיפוש דרך Gemini AI (ייתכן מגבלת מכסה או מודל — מומלץ להגדיר גם SERPER_API_KEY)",
          code: "GEMINI_SEARCH_FAILED",
          detail: rawMsg.slice(0, 220),
        },
        { status: 502 }
      )
    }
    return NextResponse.json({ error: "שגיאה בהרצת הגילוי האוטומטי", code: "DISCOVER_ERROR" }, { status: 500 })
  }
}
