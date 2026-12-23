import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { buildAccountContext, accountDailyLimit } from "../facebook-accounts"
import { secondaryAccountDailyCeiling, MAX_POSTS_PER_DAY } from "../facebook-limits"

const day = 24 * 60 * 60 * 1000
const now = new Date("2026-12-20T10:00:00Z")
const accounts = [
  { id: "primary", connectedById: "office", createdAt: new Date("2026-11-20T00:00:00Z") },
  { id: "second", connectedById: "geder", createdAt: new Date("2026-12-07T00:00:00Z") },
]

describe("ריבוי חשבונות פייסבוק", () => {
  it("החשבון הוותיק הוא הראשי ומשרת את כל מי שאין לו חשבון משלו", () => {
    const primary = buildAccountContext(accounts, "primary")!
    expect(primary.isPrimary).toBe(true)
    expect(primary.postFilter).toEqual({ createdById: { notIn: ["geder"] } })
    expect(primary.olderAccountIds).toEqual([])
  })

  it("חשבון נוסף מפרסם רק פוסטים של הבעלים שלו, ולא בקבוצות משותפות עם חשבון ותיק", () => {
    const second = buildAccountContext(accounts, "second")!
    expect(second.isPrimary).toBe(false)
    expect(second.ownerId).toBe("geder")
    expect(second.postFilter).toEqual({ createdById: "geder" })
    expect(second.olderAccountIds).toEqual(["primary"])
  })

  it("חשבון יחיד - בלי סינון (התנהגות קודמת); חשבון לא קיים - null", () => {
    expect(buildAccountContext([accounts[0]], "primary")!.postFilter).toEqual({})
    expect(buildAccountContext(accounts, "missing")).toBeNull()
  })

  it("מדרגות חשבון נוסף: 5 בשבועיים הראשונים, 8 עד חודש, אחר כך התקרה (12)", () => {
    expect(secondaryAccountDailyCeiling(new Date(now.getTime() - 1 * day), now)).toBe(5)
    expect(secondaryAccountDailyCeiling(new Date(now.getTime() - 14 * day), now)).toBe(8)
    expect(secondaryAccountDailyCeiling(new Date(now.getTime() - 30 * day), now)).toBe(MAX_POSTS_PER_DAY)
    expect(secondaryAccountDailyCeiling(null, now)).toBe(5)
  })

  it("היעד היומי: הראשי עד 12, הנוסף לא עובר את המדרגה שלו", () => {
    const primary = buildAccountContext(accounts, "primary")!
    const second = buildAccountContext(accounts, "second")!
    const date = new Date("2026-12-10T10:00:00Z")
    expect(accountDailyLimit(primary, 120, date)).toBe(12)
    expect(accountDailyLimit(second, 120, date)).toBeLessThanOrEqual(8)
  })
})