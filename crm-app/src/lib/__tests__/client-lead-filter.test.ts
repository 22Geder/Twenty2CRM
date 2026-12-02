import { describe, expect, it } from "vitest"
import {
  evaluateLeadExclusion,
  getBusinessDomain,
  isExcludedDomain,
  isExcludedText,
  isJunkEmail,
  normalizeDomain,
  normalizeIsraeliPhone,
  normalizePhoneForDedupe,
  rankEmails,
} from "../client-lead-filter"

describe("client-lead-filter", () => {
  it("מנרמל דומיינים מכתובות URL מלאות ומוריד www", () => {
    expect(normalizeDomain("https://www.Example-Corp.co.il/careers/")).toBe("example-corp.co.il")
    expect(normalizeDomain("http://sub.company.co.il:8080/contact")).toBe("sub.company.co.il")
    expect(normalizeDomain("company.co.il")).toBe("company.co.il")
    expect(normalizeDomain("not-a-domain")).toBe("")
  })

  it("חוסם דומיינים של כוח אדם, לוחות דרושים, ממשלה וסיעוד", () => {
    expect(isExcludedDomain("manpower.co.il")).toBe(true)
    expect(isExcludedDomain("jobs.manpower.co.il")).toBe(true)
    expect(isExcludedDomain("alljobs.co.il")).toBe(true)
    expect(isExcludedDomain("twenty2jobs.com")).toBe(true)
    expect(isExcludedDomain("tel-aviv.muni.il")).toBe(true)
    expect(isExcludedDomain("economy.gov.il")).toBe(true)
    expect(isExcludedDomain("matav.org.il")).toBe(true)
    expect(isExcludedDomain("logistics-il.co.il")).toBe(false)
  })

  it("חוסם שמות של חברות כוח אדם, רשויות מקומיות וסיעוד", () => {
    expect(isExcludedText("מנפאואר ישראל בע\"מ")).toBe(true)
    expect(isExcludedText("עיריית אשדוד")).toBe(true)
    expect(isExcludedText("חברת סיעוד מרכז")).toBe(true)
    expect(isExcludedText("אופק לוגיסטיקה והובלות בע\"מ")).toBe(false)
  })

  it("מזהה מיילי זבל ומדרג כתובות HR ודומיין חברה קודם", () => {
    expect(isJunkEmail("noreply@company.co.il")).toBe(true)
    expect(isJunkEmail("info@wixpress.com")).toBe(true)
    expect(isJunkEmail("accessibility@company.co.il")).toBe(true)
    expect(isJunkEmail("hr@company.co.il")).toBe(false)

    const ranked = rankEmails(
      [
        "office@agency.co.il",
        "info@acme.co.il",
        "noreply@acme.co.il",
        "jobs@acme.co.il",
        "hr@other.co.il",
      ],
      "acme.co.il"
    )
    expect(ranked).toEqual([
      "jobs@acme.co.il",
      "hr@other.co.il",
      "info@acme.co.il",
      "office@agency.co.il",
    ])
  })

  it("מפריד בין טלפונים ניידים לנייחים ומנרמל לדה-דופליקציה", () => {
    expect(normalizeIsraeliPhone("+972-50-123-4567")).toEqual({
      formatted: "050-1234567",
      localDigits: "0501234567",
      isMobile: true,
    })
    expect(normalizeIsraeliPhone("03-5551234")).toEqual({
      formatted: "03-5551234",
      localDigits: "035551234",
      isMobile: false,
    })
    expect(normalizePhoneForDedupe("972501234567")).toBe("0501234567")
    expect(normalizePhoneForDedupe("050-1234567")).toBe("0501234567")
  })

  it("מחזיר דומיין עסקי רק עבור דומיינים לא חינמיים", () => {
    expect(getBusinessDomain({ email: "hr@gmail.com" })).toBe("")
    expect(getBusinessDomain({ email: "hr@walla.co.il" })).toBe("")
    expect(getBusinessDomain({ email: "hr@acme.co.il" })).toBe("acme.co.il")
    expect(getBusinessDomain({ website: "https://www.acme.co.il", email: "owner@gmail.com" })).toBe("acme.co.il")
  })

  it("evaluateLeadExclusion לא פוסל חברה פרטית עם מייל walla.co.il אבל כן פוסל מתחרים וזבל", () => {
    expect(
      evaluateLeadExclusion({ name: "מוסך השפלה", email: "mosach@walla.co.il" })
    ).toEqual({ excluded: false, reason: null })

    expect(
      evaluateLeadExclusion({ name: "דנאל", email: "hr@danel.co.il" })
    ).toEqual({ excluded: true, reason: "excluded_domain" })

    expect(
      evaluateLeadExclusion({ name: "חברת השמה בע\"מ", email: "info@private-site.co.il" })
    ).toEqual({ excluded: true, reason: "excluded_keyword" })

    expect(
      evaluateLeadExclusion({ name: "חברה רגילה", email: "noreply@private-site.co.il" })
    ).toEqual({ excluded: true, reason: "junk_email" })
  })
})
