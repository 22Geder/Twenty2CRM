import { describe, it, expect } from "vitest"
import { planBatchSchedules, planMultiPostBatches, MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, BATCHES_PER_DAY, BATCH_STAGGER_MINUTES, DEFAULT_DELAY_MIN_SECONDS, DEFAULT_DELAY_MAX_SECONDS, CONTINUOUS_PUBLISH_MINUTES, REST_BREAK_MINUTES, PUBLISH_WINDOW_START_HOUR, PUBLISH_WINDOW_END_HOUR, BATCH_JITTER_MAX_MINUTES, START_JITTER_MIN_SECONDS, START_JITTER_MAX_SECONDS, noBatchJitter, dailyLimitForDate, DAILY_LIMIT_SPREAD, isWithinPublishWindow, nextPublishWindowStart, clampDailyLimit, clampGroupsPerRun, describeBatchPlan } from "../facebook-limits"
import { getIsraelParts } from "../israel-time"
import { detectGroupCategory } from "../facebook-group-category"

const ids = (n: number) => Array.from({ length: n }, (_, i) => `g${i}`)

describe("חלון פרסום 06:00-22:00 שעון ישראל (הגדרת הלקוח 03.12.2026)", () => {
  it("קבועים", () => {
    expect(PUBLISH_WINDOW_START_HOUR).toBe(6)
    expect(PUBLISH_WINDOW_END_HOUR).toBe(22)
  })
  it("בתוך החלון: 06:00, 13:30, 21:59 (חורף, UTC+2)", () => {
    expect(isWithinPublishWindow(new Date("2026-12-03T04:00:00Z"))).toBe(true) // 06:00
    expect(isWithinPublishWindow(new Date("2026-12-03T11:30:00Z"))).toBe(true) // 13:30
    expect(isWithinPublishWindow(new Date("2026-12-03T19:59:00Z"))).toBe(true) // 21:59
  })
  it("מחוץ לחלון: 22:00, 02:00, 05:59", () => {
    expect(isWithinPublishWindow(new Date("2026-12-03T20:00:00Z"))).toBe(false) // 22:00
    expect(isWithinPublishWindow(new Date("2026-12-03T00:00:00Z"))).toBe(false) // 02:00
    expect(isWithinPublishWindow(new Date("2026-12-03T03:59:00Z"))).toBe(false) // 05:59
  })
  it("שעון קיץ (UTC+3): 05:30 מחוץ, 06:30 בפנים", () => {
    expect(isWithinPublishWindow(new Date("2026-07-01T02:30:00Z"))).toBe(false)
    expect(isWithinPublishWindow(new Date("2026-07-01T03:30:00Z"))).toBe(true)
  })
  it("nextPublishWindowStart: בלילה אחרי 22:00 → 06:00 מחר; לפנות בוקר → 06:00 היום; בתוך החלון → עכשיו", () => {
    const night = new Date("2026-12-03T21:00:00Z") // 23:00 ישראל
    const n1 = getIsraelParts(nextPublishWindowStart(night))
    expect([n1.day, n1.hour, n1.minute]).toEqual([4, 6, 0])
    const early = new Date("2026-12-04T01:00:00Z") // 03:00 ישראל
    const n2 = getIsraelParts(nextPublishWindowStart(early))
    expect([n2.day, n2.hour, n2.minute]).toEqual([4, 6, 0])
    const noon = new Date("2026-12-04T10:00:00Z")
    expect(nextPublishWindowStart(noon)).toBe(noon)
  })
})

describe("קצב אנושי (הגדרת הלקוח 02.12.2026)", () => {
  it("25-35 שניות בין קבוצות, 15 דקות רצוף ואז 5 דקות הפסקה", () => {
    expect(DEFAULT_DELAY_MIN_SECONDS).toBe(25)
    expect(DEFAULT_DELAY_MAX_SECONDS).toBe(35)
    expect(CONTINUOUS_PUBLISH_MINUTES).toBe(15)
    expect(REST_BREAK_MINUTES).toBe(5)
  })

  it("מרווח הבאצ'ים מכסה סבב פרסום מלא + הפסקה", () => {
    expect(BATCH_STAGGER_MINUTES).toBeGreaterThanOrEqual(CONTINUOUS_PUBLISH_MINUTES + REST_BREAK_MINUTES)
    expect(BATCHES_PER_DAY * MAX_GROUPS_PER_POST).toBeLessThanOrEqual(MAX_POSTS_PER_DAY)
  })
})

describe("planBatchSchedules", () => {
  it("לא מפצל כשיש עד 10 קבוצות", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(10), start)
    expect(batches).toHaveLength(1)
    expect(batches[0].groupIds).toHaveLength(10)
    expect(batches[0].nextRunAt.getTime()).toBe(start.getTime()) // הבאצ' הראשון תמיד בזמן שנקבע
  })

  it("מפצל ל-10 קבוצות לפוסט ומפזר במרווחים קבועים (בלי היסט)", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(25), start, undefined, noBatchJitter)
    expect(batches).toHaveLength(3)
    expect(batches.map((b) => b.groupIds.length)).toEqual([10, 10, 5])
    expect(batches[1].nextRunAt.getTime() - start.getTime()).toBe(BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(batches.every((b) => b.groupIds.length <= MAX_GROUPS_PER_POST)).toBe(true)
  })

  it("שעות לא עגולות: היסט אקראי של עד 9 דקות לכל באצ' מלבד הראשון", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(60), start)
    const offsets = batches.slice(1).map((b, i) => b.nextRunAt.getTime() - start.getTime() - (i + 1) * BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(offsets.every((o) => o >= 0 && o < BATCH_JITTER_MAX_MINUTES * 60 * 1000)).toBe(true)
    expect(offsets.some((o) => o % (60 * 1000) !== 0)).toBe(true) // לא על דקה עגולה
    expect(BATCH_JITTER_MAX_MINUTES).toBeLessThan(BATCH_STAGGER_MINUTES) // הסדר בין הבאצ'ים נשמר
    expect(START_JITTER_MIN_SECONDS).toBeGreaterThan(0)
    expect(START_JITTER_MAX_SECONDS).toBeGreaterThan(START_JITTER_MIN_SECONDS)
  })

  it("לא חורג מ-120 פרסומים ביום - באצ'ים עודפים נדחים ליום הבא", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(MAX_POSTS_PER_DAY + 80), start, undefined, noBatchJitter)
    const perDay = new Map<number, number>()
    for (const b of batches) perDay.set(b.dayIndex, (perDay.get(b.dayIndex) ?? 0) + b.groupIds.length)
    expect(MAX_POSTS_PER_DAY).toBe(120)
    expect(perDay.get(0)).toBe(MAX_POSTS_PER_DAY)
    expect(perDay.get(1)).toBe(80)
    expect([...perDay.values()].every((n) => n <= MAX_POSTS_PER_DAY)).toBe(true)
    expect(batches.filter((b) => b.dayIndex === 0)).toHaveLength(BATCHES_PER_DAY)
    const firstTomorrow = batches.find((b) => b.dayIndex === 1)!
    expect(firstTomorrow.nextRunAt.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000)
  })

  it("מתחשב במכסה שכבר נוצלה היום", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(30), start, 15) // נותרו 15 → רק באצ' אחד מלא היום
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
    expect(describeBatchPlan(planBatchSchedules(ids(20), new Date()))).toContain("2 פוסטים")
  })
})

describe("clamps", () => {
  it("מהדק לתקרה הקשיחה", () => {
    expect(clampDailyLimit(500)).toBe(MAX_POSTS_PER_DAY)
    expect(clampDailyLimit(45)).toBe(45)
    expect(clampDailyLimit(undefined)).toBe(MAX_POSTS_PER_DAY)
    expect(clampGroupsPerRun(100)).toBe(MAX_GROUPS_PER_POST)
    expect(clampGroupsPerRun(7)).toBe(7)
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
  it("14 משרות × 8 קבוצות - 12 היום, 2 מחר (תקרה גלובלית של 120/יום)", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const posts = Array.from({ length: BATCHES_PER_DAY + 2 }, (_, i) => ({ postId: `p${i}`, groupIds: ids(8) }))
    const batches = planMultiPostBatches(posts, start, undefined, noBatchJitter)
    expect(batches).toHaveLength(BATCHES_PER_DAY + 2)
    expect(batches.filter((b) => b.dayIndex === 0)).toHaveLength(BATCHES_PER_DAY)
    expect(batches.filter((b) => b.dayIndex === 1)).toHaveLength(2)
    expect(batches[0].postId).toBe("p0")
    expect(batches[BATCHES_PER_DAY + 1].postId).toBe(`p${BATCHES_PER_DAY + 1}`)
    expect(batches[1].nextRunAt.getTime() - batches[0].nextRunAt.getTime()).toBe(BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(batches[BATCHES_PER_DAY].nextRunAt.getTime()).toBe(start.getTime() + 24 * 60 * 60 * 1000)
  })

  it("פוסט עם 25 קבוצות מתפצל ל-3 באצ'ים באותו postId", () => {
    const batches = planMultiPostBatches([{ postId: "a", groupIds: ids(25) }, { postId: "b", groupIds: ids(3) }], new Date("2026-01-05T08:00:00Z"))
    expect(batches.map((b) => b.postId)).toEqual(["a", "a", "a", "b"])
    expect(batches.map((b) => b.groupIds.length)).toEqual([10, 10, 5, 3])
  })

  it("מכבד remainingToday - כשנותרו 20 פרסומים היום רק 2 באצ'ים נכנסים היום", () => {
    const posts = Array.from({ length: 4 }, (_, i) => ({ postId: `p${i}`, groupIds: ids(5) }))
    const batches = planMultiPostBatches(posts, new Date("2026-01-05T08:00:00Z"), 20)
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

  it("לעולם לא מעל 120 ולא רחוק ממנו", () => {
    expect(targets.every((n) => n <= MAX_POSTS_PER_DAY && n >= MAX_POSTS_PER_DAY - DAILY_LIMIT_SPREAD - 1)).toBe(true)
  })

  it("אף פעם לא מספר עגול, ויש גם ימים זוגיים וגם אי-זוגיים", () => {
    expect(targets.every((n) => n % 10 !== 0)).toBe(true)
    expect(targets.some((n) => n % 2 === 0)).toBe(true)
    expect(targets.some((n) => n % 2 === 1)).toBe(true)
    expect(new Set(targets).size).toBeGreaterThan(8) // לא אותו מספר כל יום
  })

  it("יציב לאורך אותו יום (שעון ישראל) ומכבד תקרה נמוכה יותר מההגדרות", () => {
    expect(dailyLimitForDate(new Date("2026-12-08T05:00:00Z"))).toBe(dailyLimitForDate(new Date("2026-12-08T19:30:00Z")))
    expect(days.every((d) => dailyLimitForDate(d, 60) <= 60)).toBe(true)
    expect(days.every((d) => dailyLimitForDate(d, 999) <= MAX_POSTS_PER_DAY)).toBe(true)
  })
})