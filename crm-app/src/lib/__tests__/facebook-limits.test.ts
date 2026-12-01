import { describe, it, expect } from "vitest"
import { planBatchSchedules, MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, BATCHES_PER_DAY, BATCH_STAGGER_MINUTES, clampDailyLimit, clampGroupsPerRun, describeBatchPlan } from "../facebook-limits"
import { detectGroupCategory } from "../facebook-group-category"

const ids = (n: number) => Array.from({ length: n }, (_, i) => `g${i}`)

describe("planBatchSchedules", () => {
  it("לא מפצל כשיש עד 15 קבוצות", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(15), start)
    expect(batches).toHaveLength(1)
    expect(batches[0].groupIds).toHaveLength(15)
    expect(batches[0].nextRunAt.getTime()).toBe(start.getTime())
  })

  it("מפצל ל-15 קבוצות לפוסט ומפזר במרווחים קבועים", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(40), start)
    expect(batches).toHaveLength(3)
    expect(batches.map((b) => b.groupIds.length)).toEqual([15, 15, 10])
    expect(batches[1].nextRunAt.getTime() - start.getTime()).toBe(BATCH_STAGGER_MINUTES * 60 * 1000)
    expect(batches.every((b) => b.groupIds.length <= MAX_GROUPS_PER_POST)).toBe(true)
  })

  it("לא חורג מ-120 פרסומים ביום - באצ'ים עודפים נדחים ליום הבא", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(200), start)
    const perDay = new Map<number, number>()
    for (const b of batches) perDay.set(b.dayIndex, (perDay.get(b.dayIndex) ?? 0) + b.groupIds.length)
    expect(perDay.get(0)).toBe(MAX_POSTS_PER_DAY)
    expect(perDay.get(1)).toBe(80)
    expect([...perDay.values()].every((n) => n <= MAX_POSTS_PER_DAY)).toBe(true)
    expect(batches.filter((b) => b.dayIndex === 0)).toHaveLength(BATCHES_PER_DAY)
    const firstTomorrow = batches.find((b) => b.dayIndex === 1)!
    expect(firstTomorrow.nextRunAt.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000)
  })

  it("מתחשב במכסה שכבר נוצלה היום", () => {
    const start = new Date("2026-01-05T08:00:00Z")
    const batches = planBatchSchedules(ids(45), start, 20) // נותרו 20 → רק באצ' אחד מלא היום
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
    expect(describeBatchPlan(planBatchSchedules(ids(30), new Date()))).toContain("2 פוסטים")
  })
})

describe("clamps", () => {
  it("מהדק לתקרה הקשיחה", () => {
    expect(clampDailyLimit(500)).toBe(MAX_POSTS_PER_DAY)
    expect(clampDailyLimit(45)).toBe(45)
    expect(clampDailyLimit(undefined)).toBe(MAX_POSTS_PER_DAY)
    expect(clampGroupsPerRun(100)).toBe(MAX_GROUPS_PER_POST)
    expect(clampGroupsPerRun(10)).toBe(10)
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
