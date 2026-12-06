import { describe, expect, it } from "vitest"
import {
  buildPositionKeywords,
  extractLabeledFields,
  isGroundedInSource,
  isTagGrounded,
  looksUnreadable,
  mergeAutoTags,
  normalizeJobText,
  splitJobBlocks,
  splitJobBlocksDetailed,
  splitSections,
} from "../job-text-extractors"

const TAXI_JOB = `דרושים נהגי מוניות – חיפה

מיקום: חיפה
שכר: 12,000 ₪ + הגנת שכר
משרה מלאה
2 תקנים

תיאור התפקיד:
הסעת נוסעים באזור הצפון בהתאם לזימוני המוקד.

דרישות:
• רישיון מונית בתוקף
• ניסיון של שנה לפחות

הטבות:
• ארוחות
• הסעה מהקריות

איש קשר: דנה 050-1234567
dana@example.co.il`

describe("normalizeJobText", () => {
  it("ממיר CRLF, מסיר BOM ותווי כיווניות", () => {
    expect(normalizeJobText("\uFEFFא\r\nב\u200Fג\u00A0ד")).toBe("א\nבג ד")
  })

  it("מצמצם שורות ריקות אך לא רווחים בתוך שורה", () => {
    expect(normalizeJobText("א  ב\n\n\n\nג")).toBe("א  ב\n\nג")
  })
})

describe("splitJobBlocks", () => {
  it("מפצל קובץ עם CRLF לפי מפריד", () => {
    const text = `${"א".repeat(30)}\r\n---\r\n${"ב".repeat(30)}`
    expect(splitJobBlocks(text)).toHaveLength(2)
  })

  it("מפצל לפי כותרת 'משרה N'", () => {
    const text = `משרה 1: נהג מונית בחיפה עם רישיון\nמיקום: חיפה\nמשרה 2: מנהל מחסן באשדוד עם ניסיון\nמיקום: אשדוד`
    const result = splitJobBlocksDetailed(text)
    expect(result.method).toBe("separator")
    expect(result.blocks).toHaveLength(2)
    expect(result.blocks[0]).toMatch(/^נהג מונית/)
  })

  it("משרה בודדת עם שורות ריקות בין הקטעים נשארת משרה אחת", () => {
    expect(splitJobBlocks(TAXI_JOB)).toHaveLength(1)
  })

  it("מפצל כמה משרות בלי מפריד כשמיקום ודרישות חוזרים", () => {
    const text = `נהג מונית

מיקום: חיפה
דרישות:
• רישיון מונית

מנהל מחסן

מיקום: אשדוד
דרישות:
• רישיון מלגזה`
    const blocks = splitJobBlocks(text)
    expect(blocks).toHaveLength(2)
    expect(blocks[1]).toMatch(/^מנהל מחסן/)
    expect(blocks[0]).not.toMatch(/מנהל מחסן/)
  })

  it("שורה = משרה בקובץ Excel/CSV עם כותרת", () => {
    const csv = `[גיליון: משרות]\nשם המשרה,מיקום,דרישות\nנהג מונית,חיפה,"רישיון מונית\nניסיון"\nמנהל מחסן,אשדוד,רישיון מלגזה`
    const result = splitJobBlocksDetailed(csv)
    expect(result.method).toBe("spreadsheet")
    expect(result.blocks).toHaveLength(2)
    expect(result.blocks[0]).toContain("שם המשרה: נהג מונית")
    expect(result.blocks[0]).toContain("רישיון מונית\nניסיון")
  })

  it("מפריד נכון בין גיליון Excel לבין מסמך Word שצורף אחרי --- בלי לבלוע את ה-Word כשורות CSV", () => {
    const combined = `[גיליון: משרות]\nמשרה,מיקום סניף,שכר\nקופאית,ראשון לציון,עד 45\nמחסנאי,פולג,עד 50\n\n---\n\nקופאי/ת לרשת אייס\nתיאור התפקיד:\nביצוע חשבון ללקוחות ומכירת מוצרי קופה.\nדרישות:\n• ניסיון בקופה – יתרון`
    const result = splitJobBlocksDetailed(combined, { maxBlocks: 100 })
    expect(result.blocks).toHaveLength(3)
    expect(extractLabeledFields(result.blocks[0]).location).toBe("ראשון לציון")
    expect(result.blocks[2]).toContain("ביצוע חשבון ללקוחות")
  })

  it("מגביל ל-50 ומסמן truncated", () => {
    const text = Array.from({ length: 60 }, (_, i) => `משרה ${i + 1} `.repeat(8)).join("\n---\n")
    const result = splitJobBlocksDetailed(text)
    expect(result.blocks).toHaveLength(50)
    expect(result.truncated).toBe(true)
  })

  it("singleBlock מחזיר בלוק אחד גם עם מפרידים", () => {
    const text = `${"א".repeat(30)}\n---\n${"ב".repeat(30)}`
    expect(splitJobBlocksDetailed(text, { singleBlock: true }).blocks).toHaveLength(1)
  })
})

describe("extractLabeledFields / splitSections", () => {
  it("מחלץ שדות של משרת נהגי מוניות מילה במילה", () => {
    const fields = extractLabeledFields(TAXI_JOB)
    expect(fields.title).toBe("דרושים נהגי מוניות – חיפה")
    expect(fields.location).toBe("חיפה")
    expect(fields.salaryRange).toBe("12,000 ₪ + הגנת שכר")
    expect(fields.employmentType).toBe("משרה מלאה")
    expect(fields.openings).toBe(2)
    expect(fields.contactName).toBe("דנה")
    expect(fields.contactEmail).toBe("dana@example.co.il")
    expect(fields.transportation).toBe("הסעה מהקריות")
  })

  it("מחלק לקטעים לפי כותרות ושומר את הטקסט כפי שהוא", () => {
    const sections = splitSections(TAXI_JOB)
    expect(sections.requirements).toBe("• רישיון מונית בתוקף\n• ניסיון של שנה לפחות")
    expect(sections.benefits).toBe("• ארוחות\n• הסעה מהקריות")
    expect(sections.description).toContain("הסעת נוסעים באזור הצפון בהתאם לזימוני המוקד.")
    expect(sections.description).toContain("050-1234567")
    expect(sections.description).not.toContain("רישיון מונית בתוקף")
  })

  it("מפרק שורה עם מפריד | לשדות", () => {
    const fields = extractLabeledFields("מנהל מחסן\nמיקום: אשדוד | שכר: 10,000-13,000 ₪")
    expect(fields.location).toBe("אשדוד")
    expect(fields.salaryRange).toBe("10,000-13,000 ₪")
  })

  it("לא ממציא שדות שאינם בטקסט", () => {
    const fields = extractLabeledFields("מנהל מחסן באשדוד\nאחריות על ניהול המחסן וצוות העובדים")
    expect(fields.location).toBeUndefined()
    expect(fields.salaryRange).toBeUndefined()
    expect(fields.employmentType).toBeUndefined()
    expect(fields.contactEmail).toBeUndefined()
  })

  it("סוג העסקה סותר (מלאה וחלקית) לא מזוהה", () => {
    expect(extractLabeledFields("נהג\nמשרה מלאה או משרה חלקית").employmentType).toBeUndefined()
  })

  it("שורת שדות עם | וחלק שאינו שדה מתויג (משרה חלקית / אמוג'י) עדיין מחלצת מיקום ושכר", () => {
    const fields = extractLabeledFields("נהג מונית\n📍 מיקום: תל אביב | 💰 שכר: 9,500-12,000 ₪ | משרה חלקית\nהסעת נוסעים")
    expect(fields).toMatchObject({ location: "תל אביב", salaryRange: "9,500-12,000 ₪", employmentType: "משרה חלקית" })
    expect(splitSections("נהג מונית\nמיקום: תל אביב | משרה חלקית\nהסעת נוסעים").description).toBe("הסעת נוסעים")
  })

  it("חלק לא מזוהה בשורת שדות נשמר בתיאור מילה במילה", () => {
    const sections = splitSections("נהג מונית\nמיקום: חיפה | רק לבעלי רכב צמוד\nהסעת נוסעים")
    expect(sections.location).toBe("חיפה")
    expect(sections.description).toContain("רק לבעלי רכב צמוד")
  })
})

describe("grounding", () => {
  it("מזהה ערך שקיים במקור גם עם ניקוד, גרשיים ורווחים", () => {
    expect(isGroundedInSource("חיפה", "מיקום:  חִיפה")).toBe(true)
    expect(isGroundedInSource("מנהל/ת", "דרוש מנהל/ת")).toBe(true)
    expect(isGroundedInSource('ת"א', "משרה בת״א")).toBe(true)
  })

  it("דוחה ערך שהומצא", () => {
    expect(isGroundedInSource("ירושלים", "נהג מונית בחיפה")).toBe(false)
    expect(isGroundedInSource("", "טקסט")).toBe(false)
  })

  it("תגית מעוגנת כשכל מילותיה (או גזע) במקור", () => {
    expect(isTagGrounded("נהג מונית", "דרושים נהגי מוניות")).toBe(true)
    expect(isTagGrounded("מלגזה", "דרוש נהג משאית")).toBe(false)
  })
})

describe("looksUnreadable", () => {
  it("טקסט עברי תקין קריא", () => {
    expect(looksUnreadable(TAXI_JOB)).toBe(false)
  })

  it("ג'יבריש וסימני החלפה נחשבים לא קריאים", () => {
    expect(looksUnreadable("\uFFFD".repeat(50))).toBe(true)
    expect(looksUnreadable("\uE001\uE002\uE003 ".repeat(30))).toBe(true)
  })

  it("טקסט קצר לא נפסל", () => {
    expect(looksUnreadable("קצר")).toBe(false)
  })
})

describe("buildPositionKeywords / mergeAutoTags", () => {
  it("בונה מערך ייחודי עם שם המשרה ומגביל ל-60", () => {
    const keywords = buildPositionKeywords({ title: "נהג מונית", tags: ["נהג", "נהג", "מונית"], location: "חיפה" })
    expect(keywords).toEqual(expect.arrayContaining(["נהג", "מונית", "נהג מונית", "חיפה"]))
    expect(new Set(keywords.map((k) => k.toLowerCase())).size).toBe(keywords.length)
    const many = buildPositionKeywords({ title: "x1", tags: Array.from({ length: 100 }, (_, i) => `תגית${i}`) })
    expect(many).toHaveLength(60)
  })

  it("מוסיף תגיות מעסיק, עיר וסוג העסקה בתוך מכסת 15", () => {
    const tags = Array.from({ length: 15 }, (_, i) => `תגית${i}`)
    const merged = mergeAutoTags({ tags, employerName: "UMI", location: "לוד", employmentType: "משרה מלאה" })
    expect(merged).toHaveLength(15)
    expect(merged.slice(-3)).toEqual(["UMI", "לוד", "משרה מלאה"])
  })

  it("לא מוסיף 'לא צוין' ולא כפילויות (ללא רגישות לאותיות)", () => {
    const merged = mergeAutoTags({ tags: ["umi"], employerName: "UMI", location: "", employmentType: "לא צוין" })
    expect(merged).toEqual(["umi"])
  })
})
