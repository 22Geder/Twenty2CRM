import { describe, expect, it } from "vitest"
import { computeWorkBreakSchedule, normalizeEmailQueueTargets } from "../client-email-outreach-queue"

// כל הבדיקות משתמשות ב-new Date(year, month, day, h, m) (רכיבים מקומיים מפורשים)
// כדי להימנע מעמימות אזור-זמן בפענוח מחרוזות תאריך.
const DAY1_8AM = new Date(2026, 5, 15, 8, 0, 0) // יום שני 15.6.2026, 08:00

describe("computeWorkBreakSchedule", () => {
  it("שולח במרווח קבוע של 4 דקות כשמתחילים בדיוק בתחילת חלון העבודה", () => {
    const times = computeWorkBreakSchedule(5, DAY1_8AM)
    const minutes = times.map((t) => t.getHours() * 60 + t.getMinutes())
    expect(minutes).toEqual([8 * 60, 8 * 60 + 4, 8 * 60 + 8, 8 * 60 + 12, 8 * 60 + 16])
  })

  it("קופץ לחלון העבודה הבא (אחרי הפסקה) כשחלון נוכחי מתמלא", () => {
    // חלון 1 (08:00-09:30) מכיל בדיוק 23 זמנים (0..88 דק' בקפיצות של 4) -> הפריט ה-24 בחלון 2 (10:30+)
    const times = computeWorkBreakSchedule(24, DAY1_8AM)
    expect(times).toHaveLength(24)
    const last = times[23]
    expect(last.getHours()).toBe(10)
    expect(last.getMinutes()).toBe(30)
  })

  it("מעגל קדימה לרשת 4 הדקות הקרובה כש-startAt באמצע חלון עבודה", () => {
    const startAt = new Date(2026, 5, 15, 8, 45, 0) // 08:45, בתוך חלון 08:00-09:30
    const times = computeWorkBreakSchedule(1, startAt)
    expect(times[0].getHours()).toBe(8)
    expect(times[0].getMinutes()).toBe(48) // 08:00 + 12*4 דק' = 08:48 (העיגול הקרוב הבא אחרי 08:45)
  })

  it("מדלג לחלון העבודה הבא כש-startAt נמצא בתוך הפסקה", () => {
    const startAt = new Date(2026, 5, 15, 10, 0, 0) // 10:00, בתוך ההפסקה 09:30-10:30
    const times = computeWorkBreakSchedule(1, startAt)
    expect(times[0].getHours()).toBe(10)
    expect(times[0].getMinutes()).toBe(30)
  })

  it("ממשיך למחרת אם היום לא מספיק (קיבולת יומית = 107 עם ברירות המחדל)", () => {
    const times = computeWorkBreakSchedule(110, DAY1_8AM)
    expect(times).toHaveLength(110)

    // כל 107 הראשונים צריכים להיות באותו יום קלנדרי (15.6):
    // 4 חלונות עבודה מלאים של 90 דק' (23 זמנים כל אחד) + חלון אחרון מקוצר של 60 דק' (15 זמנים) = 107
    for (let i = 0; i < 107; i++) {
      expect(times[i].getDate()).toBe(15)
    }

    // הפריט ה-108 (אינדקס 107) עובר ליום הבא (16.6), בתחילת חלון העבודה 08:00
    expect(times[107].getDate()).toBe(16)
    expect(times[107].getHours()).toBe(8)
    expect(times[107].getMinutes()).toBe(0)

    expect(times[108].getDate()).toBe(16)
    expect(times[108].getHours()).toBe(8)
    expect(times[108].getMinutes()).toBe(4)
  })

  it("חותך את חלון העבודה האחרון לגבול שעת הסיום היומית (19:00)", () => {
    // חלון 5 אמור להיות 18:00-19:00 בלבד (לא 18:00-19:30) - בודקים שאין זמן אחרי 19:00
    const times = computeWorkBreakSchedule(200, DAY1_8AM)
    const day1Times = times.filter((t) => t.getDate() === 15)
    for (const t of day1Times) {
      const totalMinutes = t.getHours() * 60 + t.getMinutes()
      expect(totalMinutes).toBeLessThan(19 * 60)
    }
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
