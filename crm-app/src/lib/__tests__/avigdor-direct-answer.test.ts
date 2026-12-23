import { describe, expect, it } from "vitest"
import {
  avigdorErrorReasonHe,
  formatDirectAnswer,
  parseRoleCityQuery,
} from "../avigdor-direct-answer"

describe("parseRoleCityQuery", () => {
  it("מזהה מחסנאי באשדוד", () => {
    const query = parseRoleCityQuery("מחסנאי באשדוד")
    expect(query?.roleLabel).toBe("מחסנאי")
    expect(query?.city).toBe("אשדוד")
    expect(query?.needsForkliftLicense).toBe(false)
  })

  it("מזהה מלגזן עם דרישת רישיון", () => {
    const query = parseRoleCityQuery("תמצא לי מלגזנים בלוד")
    expect(query?.roleLabel).toBe("מלגזן")
    expect(query?.city).toBe("לוד")
    expect(query?.needsForkliftLicense).toBe(true)
  })

  it("לא חוטף שאלה מורכבת", () => {
    expect(parseRoleCityQuery("איך מעלים קורות חיים של מחסנאי באשדוד")).toBeNull()
    expect(parseRoleCityQuery("כמה מחסנאים יש באשדוד")).toBeNull()
    expect(parseRoleCityQuery("מה המצב היום")).toBeNull()
  })
})

describe("formatDirectAnswer", () => {
  it("מציג למה מתאים מהסיפור ומה לאמת", () => {
    const query = parseRoleCityQuery("מחסנאי באשדוד")!
    const reply = formatDirectAnswer({
      query,
      scanned: 120,
      positions: [{ title: "מחסנאי לילה", location: "אשדוד", salaryRange: "50 ₪", openings: 2 }],
      candidates: [
        {
          name: "ישראל ישראלי",
          city: "אשדוד",
          currentTitle: null,
          yearsOfExperience: 3,
          createdAt: new Date(),
          inActiveProcess: false,
          story: {
            mainRole: "מחסנאי ומלקט",
            domains: [{ name: "מחסנאות", years: 3 }],
            physicalWork: "yes",
            licenses: [],
            shifts: null,
            summaryHe: "עבד במחסן",
            needsReview: [],
          },
        },
      ],
    })
    expect(reply).toContain("ישראל ישראלי")
    expect(reply).toContain("תפקיד עיקרי מהסיפור: מחסנאי ומלקט")
    expect(reply).toContain("לאמת:")
    expect(reply).toContain("מחסנאי לילה")
  })
})

describe("avigdorErrorReasonHe", () => {
  it("מבדיל timeout ומכסה", () => {
    expect(avigdorErrorReasonHe(new Error("Request timed out"))).toContain("לא ענה בזמן")
    expect(avigdorErrorReasonHe(new Error("429 quota exceeded"))).toContain("מכסת המודל")
  })
})
