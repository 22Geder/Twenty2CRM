import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import {
  extractTextFromJobFile,
  fileExtension,
  isAttachmentTooLarge,
  isSupportedJobFile,
  MANUAL_UPLOAD_MAX_BYTES,
} from "@/lib/document-text-extraction"

const MAX_FILES_PER_REQUEST = 20

export interface ExtractedFileResult {
  fileName: string
  chars: number
  text: string
  error?: string
}

// ═══════════════════════════════════════════════════════
//  POST /api/positions/extract-text
//  מקבל קובץ בודד או מספר קבצים (PDF / DOCX / DOC / XLSX / XLS / TXT / CSV)
//  ומחזיר טקסט מאוחד + פירוט לכל קובץ לשימוש ב-bulk-parse
// ═══════════════════════════════════════════════════════
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 })
    }

    const formData = await request.formData()
    const rawEntries = [...formData.getAll("files"), ...formData.getAll("file")]
    const uploadedFiles = rawEntries.filter((entry): entry is File => entry instanceof File && entry.size >= 0)

    if (uploadedFiles.length === 0) {
      return NextResponse.json({ error: "לא סופק קובץ", code: "NO_FILE" }, { status: 400 })
    }

    if (uploadedFiles.length > MAX_FILES_PER_REQUEST) {
      return NextResponse.json(
        { error: `ניתן להעלות עד ${MAX_FILES_PER_REQUEST} קבצים בבקשה אחת`, code: "TOO_MANY_FILES" },
        { status: 400 }
      )
    }

    const isSingle = uploadedFiles.length === 1
    const filesResult: ExtractedFileResult[] = []

    for (const file of uploadedFiles) {
      if (isAttachmentTooLarge(file.size, MANUAL_UPLOAD_MAX_BYTES)) {
        const errorMsg = `הקובץ "${file.name}" גדול מ-25MB`
        if (isSingle) {
          return NextResponse.json({ error: "הקובץ גדול מ-25MB", code: "FILE_TOO_LARGE" }, { status: 400 })
        }
        filesResult.push({ fileName: file.name, chars: 0, text: "", error: errorMsg })
        continue
      }

      const ext = fileExtension(file.name)
      if (!isSupportedJobFile(file.name)) {
        const errorMsg = `סוג קובץ לא נתמך: .${ext || "לא ידוע"}`
        if (isSingle) {
          return NextResponse.json({ error: errorMsg, code: "UNSUPPORTED_FILE_TYPE" }, { status: 400 })
        }
        filesResult.push({ fileName: file.name, chars: 0, text: "", error: errorMsg })
        continue
      }

      try {
        const buffer = Buffer.from(await file.arrayBuffer())
        const extractedText = await extractTextFromJobFile(buffer, file.name)
        if (!extractedText || extractedText.trim().length < 5) {
          filesResult.push({
            fileName: file.name,
            chars: 0,
            text: "",
            error: "לא ניתן לחלץ טקסט קריא מהקובץ",
          })
          continue
        }

        const cleaned = extractedText.trim()
        filesResult.push({
          fileName: file.name,
          chars: cleaned.length,
          text: cleaned,
        })
      } catch (err) {
        console.error("[extract-text] file error:", file.name, err instanceof Error ? err.message : "unknown")
        filesResult.push({
          fileName: file.name,
          chars: 0,
          text: "",
          error: "שגיאה בקריאת הקובץ",
        })
      }
    }

    const successfulFiles = filesResult.filter((item) => item.text.length >= 5)
    if (successfulFiles.length === 0) {
      const firstError = filesResult[0]?.error || "לא ניתן לחלץ טקסט מהקובץ"
      const allValidationErrors = filesResult.every(
        (item) => item.error?.includes("גדול מ-25MB") || item.error?.includes("סוג קובץ לא נתמך")
      )
      return NextResponse.json(
        {
          error: isSingle ? "לא ניתן לחלץ טקסט מהקובץ" : firstError,
          code: allValidationErrors ? "INVALID_FILES" : "EMPTY_EXTRACTION",
          files: filesResult,
        },
        { status: allValidationErrors ? 400 : 422 }
      )
    }

    const combinedText = successfulFiles.map((item) => item.text).join("\n\n---\n\n")

    return NextResponse.json({
      success: true,
      text: combinedText,
      chars: combinedText.length,
      fileName: successfulFiles[0].fileName,
      files: filesResult,
    })
  } catch (error) {
    console.error("[extract-text] unexpected error:", error instanceof Error ? error.message : "unknown")
    return NextResponse.json({ error: "שגיאה בחילוץ הטקסט", code: "EXTRACT_FAILED" }, { status: 500 })
  }
}
