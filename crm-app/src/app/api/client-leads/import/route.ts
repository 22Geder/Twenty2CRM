import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { isValidEmail } from "@/lib/client-outreach"
import { extractLeadsFromText, extractLeadsFromWorkbookBuffer } from "@/lib/client-lead-import"
import { requireAdminSession } from "@/lib/require-admin"

export const runtime = "nodejs"

const ALLOWED_EXTS = ["csv", "txt", "text", "xlsx", "xls"]
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

// POST /api/client-leads/import - מקבל קובץ CSV/TXT/XLSX, מאתר מיילים/טלפונים/שמות בכל תא,
// שומר אותם כלידים (upsert לפי מייל) ומחזיר את מה שנמצא ונשמר.
export async function POST(request: NextRequest) {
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
  } catch (error) {
    console.error("[client-leads/import] parse error", error)
    return NextResponse.json({ error: "שגיאה בקריאת הקובץ" }, { status: 422 })
  }

  if (rows.length === 0) {
    return NextResponse.json({ error: "לא נמצאו מיילים/טלפונים תקינים בקובץ" }, { status: 422 })
  }

  let created = 0
  let updated = 0
  const saved: Array<{ id: string; name: string | null; email: string | null; phone: string | null; status: string }> = []

  for (const row of rows) {
    const email = row.email && isValidEmail(row.email) ? row.email : null
    const phone = row.phone || null
    const name = row.name || null
    if (!email && !phone) continue

    if (email) {
      const existing = await prisma.clientLead.findUnique({ where: { email } })
      if (existing) {
        const updatedRow = await prisma.clientLead.update({
          where: { email },
          data: { name: existing.name || name, phone: existing.phone || phone },
        })
        updated += 1
        saved.push({ id: updatedRow.id, name: updatedRow.name, email: updatedRow.email, phone: updatedRow.phone, status: updatedRow.status })
      } else {
        const newRow = await prisma.clientLead.create({ data: { name, email, phone, source } })
        created += 1
        saved.push({ id: newRow.id, name: newRow.name, email: newRow.email, phone: newRow.phone, status: newRow.status })
      }
    } else {
      const newRow = await prisma.clientLead.create({ data: { name, email, phone, source } })
      created += 1
      saved.push({ id: newRow.id, name: newRow.name, email: newRow.email, phone: newRow.phone, status: newRow.status })
    }
  }

  return NextResponse.json({
    fileName: file.name,
    found: rows.length,
    created,
    updated,
    leads: saved,
  })
}
