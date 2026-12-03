import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { isValidEmail } from "@/lib/client-outreach"
import { extractLeadsFromText, extractLeadsFromWorkbookBuffer } from "@/lib/client-lead-import"
import {
  evaluateLeadExclusion,
  getBusinessDomain,
  normalizePhoneForDedupe,
  type LeadExclusionReason,
} from "@/lib/client-lead-filter"
import { requireAdminSession } from "@/lib/require-admin"

export const runtime = "nodejs"

const ALLOWED_EXTS = ["csv", "txt", "text", "xlsx", "xls"]
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

function extractWebsiteFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null
  const match = notes.match(/אתר:\s*(https?:\/\/\S+)/i)
  return match ? match[1].replace(/[|,]+$/, "") : null
}

// POST /api/client-leads/import - מקבל קובץ CSV/TXT/XLSX, מאתר מיילים/טלפונים/שמות בכל תא,
// מסנן מתחרים/ממשלה/סיעוד/זבל, מונע כפילויות לפי מייל/דומיין/טלפון ושומר כלידים.
export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const formData = await request.formData()
    const file = formData.get("file") as File | null
    if (!file) {
      return NextResponse.json({ error: "לא סופק קובץ" }, { status: 400 })
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "הקובץ גדול מ-10MB" }, { status: 400 })
    }

    const ext = file.name.split(".").pop()?.toLowerCase() || ""
    if (!ALLOWED_EXTS.includes(ext)) {
      return NextResponse.json({ error: `סוג קובץ לא נתמך: .${ext}` }, { status: 400 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())

    let rows
    let source: "csv" | "excel"
    try {
      if (ext === "xlsx" || ext === "xls") {
        rows = extractLeadsFromWorkbookBuffer(buffer)
        source = "excel"
      } else {
        rows = extractLeadsFromText(buffer.toString("utf-8"))
        source = "csv"
      }
    } catch (parseErr) {
      console.error("[client-leads/import] parse error", parseErr)
      return NextResponse.json({ error: "שגיאה בקריאת הקובץ" }, { status: 422 })
    }

    if (rows.length === 0) {
      return NextResponse.json({ error: "לא נמצאו מיילים/טלפונים תקינים בקובץ" }, { status: 422 })
    }

    const existingLeads = await prisma.clientLead.findMany({
      select: { id: true, name: true, email: true, phone: true, notes: true, status: true },
    })
    const byEmail = new Map<string, (typeof existingLeads)[number]>()
    const byDomain = new Map<string, (typeof existingLeads)[number]>()
    const byPhone = new Map<string, (typeof existingLeads)[number]>()

    for (const lead of existingLeads) {
      if (lead.email) byEmail.set(lead.email.toLowerCase(), lead)
      const d = getBusinessDomain({ email: lead.email, website: extractWebsiteFromNotes(lead.notes) })
      if (d && !byDomain.has(d)) byDomain.set(d, lead)
      const p = normalizePhoneForDedupe(lead.phone)
      if (p && !byPhone.has(p)) byPhone.set(p, lead)
    }

    let created = 0
    let updated = 0
    let excluded = 0
    let duplicateDomain = 0
    let duplicatePhone = 0
    const excludedReasons: Record<LeadExclusionReason, number> = {
      excluded_domain: 0,
      excluded_keyword: 0,
      junk_email: 0,
    }
    const saved: Array<{ id: string; name: string | null; email: string | null; phone: string | null; status: string }> = []

    for (const row of rows) {
      const email = row.email && isValidEmail(row.email) ? row.email.toLowerCase() : null
      const phone = row.phone || null
      const name = row.name || null
      if (!email && !phone) continue

      const exclusion = evaluateLeadExclusion({ name, email })
      if (exclusion.excluded && exclusion.reason) {
        excluded += 1
        excludedReasons[exclusion.reason] += 1
        continue
      }

      const businessDomain = getBusinessDomain({ email })
      const phoneKey = normalizePhoneForDedupe(phone)

      const existing = email ? byEmail.get(email) : undefined
      if (existing) {
        const updatedRow = await prisma.clientLead.update({
          where: { id: existing.id },
          data: { name: existing.name || name, phone: existing.phone || phone },
        })
        updated += 1
        saved.push({ id: updatedRow.id, name: updatedRow.name, email: updatedRow.email, phone: updatedRow.phone, status: updatedRow.status })
        continue
      }

      if (businessDomain && byDomain.has(businessDomain)) {
        duplicateDomain += 1
        continue
      }

      if (phoneKey && byPhone.has(phoneKey)) {
        duplicatePhone += 1
        continue
      }

      const newRow = await prisma.clientLead.create({ data: { name, email, phone, source } })
      created += 1
      saved.push({ id: newRow.id, name: newRow.name, email: newRow.email, phone: newRow.phone, status: newRow.status })

      const tracked = { id: newRow.id, name: newRow.name, email: newRow.email, phone: newRow.phone, notes: newRow.notes, status: newRow.status }
      if (email) byEmail.set(email, tracked)
      if (businessDomain) byDomain.set(businessDomain, tracked)
      if (phoneKey) byPhone.set(phoneKey, tracked)
    }

    return NextResponse.json({
      fileName: file.name,
      found: rows.length,
      created,
      updated,
      excluded,
      excludedReasons,
      duplicateDomain,
      duplicatePhone,
      leads: saved,
    })
  } catch (err) {
    console.error("[client-leads/import] unexpected error", err)
    return NextResponse.json({ error: "שגיאה פנימית בייבוא הלידים" }, { status: 500 })
  }
}
