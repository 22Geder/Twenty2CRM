import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireAdminSession } from "@/lib/require-admin"
import {
  extractLeadsFromText,
  extractLeadsFromWorkbookBuffer,
  type ParsedLeadRow,
} from "@/lib/client-lead-import"
import { intakeClientLeads } from "@/lib/client-lead-intake"

export const runtime = "nodejs"
export const maxDuration = 120

const ALLOWED_EXTS = ["csv", "txt", "text", "xlsx", "xls"]
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB
const MAX_TEXT_LENGTH = 500_000

const OptionsSchema = z.object({
  jobType: z.string().trim().max(100).optional().nullable(),
  autoEmail: z.boolean().default(true),
  autoCall: z.boolean().default(true),
})

const JsonSchema = OptionsSchema.extend({
  text: z.string().min(1).max(MAX_TEXT_LENGTH),
})

// POST /api/client-leads/intake - קליטת רשימת לידים אחת לכל הערוצים.
// מקבל טקסט מודבק (JSON) או קובץ CSV/Excel (multipart). שומר את הלידים, מכניס את
// בעלי המייל לתור המיילים המתוזמן ומסמן את בעלי הטלפון לחיוג אוטומטי.
export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    let rows: ParsedLeadRow[]
    let source: "manual" | "csv" | "excel" = "manual"
    let options: z.infer<typeof OptionsSchema>

    const contentType = request.headers.get("content-type") || ""
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData()
      const file = formData.get("file")
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "לא סופק קובץ" }, { status: 400 })
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json({ error: "הקובץ גדול מ-10MB" }, { status: 400 })
      }
      const ext = file.name.split(".").pop()?.toLowerCase() || ""
      if (!ALLOWED_EXTS.includes(ext)) {
        return NextResponse.json({ error: "סוג קובץ לא נתמך. אפשר CSV, TXT או Excel." }, { status: 400 })
      }

      const parsedOptions = OptionsSchema.safeParse({
        jobType: formData.get("jobType")?.toString() || null,
        autoEmail: formData.get("autoEmail")?.toString() !== "false",
        autoCall: formData.get("autoCall")?.toString() !== "false",
      })
      if (!parsedOptions.success) {
        return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
      }
      options = parsedOptions.data

      const buffer = Buffer.from(await file.arrayBuffer())
      try {
        if (ext === "xlsx" || ext === "xls") {
          rows = extractLeadsFromWorkbookBuffer(buffer)
          source = "excel"
        } else {
          rows = extractLeadsFromText(buffer.toString("utf-8"))
          source = "csv"
        }
      } catch {
        console.error("[client-leads/intake] file parse error")
        return NextResponse.json({ error: "שגיאה בקריאת הקובץ" }, { status: 422 })
      }
    } else {
      let body: unknown
      try {
        body = await request.json()
      } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
      }
      const parsed = JsonSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
      }
      options = parsed.data
      rows = extractLeadsFromText(parsed.data.text)
    }

    if (rows.length === 0) {
      return NextResponse.json({ error: "לא נמצאו מיילים או טלפונים תקינים ברשימה" }, { status: 422 })
    }

    const result = await intakeClientLeads(rows, {
      source,
      jobType: options.jobType?.trim() || null,
      autoEmail: options.autoEmail,
      autoCall: options.autoCall,
    })

    return NextResponse.json(result)
  } catch (error) {
    console.error("[client-leads/intake] error", error)
    return NextResponse.json({ error: "קליטת הלידים נכשלה" }, { status: 500 })
  }
}
