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
  function workbookBuffer(sheets: Record<string, unknown[][]>): Buffer {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const XLSX = require("xlsx")
    const workbook = XLSX.utils.book_new()
    for (const [name, rows] of Object.entries(sheets)) {
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name)
    }
    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" })
  }

  it("לפי שורת כותרות: כל עמודה הולכת למקום שלה, מספר סידורי אינו שם", () => {
    const rows = extractLeadsFromWorkbookBuffer(
      workbookBuffer({
        לידים: [
          ["22JOBS | לידים לגיוס"],
          ["", 'סה"כ לידים', "לידים עם אימייל", "לידים עם טלפון"],
          ["", "816", "399", "753"],
          ["#", "שם המגייס", "חברה", "טלפון", "אימייל", "סטטוס", "הערות"],
          ["1", "משאבי אנוש / גיוס", "פלאנט (ירושלים)", "+972501234567", "ב", "חדש", ""],
          ["2", "דנה לוי", "חברת כוכב", "", "dana@example.com", "חדש", ""],
          ["3", "מוקד", "חברה אמריקאית", "+13343123456", "", "חדש", ""],
          ["4", "מוקד", "חברת 1700", "+9721700123456", "", "חדש", ""],
        ],
      })
    )
    expect(rows).toEqual([
      { name: "פלאנט (ירושלים) – משאבי אנוש / גיוס", email: null, phone: "972501234567" },
      { name: "חברת כוכב – דנה לוי", email: "dana@example.com", phone: null },
    ])
  }, 20000)

  it("מאחד כפילויות בין גיליונות לפי טלפון, משלים מייל ותחום", () => {
    const rows = extractLeadsFromWorkbookBuffer(
      workbookBuffer({
        ראשי: [
          ["שם", "חברה", "טלפון"],
          ["רון", "חברת ירח", "050-1234567"],
        ],
        גיבוי: [
          ["#", "טלפון לבוט", "טלפון מקומי", "חברה", "איש קשר / תפקיד", "תחום", "אימייל", "טלפון חברה"],
          ["1", "972501234567", "0501234567", "חברת ירח", "רון", "לוגיסטיקה", "ron@example.com", ""],
          ["2", "", "", "חברת שמש", "גיוס", "מכירות", "", "36123456"],
        ],
      })
    )
    expect(rows).toEqual([
      { name: "חברת ירח – רון", email: "ron@example.com", phone: "972501234567", jobType: "לוגיסטיקה" },
      { name: "חברת שמש – גיוס", email: null, phone: "97236123456", jobType: "מכירות" },
    ])
  }, 20000)

  it("בלי כותרות: מחלץ טלפון ומייל גם מתוך תא עם מילים", () => {
    const rows = extractLeadsFromText(
      "7\tדני מהנדסה 050-1234567\nמשרד 03-6123456 שלוחה ראשית\nרינה rina@example.com נייד 0529876543"
    )
    expect(rows).toEqual([
      { name: "דני מהנדסה", email: null, phone: "972501234567" },
      { name: "משרד שלוחה ראשית", email: null, phone: "97236123456" },
      { name: "רינה נייד", email: "rina@example.com", phone: "972529876543" },
    ])
  })

  it("אותו טלפון עם מיילים שונים (מרכזייה): כל מייל נשאר ליד נפרד, הטלפון רק אצל הראשון", () => {
    const rows = extractLeadsFromText(
      "שם,חברה,טלפון,אימייל\nדנה,כוכב,03-6123456,dana@example.com\nרון,כוכב,03-6123456,ron@example.com\nגיל,כוכב,03-6123456,"
    )
    expect(rows).toEqual([
      { name: "כוכב – דנה", email: "dana@example.com", phone: "97236123456" },
      { name: "כוכב – רון", email: "ron@example.com", phone: null },
    ])
  })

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
