import { describe, it, expect } from "vitest"
import { generateJobPostContent } from "../facebook-job-post"

describe("generateJobPostContent", () => {
  it("בונה פוסט מלא משדות שסופקו, כולל פרטי קשר", () => {
    const content = generateJobPostContent({
      title: "מפתח/ת Full Stack",
      employerName: "חברת הייטק בע\"מ",
      location: "תל אביב",
      employmentType: "משרה מלאה",
      salaryRange: "18,000-22,000 ₪",
      description: "דרוש/ה מפתח/ת עם ניסיון ב-React ו-Node.js",
      contactName: "דנה",
      contactEmail: "dana@example.com",
    })

    expect(content).toContain("🔹 דרושים: מפתח/ת Full Stack")
    expect(content).toContain("🏢 חברה: חברת הייטק בע\"מ")
    expect(content).toContain("📍 מיקום: תל אביב")
    expect(content).toContain("💰 שכר: 18,000-22,000 ₪")
    expect(content).toContain("דרוש/ה מפתח/ת עם ניסיון ב-React ו-Node.js")
    expect(content).toContain("📩 לפרטים ושליחת קו\"ח: דנה | dana@example.com")
  })

  it("לא ממציא שדות חסרים - מדלג על שורות ללא מידע", () => {
    const content = generateJobPostContent({ title: "מחסנאי/ת" })
    expect(content).toBe("🔹 דרושים: מחסנאי/ת")
  })

  it("משמיט את שורת הקשר כשאין שם או מייל", () => {
    const content = generateJobPostContent({ title: "קופאי/ת", location: "חיפה" })
    expect(content).not.toContain("לפרטים ושליחת")
  })
})
