import { describe, it, expect, vi } from "vitest"
import { isBlockedIndicatorUrl, randomDelayMs, publishPostToGroup, shouldStopScrolling } from "../facebook-playwright"

describe("isBlockedIndicatorUrl", () => {
  it("מזהה checkpoint/login/captcha/דו-שלבי ב-URL", () => {
    expect(isBlockedIndicatorUrl("https://www.facebook.com/checkpoint/1501092")).toBe(true)
    expect(isBlockedIndicatorUrl("https://www.facebook.com/login/?next=...")).toBe(true)
    expect(isBlockedIndicatorUrl("https://www.facebook.com/captcha/")).toBe(true)
    expect(isBlockedIndicatorUrl("https://www.facebook.com/two_factor/")).toBe(true)
  })

  it("לא מזהה URL תקין של קבוצה כחסום", () => {
    expect(isBlockedIndicatorUrl("https://www.facebook.com/groups/123456789/")).toBe(false)
  })
})

describe("shouldStopScrolling", () => {
  it("ממשיך לגלול (לא עוצר) כשהספירה עדיין עולה", () => {
    expect(shouldStopScrolling(20, 10, 0, 4)).toEqual({ stop: false, nextStreak: 0 })
  })

  it("צובר רצף יציבות כשהספירה לא עולה, אך לא עוצר לפני שהרצף מגיע לסף", () => {
    expect(shouldStopScrolling(20, 20, 0, 4)).toEqual({ stop: false, nextStreak: 1 })
    expect(shouldStopScrolling(20, 20, 2, 4)).toEqual({ stop: false, nextStreak: 3 })
  })

  it("עוצר רק כשהרצף היציב מגיע לסף שהוגדר", () => {
    expect(shouldStopScrolling(20, 20, 3, 4)).toEqual({ stop: true, nextStreak: 4 })
  })

  it("מאפס את הרצף ברגע שהספירה חוזרת לעלות", () => {
    expect(shouldStopScrolling(25, 20, 3, 4)).toEqual({ stop: false, nextStreak: 0 })
  })
})

describe("randomDelayMs", () => {
  it("מחזיר ערך בטווח min-max (במילישניות)", () => {
    for (let i = 0; i < 50; i++) {
      const ms = randomDelayMs(45, 180)
      expect(ms).toBeGreaterThanOrEqual(45_000)
      expect(ms).toBeLessThanOrEqual(180_000)
    }
  })

  it("מתמודד עם min/max הפוכים בלי לזרוק שגיאה", () => {
    const ms = randomDelayMs(180, 45)
    expect(ms).toBeGreaterThanOrEqual(45_000)
    expect(ms).toBeLessThanOrEqual(180_000)
  })
})

function makeMockPage(overrides: Partial<Record<string, unknown>> = {}) {
  const page = {
    url: vi.fn(() => "https://www.facebook.com/groups/123/"),
    goto: vi.fn().mockResolvedValue(undefined),
    getByText: vi.fn(() => ({ first: () => ({ click: vi.fn().mockResolvedValue(undefined) }) })),
    getByRole: vi.fn(() => ({
      first: () => ({ click: vi.fn().mockResolvedValue(undefined), fill: vi.fn().mockResolvedValue(undefined) }),
      last: () => ({ click: vi.fn().mockResolvedValue(undefined) }),
    })),
    locator: vi.fn(() => ({ first: () => ({ setInputFiles: vi.fn().mockResolvedValue(undefined) }) })),
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
  return page
}

describe("publishPostToGroup", () => {
  it("מחזיר success:true כאשר כל השלבים עוברים בלי סימני חסימה", async () => {
    const page = makeMockPage()
    const context = { newPage: vi.fn().mockResolvedValue(page) } as any

    const result = await publishPostToGroup(context, "https://www.facebook.com/groups/123/", "תוכן לדוגמה")

    expect(result.success).toBe(true)
    expect(page.close).toHaveBeenCalled()
  })

  it("מחזיר blocked:true אם ה-URL אחרי הניווט מכיל סימן חסימה", async () => {
    const page = makeMockPage({ url: vi.fn(() => "https://www.facebook.com/checkpoint/123") })
    const context = { newPage: vi.fn().mockResolvedValue(page) } as any

    const result = await publishPostToGroup(context, "https://www.facebook.com/groups/123/", "תוכן לדוגמה")

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
  })

  it("תופס שגיאה בלתי צפויה ומחזיר success:false עם error", async () => {
    const page = makeMockPage({
      getByText: vi.fn(() => ({
        first: () => ({ click: vi.fn().mockRejectedValue(new Error("timeout")) }),
      })),
    })
    const context = { newPage: vi.fn().mockResolvedValue(page) } as any

    const result = await publishPostToGroup(context, "https://www.facebook.com/groups/123/", "תוכן לדוגמה")

    expect(result.success).toBe(false)
    expect(result.error).toBe("timeout")
  })
})
