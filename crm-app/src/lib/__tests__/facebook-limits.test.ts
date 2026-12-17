import { describe, it, expect } from "vitest"
import { planBatchSchedules, planMultiPostBatches, MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, BATCHES_PER_DAY, BATCH_STAGGER_MINUTES, DEFAULT_DELAY_MIN_SECONDS, DEFAULT_DELAY_MAX_SECONDS, CONTINUOUS_PUBLISH_MINUTES, REST_BREAK_MINUTES, PUBLISH_WINDOW_START_HOUR, PUBLISH_WINDOW_START_MINUTE, PUBLISH_WINDOW_END_HOUR, PUBLISH_WINDOW_END_MINUTE, PUBLISH_WINDOW_LABEL, BATCH_JITTER_MAX_MINUTES, START_JITTER_MIN_SECONDS, START_JITTER_MAX_SECONDS, noBatchJitter, dailyLimitForDate, DAILY_LIMIT_SPREAD, isWithinPublishWindow, nextPublishWindowStart, clampDailyLimit, clampGroupsPerRun, clampDelaySeconds, describeBatchPlan, autopilotNextSlotAt, AUTOPILOT_MIN_GAP_MINUTES, AUTOPILOT_MAX_GAP_MINUTES } from "../facebook-limits"
import { getIsraelParts } from "../israel-time"
import { detectGroupCategory } from "../facebook-group-category"

const ids = (n: number) => Array.from({ length: n }, (_, i) => `g${i}`)

describe("חלון פרסום 07:30-22:30 שעון ישראל (הגדרת הלקוח 09.12.2026)", () => {
  it("קבועים", () => {
    expect(PUBLISH_WINDOW_START_HOUR).toBe(7)
    expect(PUBLISH_WINDOW_START_MINUTE).toBe(30)
    expect(PUBLISH_WINDOW_END_HOUR).toBe(22)
    expect(PUBLISH_WINDOW_END_MINUTE).toBe(30)
    expect(PUBLISH_WINDOW_LABEL).toBe("07:30-22:30")
  })
  it("בתוך החלון: 07:30, 13:30, 22:29 (חורף, UTC+2)", () => {
    expect(isWithinPublishWindow(new Date("2026-12-03T05:30:00Z"))).toBe(true) // 07:30
    expect(isWithinPublishWindow(new Date("2026-12-03T11:30:00Z"))).toBe(true) // 13:30
    expect(isWithinPublishWindow(new Date("2026-12-03T20:29:00Z"))).toBe(true) // 22:29
  })
  it("מחוץ לחלון: 22:30, 02:00, 07:29", () => {
    expect(isWithinPublishWindow(new Date("2026-12-03T20:30:00Z"))).toBe(false) // 22:30
    expect(isWithinPublishWindow(new Date("2026-12-03T00:00:00Z"))).toBe(false) // 02:00
    expect(isWithinPublishWindow(new Date("2026-12-03T05:29:00Z"))).toBe(false) // 07:29
  })
  it("שעון קיץ (UTC+3): 07:15 מחוץ, 07:45 בפנים", () => {
    expect(isWithinPublishWindow(new Date("2026-07-01T04:15:00Z"))).toBe(false)
    expect(isWithinPublishWindow(new Date("2026-07-01T04:45:00Z"))).toBe(true)
  })
  it("nextPublishWindowStart: בלילה אחרי 22:30 → 07:30 מחר; לפנות בוקר → 07:30 היום; בתוך החלון → עכשיו", () => {
    const night = new Date("2026-12-03T21:00:00Z") // 23:00 ישראל
    const n1 = getIsraelParts(nextPublishWindowStart(night))
    expect([n1.day, n1.hour, n1.minute]).toEqual([4, 7, 30])
    const early = new Date("2026-12-04T01:00:00Z") // 03:00 ישראל
    const n2 = getIsraelParts(nextPublishWindowStart(early))
    expect([n2.day, n2.hour, n2.minute]).toEqual([4, 7, 30])
    const noon = new Date("2026-12-04T10:00:00Z")
    expect(nextPublishWindowStart(noon)).toBe(noon)
  })
})

describe("קצב איטי נגד זיהוי ספאם (הגדרת הלקוח 09.12.2026)", () => {
  it("90-180 שניות בין קבוצות, 15 דקות רצוף ואז 5 דקות הפסקה", () => {
    expect(DEFAULT_DELAY_MIN_SECONDS).toBe(90)
    expect(DEFAULT_DELAY_MAX_SECONDS).toBe(180)
    expect(CONTINUOUS_PUBLISH_MINUTES).toBe(15)
    expect(REST_BREAK_MINUTES).toBe(5)
  })

  it("לעולם לא 10 קבוצות ב-10 דקות: 5 קבוצות לפוסט, ובאצ' שלם לוקח יותר מ-10 דקות", () => {
    expect(MAX_GROUPS_PER_POST).toBe(5)
    // delays בין 5 קבוצות (4 מרווחים במינימום 90 ש') = לפחות 6 דקות עוד לפני זמן הפרסום עצמו
    expect((MAX_GROUPS_PER_POST - 1) * DEFAULT_DELAY_MIN_SECONDS).toBeGreaterThanOrEqual(6 * 60)
  })

  it("ההגדרות לא יכולות להוריד את ההשהיה מתחת לרצפה (ערכים ישנים כמו 25-35 מוחמרים)", () => {
    expect(clampDelaySeconds(25, 35)).toEqual({ min: DEFAULT_DELAY_MIN_SECONDS, max: DEFAULT_DELAY_MAX_SECONDS })
    expect(clampDelaySeconds(undefined, undefined)).toEqual({ min: DEFAULT_DELAY_MIN_SECONDS, max: DEFAULT_DELAY_MAX_SECONDS })
    expect(clampDelaySeconds(120, 240)).toEqual({ min: 120, max: 240 })
    expect(clampDelaySeconds(200, 100)).toEqual({ min: 200, max: 200 }) // max לא יורד מתחת ל-min
  })

  it("מרווח הבאצ'ים מכסה סבב פרסום מלא + הפסקה, ומפזר את היום", () => {
    expect(BATCH_STAGGER_MINUTES).toBeGreaterThanOrEqual(CONTINUOUS_PUBLISH_MINUTES + REST_BREAK_MINUTES)
    expect(BATCHES_PER_DAY * MAX_GROUPS_PER_POST).toBeLessThanOrEqual(MAX_POSTS_PER_DAY)
    // כל הבאצ'ים של יום (8) נכנסים בתוך חלון הפרסום של 15 שעות
    expect((BATCHES_PER_DAY - 1) * BATCH_STAGGER_MINUTES + BATCH_JITTER_MAX_MINUTES).toBeLessThanOrEqual(15 * 60)
  })
})

describe("planBatchSchedules", () => {
  it("לא מפצל כשיש עד 5 קבוצות", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(MAX_GROUPS_PER_POST), start)
    expect(batches).toHaveLength(1)
    expect(batches[0].groupIds).toHaveLength(MAX_GROUPS_PER_POST)
    expect(batches[0].nextRunAt.getTime()).toBe(start.getTime()) // הבאצ' הראשון תמיד בזמן שנקבע
  })

  it("מפצל ל-5 קבוצות לפוסט ומפזר במרווחים קבועים (בלי היסט)", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(13), start, undefined, noBatchJitter)
    expect(batches).toHaveLength(3)
    expect(batches.map((b) => b.groupIds.length)).toEqual([5, 5, 3])
    expect(batches[1].nextRunAt.getTime() - start.getTime()).toBe(BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(batches.every((b) => b.groupIds.length <= MAX_GROUPS_PER_POST)).toBe(true)
  })

  it("שעות אקראיות: היסט אקראי של עד 40 דקות לכל באצ' מלבד הראשון", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(30), start)
    const offsets = batches.slice(1).map((b, i) => b.nextRunAt.getTime() - start.getTime() - (i + 1) * BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(offsets.every((o) => o >= 0 && o < BATCH_JITTER_MAX_MINUTES * 60 * 1000)).toBe(true)
    expect(offsets.some((o) => o % (60 * 1000) !== 0)).toBe(true) // לא על דקה עגולה
    expect(BATCH_JITTER_MAX_MINUTES).toBeLessThan(BATCH_STAGGER_MINUTES) // הסדר בין הבאצ'ים נשמר
    expect(START_JITTER_MIN_SECONDS).toBeGreaterThan(0)
    expect(START_JITTER_MAX_SECONDS).toBeGreaterThan(START_JITTER_MIN_SECONDS)
  })

  it("לא חורג מ-40 פרסומים ביום - באצ'ים עודפים נדחים ליום הבא", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(MAX_POSTS_PER_DAY + 10), start, undefined, noBatchJitter)
    const perDay = new Map<number, number>()
    for (const b of batches) perDay.set(b.dayIndex, (perDay.get(b.dayIndex) ?? 0) + b.groupIds.length)
    expect(MAX_POSTS_PER_DAY).toBe(40)
    expect(perDay.get(0)).toBe(MAX_POSTS_PER_DAY)
    expect(perDay.get(1)).toBe(10)
    expect([...perDay.values()].every((n) => n <= MAX_POSTS_PER_DAY)).toBe(true)
    expect(batches.filter((b) => b.dayIndex === 0)).toHaveLength(BATCHES_PER_DAY)
    const firstTomorrow = batches.find((b) => b.dayIndex === 1)!
    expect(firstTomorrow.nextRunAt.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000)
  })

  it("מתחשב במכסה שכבר נוצלה היום", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(15), start, 7) // נותרו 7 → רק באצ' אחד מלא היום
    expect(batches[0].dayIndex).toBe(0)
    expect(batches[1].dayIndex).toBe(1)
    expect(batches[2].dayIndex).toBe(1)
  })

  it("מסיר כפילויות ומחזיר ריק לקלט ריק", () => {
    expect(planBatchSchedules([], new Date())).toEqual([])
    expect(planBatchSchedules(["a", "a", "b"], new Date())[0].groupIds).toEqual(["a", "b"])
  })

  it("תיאור קריא", () => {
    expect(describeBatchPlan(planBatchSchedules(ids(5), new Date()))).toContain("5 קבוצות")
    expect(describeBatchPlan(planBatchSchedules(ids(10), new Date()))).toContain("2 פוסטים")
  })
})

describe("clamps", () => {
  it("מהדק לתקרה הקשיחה", () => {
    expect(clampDailyLimit(500)).toBe(MAX_POSTS_PER_DAY)
    expect(clampDailyLimit(35)).toBe(35)
    expect(clampDailyLimit(undefined)).toBe(MAX_POSTS_PER_DAY)
    expect(clampGroupsPerRun(100)).toBe(MAX_GROUPS_PER_POST)
    expect(clampGroupsPerRun(3)).toBe(3)
  })
})

describe("detectGroupCategory", () => {
  it("מזהה תחומים נפוצים משם קבוצה", () => {
    expect(detectGroupCategory("דרושים אנשי מכירות - מרכז")).toBe("SALES")
    expect(detectGroupCategory("נהגים דרושים - הובלות")).toBe("DRIVERS")
    expect(detectGroupCategory("עבודה במחסן ולוגיסטיקה אשדוד")).toBe("LOGISTICS")
    expect(detectGroupCategory("דרושים מטפלים סיעוד")).toBe("CAREGIVING")
    expect(detectGroupCategory("מאבטחים דרושים")).toBe("SECURITY")
    expect(detectGroupCategory("Hi-Tech Jobs Israel")).toBe("HITECH")
    expect(detectGroupCategory("מלצרים וטבחים דרושים")).toBe("HOSPITALITY")
  })

  it("מחזיר GENERAL כשלא זוהה תחום - לא מנחש", () => {
    expect(detectGroupCategory("דרושים חיפה והסביבה")).toBe("GENERAL")
    expect(detectGroupCategory("")).toBe("GENERAL")
    expect(detectGroupCategory(null)).toBe("GENERAL")
  })
})

describe("planMultiPostBatches", () => {
  it("10 משרות × 5 קבוצות - 8 היום, 2 מחר (תקרה גלובלית של 40/יום)", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const posts = Array.from({ length: BATCHES_PER_DAY + 2 }, (_, i) => ({ postId: `p${i}`, groupIds: ids(MAX_GROUPS_PER_POST) }))
    const batches = planMultiPostBatches(posts, start, undefined, noBatchJitter)
    expect(batches).toHaveLength(BATCHES_PER_DAY + 2)
    expect(batches.filter((b) => b.dayIndex === 0)).toHaveLength(BATCHES_PER_DAY)
    expect(batches.filter((b) => b.dayIndex === 1)).toHaveLength(2)
    expect(batches[0].postId).toBe("p0")
    expect(batches[BATCHES_PER_DAY + 1].postId).toBe(`p${BATCHES_PER_DAY + 1}`)
    expect(batches[1].nextRunAt.getTime() - batches[0].nextRunAt.getTime()).toBe(BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(batches[BATCHES_PER_DAY].nextRunAt.getTime()).toBe(start.getTime() + 24 * 60 * 60 * 1000)
  })

  it("פוסט עם 13 קבוצות מתפצל ל-3 באצ'ים באותו postId", () => {
    const batches = planMultiPostBatches([{ postId: "a", groupIds: ids(13) }, { postId: "b", groupIds: ids(3) }], new Date("2026-01-05T08:00:00Z"))
    expect(batches.map((b) => b.postId)).toEqual(["a", "a", "a", "b"])
    expect(batches.map((b) => b.groupIds.length)).toEqual([5, 5, 3, 3])
  })

  it("מכבד remainingToday - כשנותרו 10 פרסומים היום רק 2 באצ'ים נכנסים היום", () => {
    const posts = Array.from({ length: 4 }, (_, i) => ({ postId: `p${i}`, groupIds: ids(5) }))
    const batches = planMultiPostBatches(posts, new Date("2026-01-05T08:00:00Z"), 10)
    expect(batches.map((b) => b.dayIndex)).toEqual([0, 0, 1, 1])
  })

  it("רשימה ריקה / פוסטים בלי קבוצות", () => {
    expect(planMultiPostBatches([], new Date())).toEqual([])
    expect(planMultiPostBatches([{ postId: "x", groupIds: [] }], new Date())).toEqual([])
  })
})

describe("dailyLimitForDate - יעד יומי משתנה ולא עגול (הגדרת הלקוח 07.12.2026)", () => {
  const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 11, 1 + i, 10)))
  const targets = days.map((d) => dailyLimitForDate(d))

  it("לעולם לא מעל התקרה ולא רחוק ממנה", () => {
    expect(targets.every((n) => n <= MAX_POSTS_PER_DAY && n >= MAX_POSTS_PER_DAY - DAILY_LIMIT_SPREAD - 1)).toBe(true)
  })

  it("אף פעם לא מספר עגול, ויש גם ימים זוגיים וגם אי-זוגיים", () => {
    expect(targets.every((n) => n % 10 !== 0)).toBe(true)
    expect(targets.some((n) => n % 2 === 0)).toBe(true)
    expect(targets.some((n) => n % 2 === 1)).toBe(true)
    expect(new Set(targets).size).toBeGreaterThan(4) // לא אותו מספר כל יום (טווח 33-39)
  })

  it("יציב לאורך אותו יום (שעון ישראל) ומכבד תקרה נמוכה יותר מההגדרות", () => {
    expect(dailyLimitForDate(new Date("2026-12-08T05:00:00Z"))).toBe(dailyLimitForDate(new Date("2026-12-08T19:30:00Z")))
    expect(days.every((d) => dailyLimitForDate(d, 60) <= 60)).toBe(true)
    expect(days.every((d) => dailyLimitForDate(d, 999) <= MAX_POSTS_PER_DAY)).toBe(true)
  })
})

describe("זנב מכסה יומית + פיזור אקראי 07:30-22:30 (מניעת פקק תור ושריפת מכסה בבוקר)", () => {
  it("כשנותרו 1-4 פרסומים היום: מתיר באצ' אחד היום (לא דוחה ב-24 שעות למחר)", () => {
    const start = new Date("2026-01-05T14:00:00Z")
    expect(planBatchSchedules(ids(5), start, 3, noBatchJitter)[0].dayIndex).toBe(0)
    expect(planMultiPostBatches([{ postId: "p1", groupIds: ids(5) }, { postId: "p2", groupIds: ids(5) }], start, 3, noBatchJitter).map((b) => b.dayIndex)).toEqual([0, 1])
    expect(planMultiPostBatches([{ postId: "p1", groupIds: ids(5) }], start, 0, noBatchJitter)[0].dayIndex).toBe(1)
  })

  it("autopilotNextSlotAt: דטרמיניסטי לאותו lastPublishAt, שומר מרווח 25-150 דק', ומפזר יום שלם על פני 07:30-22:30", () => {
    const last = new Date("2026-12-18T06:05:12Z") // 08:05 ישראל
    const now = new Date("2026-12-18T06:10:00Z")
    const slot1 = autopilotNextSlotAt(now, 32, last)
    const slot2 = autopilotNextSlotAt(new Date("2026-12-18T06:20:00Z"), 32, last)
    expect(slot1.toISOString()).toBe(slot2.toISOString())
    const gapMin = (slot1.getTime() - last.getTime()) / 60_000
    expect(gapMin).toBeGreaterThanOrEqual(AUTOPILOT_MIN_GAP_MINUTES)
    expect(gapMin).toBeLessThanOrEqual(AUTOPILOT_MAX_GAP_MINUTES)

    // סימולציית יום מלא: ~37 פוסטים מתפזרים על לפחות 6 שעות שונות ומסתיימים לפני 22:30
    let cursor = new Date("2026-12-18T05:30:00Z") // 07:30 ישראל
    let remaining = 37
    let lastPub: Date | null = null
    const hours = new Set<number>()
    while (remaining > 0) {
      const next = autopilotNextSlotAt(cursor, remaining, lastPub)
      cursor = next
      expect(isWithinPublishWindow(cursor)).toBe(true)
      hours.add(getIsraelParts(cursor).hour)
      remaining -= Math.min(MAX_GROUPS_PER_POST, remaining)
      lastPub = new Date(cursor.getTime() + 8 * 60_000)
      cursor = new Date(lastPub.getTime() + 10 * 60_000)
    }
    expect(hours.size).toBeGreaterThanOrEqual(6)
    expect(Math.max(...hours)).toBeGreaterThanOrEqual(17) // מגיע גם לשעות אחה"צ/ערב, לא נגמר בבוקר
  })
})