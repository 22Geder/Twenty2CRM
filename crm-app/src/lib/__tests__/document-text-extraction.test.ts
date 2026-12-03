import { describe, expect, it, vi } from "vitest"
import { splitJobBlocksDetailed } from "../job-text-extractors"
import {
  EMAIL_ATTACHMENT_MAX_BYTES,
  extractTextFromJobFile,
  isAttachmentTooLarge,
  isSupportedJobFile,
  sanitizeExtractedText,
} from "../document-text-extraction"

describe("isSupportedJobFile", () => {
  it("מקבל PDF/DOCX/DOC/XLSX/CSV לפי סיומת ו-MIME", () => {
    expect(isSupportedJobFile("jobs.pdf", "application/pdf")).toBe(true)
    expect(isSupportedJobFile("jobs.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(true)
    expect(isSupportedJobFile("legacy.doc", "application/msword")).toBe(true)
    expect(isSupportedJobFile("jobs.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe(true)
    expect(isSupportedJobFile("jobs.csv", "application/vnd.ms-excel")).toBe(true)
  })

  it("דוחה קבצים לא נתמכים", () => {
    expect(isSupportedJobFile("photo.png", "image/png")).toBe(false)
    expect(isSupportedJobFile("archive.zip", "application/zip")).toBe(false)
  })
})

describe("isAttachmentTooLarge", () => {
  it("מגביל קובץ מייל ל-10MB", () => {
    expect(EMAIL_ATTACHMENT_MAX_BYTES).toBe(10 * 1024 * 1024)
    expect(isAttachmentTooLarge(10 * 1024 * 1024 + 1)).toBe(true)
    expect(isAttachmentTooLarge(10 * 1024 * 1024)).toBe(false)
  })
})

describe("sanitizeExtractedText", () => {
  it("שומר ירידות שורה ופסקאות ומנרמל רווחים אופקיים בלבד", () => {
    const raw = "דרוש   מחסנאי\r\nמיקום:\t\tאשדוד\r\n\r\n\r\n\r\nדרישות:\r\n• רישיון מלגזה - חובה\r\n• ניסיון של <2 שנים>"
    const cleaned = sanitizeExtractedText(raw)

    expect(cleaned).toBe(
      "דרוש מחסנאי\nמיקום: אשדוד\n\nדרישות:\n• רישיון מלגזה - חובה\n• ניסיון של <2 שנים>"
    )
  })

  it("מסיר תגיות script/iframe/HTML אמיתיות וממיר תגיות שבירת שורה ל-newline", () => {
    const html = "<script>alert(1)</script><p>מנהל מחסן</p><div>מיקום: חיפה<br/>משרה מלאה</div>"
    const cleaned = sanitizeExtractedText(html)

    expect(cleaned).not.toContain("alert")
    expect(cleaned).toContain("מנהל מחסן\nמיקום: חיפה\nמשרה מלאה")
  })
})

describe("extractTextFromJobFile", () => {
  it("מחלץ טקסט מרובה שורות ומאפשר פיצול תקין למספר משרות ב-splitJobBlocksDetailed", async () => {
    const multiJobDoc = [
      "מחסנאי ממוחשב - אשדוד",
      "מיקום: אשדוד",
      "דרישות:",
      "• רישיון מלגזה - חובה",
      "---",
      "נהג חלוקה עד 12 טון - ראשון לציון",
      "מיקום: ראשון לציון",
      "דרישות:",
      "• רישיון C1 בתוקף - חובה",
    ].join("\r\n")

    const extracted = await extractTextFromJobFile(Buffer.from(multiJobDoc, "utf-8"), "positions.txt")
    expect(extracted).toContain("\n---\n")

    const split = splitJobBlocksDetailed(extracted)
    expect(split.blocks).toHaveLength(2)
    expect(split.blocks[0]).toContain("מחסנאי ממוחשב")
    expect(split.blocks[1]).toContain("נהג חלוקה")
  })

  it("מחלץ קובץ טקסט בעברית מקובץ .doc ב-fallback בטוח כשאין מבנה OLE בינארי", async () => {
    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const docText = "דרושה פקידת קבלה\nמיקום: תל אביב\nדרישות:\n• שליטה באופיס - חובה"
    const extracted = await extractTextFromJobFile(Buffer.from(docText, "utf-8"), "office-role.doc")
    consoleSpy.mockRestore()

    expect(extracted).toContain("דרושה פקידת קבלה")
    expect(extracted).toContain("\nמיקום: תל אביב\n")
  })
})
