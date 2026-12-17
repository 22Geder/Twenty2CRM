import { describe, expect, it } from "vitest"
import {
  buildClientOutreachEmailBody,
  buildClientOutreachEmailHtml,
  buildClientOutreachEmailSubject,
} from "../client-outreach"
import { emailOutreachPriority, evaluateLeadRelevance } from "../client-lead-filter"
import {
  computeWorkBreakSchedule,
  getIsraelParts,
  isIsraelWorkDay,
  israelWallTimeToDate,
  normalizeEmailQueueTargets,
  startOfIsraelDay,
} from "../client-email-outreach-queue"

// הזמנים מוגדרים ב-UTC מפורש ונבדקים בשעון ישראל, כך שהבדיקות עוברות בכל אזור זמן
// של המכונה שמריצה אותן (שרת הפרודקשן רץ ב-UTC).
// 15.6.2026 הוא שעון קיץ בישראל (UTC+3): 08:00 בישראל = 05:00 UTC.
const DAY1_8AM = new Date("2026-06-15T05:00:00Z")
const NO_CAP = { dailyLimit: 1000 }

const il = (d: Date) => {
  const p = getIsraelParts(d)
  return { day: p.day, hour: p.hour, minute: p.minute, total: p.hour * 60 + p.minute }
}

describe("שעון ישראל", () => {
  it("ממיר שעה בישראל לרגע הנכון בקיץ (UTC+3) ובחורף (UTC+2)", () => {
    expect(israelWallTimeToDate(2026, 6, 15, 8).toISOString()).toBe("2026-06-15T05:00:00.000Z")
    expect(israelWallTimeToDate(2026, 12, 1, 8).toISOString()).toBe("2026-12-01T06:00:00.000Z")
  })

  it("מחשב חצות ישראל גם כשב-UTC זה עדיין היום הקודם", () => {
    // 22:30 UTC ב-30.11 = 00:30 ב-1.12 בישראל
    expect(startOfIsraelDay(new Date("2026-11-30T22:30:00Z")).toISOString()).toBe("2026-11-30T22:00:00.000Z")
  })

  it("מתזמן 08:00 שעון ישראל גם בחורף, לא 08:00 UTC", () => {
    const times = computeWorkBreakSchedule(1, new Date("2026-12-01T01:00:00Z"))
    expect(times[0].toISOString()).toBe("2026-12-01T06:00:00.000Z")
  })
})

describe("computeWorkBreakSchedule", () => {
  const FIXED_4M = { minIntervalMinutes: 4, maxIntervalMinutes: 4 }

  it("שולח במרווח קבוע של 4 דקות כשמבקשים מרווח קבוע בתחילת חלון העבודה", () => {
    const times = computeWorkBreakSchedule(5, DAY1_8AM, FIXED_4M)
    expect(times.map((t) => il(t).total)).toEqual([8 * 60, 8 * 60 + 4, 8 * 60 + 8, 8 * 60 + 12, 8 * 60 + 16])
  })

  it("כברירת מחדל מפזר זמנים במרווח אנושי משתנה של 3-5 דקות", () => {
    const times = computeWorkBreakSchedule(15, DAY1_8AM)
    expect(times).toHaveLength(15)
    for (let i = 1; i < times.length; i++) {
      const gapMin = (times[i].getTime() - times[i - 1].getTime()) / 60000
      expect(gapMin).toBeGreaterThanOrEqual(3)
      expect(gapMin).toBeLessThanOrEqual(5)
    }
  })

  it("קופץ לחלון העבודה הבא (אחרי הפסקה) כשחלון נוכחי מתמלא", () => {
    // חלון 1 (08:00-09:30) מכיל בדיוק 23 זמנים במרווח 4 דק' -> הפריט ה-24 בחלון 2 (10:30)
    const times = computeWorkBreakSchedule(24, DAY1_8AM, FIXED_4M)
    expect(times).toHaveLength(24)
    expect(il(times[23])).toMatchObject({ hour: 10, minute: 30 })
  })

  it("מעגל קדימה לרשת 4 הדקות הקרובה כש-startAt באמצע חלון עבודה", () => {
    const times = computeWorkBreakSchedule(1, new Date("2026-06-15T05:45:00Z"), FIXED_4M) // 08:45 בישראל
    expect(il(times[0])).toMatchObject({ hour: 8, minute: 48 })
  })

  it("מדלג לחלון העבודה הבא כש-startAt נמצא בתוך הפסקה", () => {
    const times = computeWorkBreakSchedule(1, new Date("2026-06-15T07:00:00Z"), FIXED_4M) // 10:00 בישראל
    expect(il(times[0])).toMatchObject({ hour: 10, minute: 30 })
  })

  it("בלי תקרה יומית: 107 ביום ואז ממשיך למחרת ב-08:00", () => {
    const times = computeWorkBreakSchedule(110, DAY1_8AM, { ...NO_CAP, ...FIXED_4M })
    expect(times).toHaveLength(110)
    for (let i = 0; i < 107; i++) expect(il(times[i]).day).toBe(15)
    expect(il(times[107])).toMatchObject({ day: 16, hour: 8, minute: 0 })
    expect(il(times[108])).toMatchObject({ day: 16, hour: 8, minute: 4 })
  })

  it("לא שולח אף פעם אחרי 19:00", () => {
    const times = computeWorkBreakSchedule(200, DAY1_8AM, NO_CAP)
    for (const t of times) expect(il(t).total).toBeLessThan(19 * 60)
  })

  it("תקרה יומית של 90 כברירת מחדל: ה-91 עובר למחרת", () => {
    const times = computeWorkBreakSchedule(200, DAY1_8AM)
    const perDay = new Map<number, number>()
    for (const t of times) perDay.set(il(t).day, (perDay.get(il(t).day) || 0) + 1)
    expect([...perDay.entries()]).toEqual([[15, 90], [16, 90], [17, 20]])
    expect(il(times[90])).toMatchObject({ day: 16, hour: 8, minute: 0 })
  })

  it("מתחשב במה שכבר נשלח או מתוזמן היום (usedOnFirstDay)", () => {
    const times = computeWorkBreakSchedule(15, DAY1_8AM, { usedOnFirstDay: 80 })
    expect(times.filter((t) => il(t).day === 15)).toHaveLength(10)
    expect(times.filter((t) => il(t).day === 16)).toHaveLength(5)
  })

  it("אם התקרה של היום כבר מלאה, מתחיל רק מחר", () => {
    const times = computeWorkBreakSchedule(2, DAY1_8AM, { usedOnFirstDay: 90 })
    expect(il(times[0])).toMatchObject({ day: 16, hour: 8, minute: 0 })
  })

  it("עובר נכון מסוף חודש לחודש הבא", () => {
    const times = computeWorkBreakSchedule(91, new Date("2026-06-30T05:00:00Z"))
    const p = getIsraelParts(times[90])
    expect([p.month, p.day, p.hour]).toEqual([7, 1, 8])
  })

  it("מדלג על שישי ושבת: מה שלא נכנס ביום חמישי ממשיך ביום ראשון", () => {
    // 18.6.2026 הוא יום חמישי; 21.6.2026 הוא יום ראשון
    const times = computeWorkBreakSchedule(91, new Date("2026-06-18T05:00:00Z"))
    expect(il(times[89]).day).toBe(18)
    expect(il(times[90])).toMatchObject({ day: 21, hour: 8, minute: 0 })
  })

  it("רשימה שמוזנת בשבת מתחילה ביום ראשון בבוקר", () => {
    const times = computeWorkBreakSchedule(1, new Date("2026-06-20T09:00:00Z")) // שבת 12:00 בישראל
    expect(il(times[0])).toMatchObject({ day: 21, hour: 8, minute: 0 })
  })

  it("isIsraelWorkDay: א'-ה' כן, שישי ושבת לא", () => {
    expect(isIsraelWorkDay(new Date("2026-06-18T09:00:00Z"))).toBe(true) // חמישי
    expect(isIsraelWorkDay(new Date("2026-06-19T09:00:00Z"))).toBe(false) // שישי
    expect(isIsraelWorkDay(new Date("2026-06-20T09:00:00Z"))).toBe(false) // שבת
    expect(isIsraelWorkDay(new Date("2026-06-21T09:00:00Z"))).toBe(true) // ראשון
    // מוצאי שבת 23:30 UTC = כבר יום ראשון 02:30 בישראל
    expect(isIsraelWorkDay(new Date("2026-06-20T23:30:00Z"))).toBe(true)
  })

  it("מחזיר מערך ריק עבור count<=0", () => {
    expect(computeWorkBreakSchedule(0, DAY1_8AM)).toEqual([])
    expect(computeWorkBreakSchedule(-3, DAY1_8AM)).toEqual([])
  })
})

describe("normalizeEmailQueueTargets", () => {
  it("מסנן מיילים לא תקינים ומנרמל לאותיות קטנות", () => {
    const result = normalizeEmailQueueTargets([
      { name: "חברה א", value: "HR@Example.com" },
      { name: null, value: "not-an-email" },
      { name: "חברה ב", value: "hr2@example.com" },
    ])
    expect(result).toEqual([
      { name: "חברה א", email: "hr@example.com" },
      { name: "חברה ב", email: "hr2@example.com" },
    ])
  })

  it("מסיר כפילויות מייל (case-insensitive)", () => {
    const result = normalizeEmailQueueTargets([
      { name: "א", value: "hr@example.com" },
      { name: "ב", value: "HR@EXAMPLE.COM" },
    ])
    expect(result).toHaveLength(1)
    expect(result[0].email).toBe("hr@example.com")
  })
})

describe("נוסח ונושא המייל ללקוחות", () => {
  it("כולל את שם השולח דור, פרטי קשר מלאים וכותרת נושא מתאימה", () => {
    const subject = buildClientOutreachEmailSubject()
    const body = buildClientOutreachEmailBody()
    expect(subject).toContain("22JOBS")
    expect(subject).toContain("שיתוף פעולה")
    expect(body).toContain("כאן דור מצוות 22JOBS")
    expect(body).toContain("מנהל קשרי לקוחות - 0505229520")
    expect(body).toContain("משרדים - 08-610-22-22")
    expect(body).toContain("סניף ראשי - הבנאים 3 אשדוד")
  })

  it("HTML המייל כולל לוגו 22JOBS, חתימה עסקית בלי כפילות ומגן מפני HTML", () => {
    const html = buildClientOutreachEmailHtml(buildClientOutreachEmailBody() + "\n<script>alert(1)</script>", {
      baseUrl: "https://crm.example",
    })
    expect(html).toContain('src="https://crm.example/logo-22jobs-clean.png"')
    expect(html).toContain('alt="22JOBS"')
    expect(html).toContain('href="tel:0505229520"')
    expect(html).toContain('href="tel:086102222"')
    expect(html).toContain("הבנאים 3, אשדוד")
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")

    // בדיקה שהחתימה מופיעה פעם אחת בלבד ככרטיס חתימה מסודר
    const cleanHtml = buildClientOutreachEmailHtml(buildClientOutreachEmailBody(), {
      baseUrl: "https://crm.example",
    })
    expect(cleanHtml.match(/050-522-9520/g)?.length).toBe(1)
  })
})

describe("תעדוף אנשי HR וגיוס עובדים במיילים", () => {
  it("כל איש HR / גיוס מקבל עדיפות על פני ליד ללא HR", () => {
    const generalHr = evaluateLeadRelevance({ name: "מנהלת משאבי אנוש – תנובה", email: "jobs@tnuva.co.il" })
    const orgRecruitment = evaluateLeadRelevance({ name: "רכזת גיוס עובדים – שופרסל", email: "dana@shufersal.co.il" })
    const driversNoHr = evaluateLeadRelevance({ name: "חברת הובלות – שמעון", jobType: "נהגי שטח", email: "office@movers.co.il" })
    const logisticsNoHr = evaluateLeadRelevance({ name: "מחסני המרכז – דוד", jobType: "לוגיסטיקה", email: "info@warehouse.co.il" })

    expect(generalHr.isHr).toBe(true)
    expect(orgRecruitment.isHr).toBe(true)
    expect(driversNoHr.isHr).toBe(false)
    expect(emailOutreachPriority(generalHr)).toBeLessThan(emailOutreachPriority(driversNoHr))
    expect(emailOutreachPriority(orgRecruitment)).toBeLessThan(emailOutreachPriority(logisticsNoHr))
  })
})
