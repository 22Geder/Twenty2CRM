import { describe, expect, it } from "vitest"
import {
  buildDiscoveryQueries,
  extractContactsFromText,
  isSafePublicHttpUrl,
} from "../client-lead-discovery"

describe("client-lead-discovery", () => {
  it("בונה שאילתות פייסבוק + דרושים עם תחום/חברה ועיר ומחריג בנייה ומנהלי פרויקטים", () => {
    const queries = buildDiscoveryQueries({
      mode: "facebook_hiring",
      query: "מלגזן",
      city: "אשדוד",
    })
    expect(queries.length).toBeGreaterThanOrEqual(2)
    expect(queries[0]).toContain("site:facebook.com")
    expect(queries[0]).toContain('"דרושים"')
    expect(queries[0]).toContain("מלגזן")
    expect(queries[0]).toContain("אשדוד")
    expect(queries[0]).toContain("-manpower")
    expect(queries[0]).toContain("-בנייה")
    expect(queries[0]).toContain('-"מנהל פרויקטים"')

    const defaultQueries = buildDiscoveryQueries({ mode: "facebook_hiring" })
    expect(defaultQueries[0]).toContain("נהגי שטח")
    expect(defaultQueries[0]).toContain("משאבי אנוש")
    expect(defaultQueries[0]).toContain("-בנייה")
  })

  it("בונה שאילתות חיפוש חברה ספציפית גם באתר וגם בפייסבוק", () => {
    const queries = buildDiscoveryQueries({
      mode: "company_lookup",
      query: "אופק לוגיסטיקה",
      city: "אשדוד",
    })
    expect(queries).toHaveLength(2)
    expect(queries[0]).toContain('"אופק לוגיסטיקה"')
    expect(queries[1]).toContain("site:facebook.com")
    expect(queries[1]).toContain('"אופק לוגיסטיקה"')
  })

  it("מחלץ מייל HR וטלפון נייד (לפני נייח) מתוך פוסט פייסבוק בעברית", () => {
    const snippet =
      'דרוש מחסנאי למרלו"ג באשדוד! טלפון משרד 08-8551234 או וואטסאפ 052-9876543, קו"ח ל-info@ofek.co.il או jobs@ofek.co.il'
    const contacts = extractContactsFromText(snippet, "ofek.co.il")
    expect(contacts).toEqual({
      email: "jobs@ofek.co.il",
      phone: "972529876543",
      secondaryPhone: "08-8551234",
    })
  })

  it("חוסם כתובות פנימיות (SSRF) ומתיר רק HTTP/HTTPS ציבוריים", () => {
    expect(isSafePublicHttpUrl("https://ofek-logistics.co.il/careers")).toBe(true)
    expect(isSafePublicHttpUrl("http://127.0.0.1:3000/admin")).toBe(false)
    expect(isSafePublicHttpUrl("http://localhost:8080")).toBe(false)
    expect(isSafePublicHttpUrl("http://169.254.169.254/latest/meta-data")).toBe(false)
    expect(isSafePublicHttpUrl("http://192.168.1.10/")).toBe(false)
    expect(isSafePublicHttpUrl("file:///etc/passwd")).toBe(false)
  })
})
