/* eslint-disable @typescript-eslint/no-explicit-any -- דף Playwright מדומה; טיפוס מלא של Locator לא רלוונטי כאן */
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

// דף מדומה עם מצב: לחיצה על טריגר הקומפוזר פותחת "דיאלוג", לחיצה על "פרסם" סוגרת אותו.
function makeMockPage(overrides: Partial<Record<string, unknown>> = {}) {
  const state = { dialogOpen: false }
  const makeLocator = (kind: "trigger" | "dialog" | "post" | "generic" = "generic"): any => {
    const loc: any = {
      first: () => loc,
      last: () => loc,
      nth: () => loc,
      filter: () => loc,
      locator: () => makeLocator(kind === "dialog" ? "dialog" : "generic"),
      getByRole: (_role: string, opts?: { name?: RegExp }) =>
        makeLocator(opts?.name?.test("פרסם") ? "post" : "generic"),
      isVisible: vi.fn(async () => (kind === "dialog" ? state.dialogOpen : kind === "trigger")),
      count: vi.fn(async () => 0),
      getAttribute: vi.fn(async () => null),
      textContent: vi.fn(async () => ""),
      evaluate: vi.fn(async () => false),
      evaluateAll: vi.fn(async () => []),
      scrollIntoViewIfNeeded: vi.fn().mockResolvedValue(undefined),
      setInputFiles: vi.fn().mockResolvedValue(undefined),
      waitFor: vi.fn(async (opts?: { state?: string }) => {
        if (kind !== "dialog") return
        if (opts?.state === "hidden" && state.dialogOpen) throw new Error("still open")
        if (opts?.state === "visible" && !state.dialogOpen) throw new Error("not open")
      }),
      click: vi.fn(async () => {
        if (kind === "trigger") state.dialogOpen = true
        if (kind === "post") state.dialogOpen = false
      }),
      page: () => page,
    }
    return loc
  }
  const page: any = {
    url: vi.fn(() => "https://www.facebook.com/groups/123/"),
    goto: vi.fn().mockResolvedValue(undefined),
    title: vi.fn(async () => "Group | Facebook"),
    waitForLoadState: vi.fn().mockResolvedValue(undefined),
    mouse: { wheel: vi.fn().mockResolvedValue(undefined) },
    keyboard: { insertText: vi.fn().mockResolvedValue(undefined), press: vi.fn().mockResolvedValue(undefined) },
    getByText: vi.fn(() => makeLocator("trigger")),
    getByRole: vi.fn((_role: string, opts?: { name?: RegExp }) =>
      makeLocator(opts?.name?.test("פרסם") ? "post" : "generic")),
    locator: vi.fn((selector: string) => makeLocator(selector.includes('[role="dialog"]') ? "dialog" : "generic")),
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
    expect(page.keyboard.insertText).toHaveBeenCalledWith("תוכן לדוגמה")
    expect(page.close).toHaveBeenCalled()
  })

  it("מחזיר blocked:true אם ה-URL אחרי הניווט מכיל סימן חסימה", async () => {
    const page = makeMockPage({ url: vi.fn(() => "https://www.facebook.com/checkpoint/123") })
    const context = { newPage: vi.fn().mockResolvedValue(page) } as any

    const result = await publishPostToGroup(context, "https://www.facebook.com/groups/123/", "תוכן לדוגמה")

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
  })

  it("מחזיר COMPOSER_NOT_FOUND עם אבחון כשלא נמצא טריגר לקומפוזר", async () => {
    const page = makeMockPage()
    page.getByText = vi.fn(() => {
      const loc = page.locator("generic")
      loc.isVisible = vi.fn(async () => false)
      return loc
    })
    const context = { newPage: vi.fn().mockResolvedValue(page) } as any

    const result = await publishPostToGroup(context, "https://www.facebook.com/groups/123/", "תוכן לדוגמה")

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/^COMPOSER_NOT_FOUND/)
    expect(result.error).toContain("dialogs=")
  })

  it("תופס שגיאה בלתי צפויה ומחזיר success:false עם error ואבחון", async () => {
    const page = makeMockPage({ goto: vi.fn().mockRejectedValue(new Error("timeout")) })
    const context = { newPage: vi.fn().mockResolvedValue(page) } as any

    const result = await publishPostToGroup(context, "https://www.facebook.com/groups/123/", "תוכן לדוגמה")

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/^timeout/)
    expect(page.close).toHaveBeenCalled()
  })
})
