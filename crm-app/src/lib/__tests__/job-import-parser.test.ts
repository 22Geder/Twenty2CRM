import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const generateContent = vi.fn()

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { generateContent }
    }
  },
}))

import { parseJobText, parseJobTextDetailed, safeParseJson, sanitize, splitIntoJobBlocks } from "../job-import-parser"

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

const aiResponse = (payload: unknown, finishReason = "STOP") => ({
  response: {
    text: () => (typeof payload === "string" ? payload : JSON.stringify(payload)),
    candidates: [{ finishReason }],
  },
})

describe("splitIntoJobBlocks", () => {
  it("מפצל לפי מפריד ---", () => {
    const text = `${"א".repeat(30)}\n---\n${"ב".repeat(30)}`
    expect(splitIntoJobBlocks(text)).toHaveLength(2)
  })

  it("מפצל פסקאות כשמיקום חוזר בכל משרה", () => {
    const text = "נהג מונית בחיפה\nמיקום: חיפה\n\nמנהל מחסן באשדוד\nמיקום: אשדוד"
    expect(splitIntoJobBlocks(text).length).toBeGreaterThanOrEqual(2)
  })

  it("פסקאות ללא סימני משרה חוזרים נשארות משרה אחת", () => {
    const text = "משרה ראשונה עם תיאור ארוך מספיק\n\nהמשך התיאור של אותה משרה כאן"
    expect(splitIntoJobBlocks(text)).toHaveLength(1)
  })

  it("מגביל ל-50 בלוקים", () => {
    const text = Array.from({ length: 60 }, (_, index) => `משרה ${index + 1} `.repeat(8)).join("\n---\n")
    expect(splitIntoJobBlocks(text)).toHaveLength(50)
  })
})

describe("sanitize / safeParseJson", () => {
  it("מוחק תגי HTML אמיתיים בלבד וללא חיתוך אורך", () => {
    expect(sanitize("<b>נהג</b> עם <5 שנים> ניסיון")).toBe("נהג עם <5 שנים> ניסיון")
    expect(sanitize("א".repeat(9000))).toHaveLength(9000)
  })

  it("מפרסר JSON עטוף ב-markdown או בטקסט, ומחזיר null על זבל", () => {
    expect(safeParseJson('```json\n{"jobs":[]}\n```')).toEqual({ jobs: [] })
    expect(safeParseJson('הנה התוצאה: [{"id":"J1"}] תודה')).toEqual([{ id: "J1" }])
    expect(safeParseJson("not json {")).toBeNull()
  })
})

describe("parseJobTextDetailed (ללא AI)", () => {
  it("מחלץ משרת נהגי מוניות מילה במילה", async () => {
    const result = await parseJobTextDetailed(TAXI_JOB, { useAi: false, existingTags: ["נהג", "מלגזה", "ארוחות"] })
    expect(result.detectedBlocks).toBe(1)
    const job = result.jobs[0]
    expect(job.title).toBe("דרושים נהגי מוניות – חיפה")
    expect(job.location).toBe("חיפה")
    expect(job.employmentType).toBe("משרה מלאה")
    expect(job.openings).toBe(2)
    expect(job.contactEmail).toBe("dana@example.co.il")
    expect(job.requirements).toBe("• רישיון מונית בתוקף\n• ניסיון של שנה לפחות")
    expect(job.originalText).toBe(TAXI_JOB)
    expect(job.tags).toEqual(["נהג", "ארוחות"])
  })

  it("שדות חסרים נשארים ריקים וסוג העסקה 'לא צוין'", async () => {
    const [job] = await parseJobText("מנהל מחסן באשדוד\nאחריות על ניהול המחסן וצוות העובדים", { useAi: false })
    expect(job.location).toBe("")
    expect(job.salaryRange).toBe("")
    expect(job.employmentType).toBe("לא צוין")
    expect(job.openings).toBe(1)
  })

  it("singleBlock=true שומר מסמך ארוך כמשרה אחת", async () => {
    const doc = `${TAXI_JOB}\n---\nתוספת פרטים על אותה משרה בדיוק`
    const result = await parseJobTextDetailed(doc, { useAi: false, singleBlock: true })
    expect(result.detectedBlocks).toBe(1)
    expect(result.jobs).toHaveLength(1)
  })
})

describe("parseJobTextDetailed (עם AI ממוקם)", () => {
  const original = process.env.GEMINI_API_KEY

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key"
    generateContent.mockReset()
  })

  afterEach(() => {
    if (original === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = original
  })

  it("דוחה ערכים שלא עוגנו במקור ותגיות שהומצאו", async () => {
    generateContent.mockResolvedValue(aiResponse({
      jobs: [{
        id: "J1",
        title: "",
        location: "ירושלים",
        salaryRange: "50,000 ₪",
        tags: ["נהג מונית", "מלגזה"],
        suggestedTags: ["חיפה", "קוסמונאוט"],
      }],
    }))

    const text = "דרוש נהג מונית\nעבודה באזור הצפון עם רכב חברה ורישיון מתאים"
    const [job] = await parseJobText(text)
    expect(job.location).toBe("")
    expect(job.salaryRange).toBe("")
    expect(job.tags).toEqual(["נהג מונית"])
    expect(job.rejectedTags).toEqual(expect.arrayContaining(["מלגזה", "חיפה", "קוסמונאוט"]))
    expect(job.warnings?.some((w) => w.includes("מיקום"))).toBe(true)
    expect(job.warnings?.some((w) => w.includes("שכר"))).toBe(true)
  })

  it("משייך תוצאות לפי id ולא לפי מיקום במערך", async () => {
    generateContent.mockResolvedValue(aiResponse([
      { id: "J2", tags: ["מחסן"] },
      { id: "J1", tags: ["מונית"] },
    ]))

    const text = `דרוש נהג מונית בחיפה לעבודה מלאה\n---\nדרוש עובד מחסן באשדוד לעבודה מלאה`
    const jobs = await parseJobText(text)
    expect(jobs[0].tags).toContain("מונית")
    expect(jobs[1].tags).toContain("מחסן")
  })

  it("JSON לא תקין: ניסיון חוזר ואז פולבק דטרמיניסטי עם אזהרה, בלי לזרוק", async () => {
    generateContent.mockResolvedValue(aiResponse("זה לא JSON"))
    const result = await parseJobTextDetailed("דרוש נהג מונית\nמיקום: חיפה\nלעבודה מלאה")
    expect(generateContent).toHaveBeenCalledTimes(2)
    expect(result.jobs).toHaveLength(1)
    expect(result.jobs[0].location).toBe("חיפה")
    expect(result.jobs[0].warnings?.some((w) => w.includes("AI"))).toBe(true)
    expect(result.warnings.length).toBeGreaterThan(0)
  })

  it("חריגה מ-Gemini לא מפילה את כל הבקשה", async () => {
    generateContent.mockRejectedValue(new Error("boom"))
    const jobs = await parseJobText("דרוש נהג מונית\nמיקום: חיפה לעבודה מלאה")
    expect(jobs).toHaveLength(1)
    expect(jobs[0].title).toBe("דרוש נהג מונית")
  })

  it("שולח ל-Gemini הגדרות דטרמיניסטיות", async () => {
    generateContent.mockResolvedValue(aiResponse({ jobs: [{ id: "J1" }] }))
    await parseJobText("דרוש נהג מונית\nמיקום: חיפה לעבודה מלאה")
    const request = generateContent.mock.calls[0][0]
    expect(request.generationConfig).toMatchObject({ responseMimeType: "application/json", temperature: 0 })
    expect(request.generationConfig.maxOutputTokens).toBeGreaterThan(0)
  })

  it("קטע דרישות לפי מספרי שורות מועתק מילה במילה מהמקור", async () => {
    generateContent.mockResolvedValue(aiResponse({ jobs: [{ id: "J1", requirementsLines: [3, 4] }] }))
    const text = "דרוש נהג מונית בחיפה\nתיאור קצר של התפקיד כאן\nרישיון מונית בתוקף\nניסיון של שנה לפחות"
    const [job] = await parseJobText(text)
    expect(job.requirements).toBe("רישיון מונית בתוקף\nניסיון של שנה לפחות")
    expect(job.description).toBe("תיאור קצר של התפקיד כאן")
  })
})

describe("parseJobTextDetailed ללא מפתח Gemini", () => {
  it("מחזיר אזהרה ותוצאה דטרמיניסטית", async () => {
    const original = process.env.GEMINI_API_KEY
    delete process.env.GEMINI_API_KEY
    try {
      const result = await parseJobTextDetailed("דרוש נהג מונית\nמיקום: חיפה\nלעבודה מלאה")
      expect(result.warnings.some((w) => w.includes("Gemini"))).toBe(true)
      expect(result.jobs[0].location).toBe("חיפה")
    } finally {
      if (original !== undefined) process.env.GEMINI_API_KEY = original
    }
  })
})
