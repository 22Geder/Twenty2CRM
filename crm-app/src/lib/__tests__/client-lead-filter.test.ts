import { describe, expect, it } from "vitest"
import {
  detectExcludedSector,
  detectIrrelevantRole,
  detectTargetDomain,
  evaluateLeadExclusion,
  evaluateLeadRelevance,
  getBusinessDomain,
  isExcludedDomain,
  isExcludedText,
  isHrOrRecruitmentContact,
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

  it("חוסם מנהלי פרויקטים, מנהלי ביצוע/אתר, כספים ורכש שאינם HR", () => {
    expect(detectIrrelevantRole("דוניץ אלעד – ולדימיר ניידה - מנהל פרויקט")).toBeTruthy()
    expect(detectIrrelevantRole("מנהל פרויקטים")).toBeTruthy()
    expect(detectIrrelevantRole("מנהל איזור ביצוע")).toBeTruthy()
    expect(detectIrrelevantRole("חשבת ראשית")).toBeTruthy()
    expect(detectIrrelevantRole("מנהל רכש")).toBeTruthy()

    expect(
      evaluateLeadRelevance({
        name: "דוניץ אלעד – ולדימיר ניידה - מנהל פרויקט",
        email: "vladimir@donitz.co.il",
      }).relevant
    ).toBe(false)
    expect(
      evaluateLeadRelevance({
        name: "ישראל ישראלי - מנהל איזור ביצוע",
        email: "israel@company.co.il",
      }).relevant
    ).toBe(false)
    expect(
      evaluateLeadRelevance({
        name: "דנה כהן - חשבת ראשית",
        email: "dana@company.co.il",
      }).relevant
    ).toBe(false)
    expect(
      evaluateLeadRelevance({
        name: "יוסי לוי - מנהל רכש",
        email: "yossi@company.co.il",
      }).relevant
    ).toBe(false)
  })

  it("חוסם בנייה, נדל״ן והנדסה אזרחית תמיד — גם אם איש הקשר הוא HR", () => {
    expect(detectExcludedSector({ jobType: "בנייה ונדל״ן" })).toBeTruthy()
    expect(detectExcludedSector({ notes: "civil engineering projects" })).toBeTruthy()
    expect(detectExcludedSector({ name: "Iform Construction" })).toBeTruthy()
    expect(detectExcludedSector({ name: 'נת"ע' })).toBeTruthy()

    expect(
      evaluateLeadRelevance({
        name: "מנהלת משאבי אנוש - Iform Construction",
        email: "hr@iform.co.il",
        jobType: "בנייה ונדל״ן",
      }).relevant
    ).toBe(false)
    expect(
      evaluateLeadRelevance({
        name: 'נת"ע - מנהלת גיוס',
        email: "hr@nta.co.il",
      }).relevant
    ).toBe(false)
    expect(
      evaluateLeadRelevance({
        name: "HR Manager",
        email: "hr@civil-il.co.il",
        notes: "civil engineering",
      }).relevant
    ).toBe(false)
  })

  it("חוסם Mobileye, הייטק ופיננסים אבל מתיר Mishloha (משלוחים/נהגים) גם תחת הייטק", () => {
    expect(
      evaluateLeadRelevance({
        name: "Mobileye",
        email: "contact@mobileye.com",
        jobType: "הייטק וטכנולוגיה",
      }).relevant
    ).toBe(false)
    expect(
      evaluateLeadRelevance({
        name: "Tech Corp",
        email: "hr@techcorp.co.il",
        jobType: "הייטק וטכנולוגיה",
      }).relevant
    ).toBe(false)
    expect(
      evaluateLeadRelevance({
        name: "ביטוח ישיר בע״מ",
        email: "hr@fin-corp.co.il",
        jobType: "פיננסים וביטוח",
      }).relevant
    ).toBe(false)

    const mishloha = evaluateLeadRelevance({
      name: "Mishloha",
      email: "hr@mishloha.co.il",
      jobType: "הייטק וטכנולוגיה",
    })
    expect(mishloha.relevant).toBe(true)
    expect(mishloha.targetDomain).toBe("field_drivers")
    expect(mishloha.priority).toBe(5)
  })

  it("מאשר אנשי HR/גיוס בתחומי לוגיסטיקה, מכירות, שירות לקוחות ונהגי שטח", () => {
    expect(isHrOrRecruitmentContact({ name: "HR Manager" })).toBe(true)
    expect(isHrOrRecruitmentContact({ name: "מנהלת גיוס" })).toBe(true)
    expect(isHrOrRecruitmentContact({ name: "משאבי אנוש" })).toBe(true)
    expect(isHrOrRecruitmentContact({ email: "hr@logistics-il.co.il" })).toBe(true)

    const logisticsHr = evaluateLeadRelevance({
      name: "אופק לוגיסטיקה - מנהלת גיוס",
      email: "giyus@ofek.co.il",
      jobType: "לוגיסטיקה ושילוח",
    })
    expect(logisticsHr).toMatchObject({ relevant: true, isHr: true, targetDomain: "logistics", priority: 15 })

    const salesHr = evaluateLeadRelevance({
      name: "רשת קמעונאות - HR Manager",
      email: "hr@retail-il.co.il",
      jobType: "שירות לקוחות",
    })
    expect(salesHr).toMatchObject({ relevant: true, isHr: true, targetDomain: "sales_cs", priority: 25 })
  })

  it("מתעדף נהגי שטח + HR מעל נהגי שטח, מעל לוגיסטיקה, מעל מכירות/שירות, ומעל כללי", () => {
    expect(detectTargetDomain({ jobType: "רכב ותחבורה" })).toEqual({ domain: "field_drivers", priority: 1 })
    expect(detectTargetDomain({ name: "הובלות הדרום - נהגי שטח" })).toEqual({ domain: "field_drivers", priority: 1 })
    expect(detectTargetDomain({ jobType: "לוגיסטיקה ושילוח" })).toEqual({ domain: "logistics", priority: 2 })
    expect(detectTargetDomain({ jobType: "מכירות וקמעונאות" })).toEqual({ domain: "sales_cs", priority: 3 })

    const driversHr = evaluateLeadRelevance({
      name: "הובלות המרכז - מנהלת גיוס",
      email: "hr@center-trans.co.il",
      jobType: "רכב ותחבורה",
    })
    const drivers = evaluateLeadRelevance({
      name: "הובלות המרכז",
      email: "office@center-trans.co.il",
      jobType: "רכב ותחבורה",
    })
    const logisticsHr = evaluateLeadRelevance({
      name: "מרלו״ג אשדוד - משאבי אנוש",
      email: "hr@ashdod-log.co.il",
      jobType: "לוגיסטיקה ושילוח",
    })
    const logistics = evaluateLeadRelevance({
      name: "מרלו״ג אשדוד",
      email: "info@ashdod-log.co.il",
      jobType: "לוגיסטיקה ושילוח",
    })
    const salesCs = evaluateLeadRelevance({
      name: "מוקד שירות לקוחות",
      email: "info@cs-il.co.il",
      jobType: "שירות לקוחות",
    })
    const generalHr = evaluateLeadRelevance({
      name: "מפעל כללי - מנהלת משאבי אנוש",
      email: "hr@general-il.co.il",
    })
    const general = evaluateLeadRelevance({
      name: "מפעל כללי בע״מ",
      email: "info@general-il.co.il",
    })

    expect(driversHr.priority).toBe(5)
    expect(drivers.priority).toBe(10)
    expect(logisticsHr.priority).toBe(15)
    expect(logistics.priority).toBe(20)
    expect(salesCs.priority).toBe(30)
    expect(generalHr.priority).toBe(45)
    expect(general.priority).toBe(50)
    expect(general.relevant).toBe(true)
    expect(driversHr.priority).toBeLessThan(drivers.priority)
    expect(drivers.priority).toBeLessThan(logisticsHr.priority)
    expect(logisticsHr.priority).toBeLessThan(logistics.priority)
    expect(logistics.priority).toBeLessThan(salesCs.priority)
    expect(salesCs.priority).toBeLessThan(generalHr.priority)
    expect(generalHr.priority).toBeLessThan(general.priority)
  })
})
