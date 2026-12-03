import { describe, it, expect } from "vitest"
import { generateJobPostContent, ensureRecruiterPhoneInPost, stripPersonalContacts, RECRUITER_PHONE, MAX_DESCRIPTION_CHARS } from "../facebook-job-post"

describe("generateJobPostContent", () => {
  it("בונה פוסט קצר משדות שסופקו - בלי שם/מייל של המגייס", () => {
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

    expect(content).toContain("🚨 דרושים/ות בתל אביב – מפתח/ת Full Stack")
    expect(content).toContain("🏢 חברת הייטק בע\"מ")
    expect(content).toContain("📍 תל אביב")
    expect(content).toContain("💰 18,000-22,000 ₪")
    expect(content).toContain("✅ דרוש/ה מפתח/ת עם ניסיון ב-React ו-Node.js")
    expect(content).toContain("#עבודה_בתל_אביב")
    expect(content).not.toContain("דנה")
    expect(content).not.toContain("dana@example.com")
    expect(content).not.toContain("איש/אשת קשר")
    expect(content).toContain(RECRUITER_PHONE)
    expect(content).toContain("וואטסאפ")
  })

  it("מקצר תיאור ארוך לעד 5 שורות / 320 תווים ומנקה מיילים וטלפונים מהתיאור", () => {
    const longDescription = Array.from({ length: 12 }, (_, i) => `• דרישה מספר ${i + 1} עם הסבר ארוך מאוד שלא נגמר אף פעם ועוד מילים`).join("\n")
    const content = generateJobPostContent({ title: "נהג/ת", description: `${longDescription}\nקו"ח למייל jobs@company.co.il או 052-1234567` })
    const body = content.split("\n\n")[1]
    expect(body.split("\n").length).toBeLessThanOrEqual(5)
    expect(body.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS + 1)
    expect(content).not.toContain("jobs@company.co.il")
    expect(content).not.toContain("052-1234567")
    expect(content).not.toContain("0521234567")
    expect(content).toContain(RECRUITER_PHONE)
  })

  it("לא ממציא שדות חסרים - אבל טלפון המגייס מופיע תמיד", () => {
    const content = generateJobPostContent({ title: "מחסנאי/ת" })
    expect(content.startsWith("🚨 דרושים/ות – מחסנאי/ת")).toBe(true)
    expect(content).not.toContain("#עבודה_ב")
    expect(content).toContain(RECRUITER_PHONE)
    expect(content).toContain("wa.me/972507358667")
  })

  it("משמיט את שורת איש הקשר של המשרה כשאין שם או מייל, אך משאיר את טלפון המגייס", () => {
    const content = generateJobPostContent({ title: "קופאי/ת", location: "חיפה" })
    expect(content).not.toContain("איש/אשת קשר")
    expect(content).toContain(RECRUITER_PHONE)
  })
})

describe("stripPersonalContacts", () => {
  it("מסיר מיילים וטלפונים זרים, משאיר את טלפון המגייס", () => {
    const out = stripPersonalContacts(`פנו ל-yossi@22jobs.co.il או 03-1234567\nוואטסאפ 050-735-8667`)
    expect(out).not.toContain("yossi@22jobs.co.il")
    expect(out).not.toContain("03-1234567")
    expect(out).toContain("050-735-8667")
  })
})

describe("ensureRecruiterPhoneInPost", () => {
  it("מוסיף את הטלפון כשהוא חסר", () => {
    expect(ensureRecruiterPhoneInPost("פוסט בלי טלפון")).toContain(RECRUITER_PHONE)
  })

  it("מנקה מייל של מגייס מפוסט ידני/משודרג AI לפני פרסום", () => {
    const out = ensureRecruiterPhoneInPost("משרה מעולה! קו\"ח ל-dana@22jobs.co.il\nטלפון 0507358667")
    expect(out).not.toContain("dana@22jobs.co.il")
    expect(out).toContain(RECRUITER_PHONE)
  })

  it("לא מכפיל את הטלפון כשהוא כבר קיים (גם עם מקפים/רווחים/קידומת בינלאומית)", () => {
    expect(ensureRecruiterPhoneInPost("התקשרו 050-735-8667")).toBe("התקשרו 050-735-8667")
    expect(ensureRecruiterPhoneInPost("וואטסאפ +972 50 735 8667")).toBe("וואטסאפ +972 50 735 8667")
  })

  it("מחזיר את שורת הקשר בלבד לתוכן ריק", () => {
    expect(ensureRecruiterPhoneInPost("")).toContain(RECRUITER_PHONE)
  })
})
