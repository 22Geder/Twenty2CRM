import { describe, it, expect } from "vitest"
import { generateJobPostContent, ensureRecruiterPhoneInPost, RECRUITER_PHONE } from "../facebook-job-post"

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
    expect(content).toContain("📩 איש/אשת קשר: דנה | dana@example.com")
    expect(content).toContain(RECRUITER_PHONE)
  })

  it("לא ממציא שדות חסרים - אבל טלפון המגייס מופיע תמיד", () => {
    const content = generateJobPostContent({ title: "מחסנאי/ת" })
    expect(content.startsWith("🔹 דרושים: מחסנאי/ת")).toBe(true)
    expect(content).toContain(RECRUITER_PHONE)
    expect(content).toContain("wa.me/972507358667")
  })

  it("משמיט את שורת איש הקשר של המשרה כשאין שם או מייל, אך משאיר את טלפון המגייס", () => {
    const content = generateJobPostContent({ title: "קופאי/ת", location: "חיפה" })
    expect(content).not.toContain("איש/אשת קשר")
    expect(content).toContain(RECRUITER_PHONE)
  })
})

describe("ensureRecruiterPhoneInPost", () => {
  it("מוסיף את הטלפון כשהוא חסר", () => {
    expect(ensureRecruiterPhoneInPost("פוסט בלי טלפון")).toContain(RECRUITER_PHONE)
  })

  it("לא מכפיל את הטלפון כשהוא כבר קיים (גם עם מקפים/רווחים/קידומת בינלאומית)", () => {
    expect(ensureRecruiterPhoneInPost("התקשרו 050-735-8667")).toBe("התקשרו 050-735-8667")
    expect(ensureRecruiterPhoneInPost("וואטסאפ +972 50 735 8667")).toBe("וואטסאפ +972 50 735 8667")
  })

  it("מחזיר את שורת הקשר בלבד לתוכן ריק", () => {
    expect(ensureRecruiterPhoneInPost("")).toContain(RECRUITER_PHONE)
  })
})
