import { describe, it, expect } from "vitest"
import { planBatchSchedules, planMultiPostBatches, MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, BATCHES_PER_DAY, BATCH_STAGGER_MINUTES, PUBLISH_WINDOW_LABEL, BATCH_JITTER_MAX_MINUTES, noBatchJitter, dailyLimitForDate, isWithinPublishWindow, nextPublishWindowStart, clampDailyLimit, clampGroupsPerRun, describeBatchPlan } from "../facebook-limits"
import { getIsraelParts } from "../israel-time"
import { detectGroupCategory } from "../facebook-group-category"

const ids = (n: number) => Array.from({ length: n }, (_, i) => `g${i}`)
const DAY = 24 * 60 * 60 * 1000

describe("חלון פרסום 07:00-21:00 שעון ישראל (הגדרת הלקוח 23.12.2026)", () => {
  it("בתוך ומחוץ לחלון, חורף וקיץ", () => {
    expect(PUBLISH_WINDOW_LABEL).toBe("07:00-21:00")
    expect(isWithinPublishWindow(new Date("2026-12-03T05:00:00Z"))).toBe(true) // 07:00
    expect(isWithinPublishWindow(new Date("2026-12-03T18:59:00Z"))).toBe(true) // 20:59
    expect(isWithinPublishWindow(new Date("2026-12-03T19:00:00Z"))).toBe(false) // 21:00
    expect(isWithinPublishWindow(new Date("2026-12-03T04:59:00Z"))).toBe(false) // 06:59
    expect(isWithinPublishWindow(new Date("2026-07-01T03:45:00Z"))).toBe(false) // 06:45 קיץ
    expect(isWithinPublishWindow(new Date("2026-07-01T04:15:00Z"))).toBe(true) // 07:15 קיץ
  })
  it("nextPublishWindowStart: בלילה → 07:00 מחר", () => {
    const n = getIsraelParts(nextPublishWindowStart(new Date("2026-12-03T21:00:00Z")))
    expect([n.day, n.hour, n.minute]).toEqual([4, 7, 0])
  })
})

describe("planBatchSchedules", () => {
  it("לא מפצל כשיש עד 5 קבוצות, ומסיר כפילויות", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    expect(planBatchSchedules(ids(MAX_GROUPS_PER_POST), start)).toHaveLength(1)
    expect(planBatchSchedules([], new Date())).toEqual([])
    expect(planBatchSchedules(["a", "a", "b"], new Date())[0].groupIds).toEqual(["a", "b"])
  })

  it("מפצל ל-5 קבוצות ומפזר; עודף מעבר ל-12 ביום נדחה ליום הבא", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(13), start, undefined, noBatchJitter)
    expect(batches.map((b) => b.groupIds.length)).toEqual([5, 5, 3])
    expect(batches[1].nextRunAt.getTime() - start.getTime()).toBe(BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(batches[BATCHES_PER_DAY].dayIndex).toBe(1)
    expect(batches[BATCHES_PER_DAY].nextRunAt.getTime()).toBe(start.getTime() + DAY)
  })

  it("היסט אקראי לכל באצ' מלבד הראשון", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(30), start)
    const offsets = batches.slice(1).map((b) => b.nextRunAt.getTime() - start.getTime() - b.dayIndex * DAY - (b.batchIndex % BATCHES_PER_DAY) * BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(offsets.every((o) => o >= 0 && o < BATCH_JITTER_MAX_MINUTES * 60 * 1000)).toBe(true)
  })

  it("מתחשב במכסה שכבר נוצלה היום; זנב של 1-4 עדיין יוצא היום", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    expect(planBatchSchedules(ids(10), start, 7).map((b) => b.dayIndex)).toEqual([0, 1])
    expect(planBatchSchedules(ids(5), start, 3, noBatchJitter)[0].dayIndex).toBe(0)
    expect(planMultiPostBatches([{ postId: "p1", groupIds: ids(5) }], start, 0, noBatchJitter)[0].dayIndex).toBe(1)
  })

  it("תיאור קריא", () => {
    expect(describeBatchPlan(planBatchSchedules(ids(10), new Date()))).toContain("2 פוסטים")
  })
})

describe("תקרות", () => {
  it("12 ביום, ולא יותר - גם אם בהגדרות נשמר ערך גבוה", () => {
    expect(MAX_POSTS_PER_DAY).toBe(12)
    expect(clampDailyLimit(500)).toBe(12)
    expect(clampDailyLimit(8)).toBe(8)
    expect(dailyLimitForDate(new Date(), 120)).toBe(12)
    expect(clampGroupsPerRun(100)).toBe(MAX_GROUPS_PER_POST)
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
  it("כמה פוסטים בתכנון גלובלי אחד; הסדר נשמר", () => {
    const batches = planMultiPostBatches([{ postId: "a", groupIds: ids(13) }, { postId: "b", groupIds: ids(3) }], new Date("2026-01-05T08:00:00Z"))
    expect(batches.map((b) => b.postId)).toEqual(["a", "a", "a", "b"])
    expect(planMultiPostBatches([], new Date())).toEqual([])
    expect(planMultiPostBatches([{ postId: "x", groupIds: [] }], new Date())).toEqual([])
  })
})