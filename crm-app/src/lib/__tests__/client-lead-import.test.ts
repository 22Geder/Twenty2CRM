import { describe, expect, it } from "vitest"
import { extractLeadsFromText, extractLeadsFromWorkbookBuffer } from "../client-lead-import"

describe("extractLeadsFromText", () => {
  it("מזהה מייל ושם מתוך שורה מודבקת עם פסיק", () => {
    const rows = extractLeadsFromText("חברת כוכב, hr@example.com\nhr2@example.com")
    expect(rows).toEqual([
      { name: "חברת כוכב", email: "hr@example.com", phone: null },
      { name: null, email: "hr2@example.com", phone: null },
    ])
  })

  it("מזהה גם טלפון וגם מייל כשיש שני סוגי ערכים בשורה", () => {
    const rows = extractLeadsFromText("חברה, 0501234567, hr@example.com")
    expect(rows).toEqual([
      { name: "חברה", email: "hr@example.com", phone: "972501234567" },
    ])
  })

  it("מתעלם משורות ללא מייל/טלפון תקינים", () => {
    const rows = extractLeadsFromText("רק טקסט כלשהו\nhr@example.com")
    expect(rows).toEqual([{ name: null, email: "hr@example.com", phone: null }])
  })

  it("מסנן כפילויות לפי מייל", () => {
    const rows = extractLeadsFromText("שם א, hr@example.com\nשם ב, HR@EXAMPLE.COM")
    expect(rows).toHaveLength(1)
    expect(rows[0].email).toBe("hr@example.com")
  })
})

describe("extractLeadsFromWorkbookBuffer", () => {
  // timeout גבוה יותר: require("xlsx") הדינמי לוקח זמן לטעון בפעם הראשונה בסביבות עמוסות
  it("מוצא מיילים בכל תא בקובץ אקסל, ללא תלות במבנה עמודות קבוע", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const XLSX = require("xlsx")
    const worksheet = XLSX.utils.aoa_to_sheet([
      ["הערה", "חברה", "מייל ליצירת קשר"],
      ["ליד חם", "חברת כוכב", "hr@example.com"],
      ["", "חברת ירח", "moon-hr@example.com"],
    ])
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, "לידים")
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" })

    const rows = extractLeadsFromWorkbookBuffer(buffer)
    const emails = rows.map((r) => r.email).sort()
    expect(emails).toEqual(["hr@example.com", "moon-hr@example.com"])
  }, 20000)
})
