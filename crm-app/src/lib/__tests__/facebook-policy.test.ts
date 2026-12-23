import { describe, it, expect } from "vitest"
import { blockState, nextAllowedAt, restrictedDayReason, groupIneligibleReason, textSimilarity, isTooSimilar, scoreGroup, isAccountBlockError, GAP_MIN_MINUTES, GAP_MAX_MINUTES, type PolicyLog } from "../facebook-policy"
import { getIsraelParts } from "../israel-time"
import { findFacebookWarning } from "../facebook-playwright"

const H = 60 * 60 * 1000
const at = (iso: string) => new Date(iso)
const log = (createdAt: string, extra: Partial<PolicyLog> = {}): PolicyLog => ({
  status: "SUCCESS", errorMessage: null, createdAt: at(createdAt), groupId: "g1", jobKey: "job1", ...extra,
})

describe("blockState - עצירה 48 שעות וחזרה הדרגתית", () => {
  const block = log("2026-12-23T00:01:00Z", { status: "FAILED", errorMessage: "ACCOUNT_RESTRICTED: DIALOG_STILL_OPEN" })

  it("בלי חסימה - מלוא התקרה", () => {
    expect(blockState([], at("2026-12-23T10:00:00Z"), 12)).toEqual({ stoppedUntil: null, dailyLimit: 12 })
  })

  it("תוך 48 שעות מהחסימה - אפס", () => {
    const s = blockState([block], at("2026-12-24T10:00:00Z"), 12)
    expect(s.dailyLimit).toBe(0)
    expect(s.stoppedUntil?.toISOString()).toBe("2026-12-25T00:01:00.000Z")
  })

  it("אחרי 48 שעות - 5, ועוד 2 על כל יום עם פרסום בלי חסימה, עד 12", () => {
    expect(blockState([block], at("2026-12-25T07:00:00Z"), 12).dailyLimit).toBe(5)
    const days = ["2026-12-25", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30"]
    const logs = [block, ...days.map((d) => log(`${d}T09:00:00Z`))]
    expect(blockState(logs, at("2026-12-27T07:00:00Z"), 12).dailyLimit).toBe(7)
    expect(blockState(logs, at("2026-12-28T07:00:00Z"), 12).dailyLimit).toBe(9)
    expect(blockState(logs, at("2026-12-29T07:00:00Z"), 12).dailyLimit).toBe(11)
    expect(blockState(logs, at("2026-12-30T07:00:00Z"), 12).dailyLimit).toBe(12)
  })

  it("מזהה חסימה: הגבלה, checkpoint ואזהרה של פייסבוק - לא כשל של קבוצה בודדת", () => {
    expect(isAccountBlockError("ACCOUNT_RESTRICTED: x")).toBe(true)
    expect(isAccountBlockError("BLOCKED_INDICATOR: /checkpoint/")).toBe(true)
    expect(isAccountBlockError("FACEBOOK_WARNING: x")).toBe(true)
    expect(isAccountBlockError("NOT_MEMBER: x")).toBe(false)
    expect(isAccountBlockError("DIALOG_STILL_OPEN: x")).toBe(false)
  })
})

describe("nextAllowedAt - מרווח אקראי 45-120 דקות בין 07:00 ל-21:00", () => {
  it("אחרי פרסום היום: מרווח 45-120 דקות, יציב בין תקתוקי קרון", () => {
    const last = at("2026-12-23T08:00:07Z")
    const a = nextAllowedAt(at("2026-12-23T08:10:00Z"), last)
    const b = nextAllowedAt(at("2026-12-23T08:30:00Z"), last)
    expect(a.getTime()).toBe(b.getTime())
    const gap = (a.getTime() - last.getTime()) / 60_000
    expect(gap).toBeGreaterThanOrEqual(GAP_MIN_MINUTES)
    expect(gap).toBeLessThanOrEqual(GAP_MAX_MINUTES)
  })

  it("המרווחים שונים זה מזה (לא קצב קבוע)", () => {
    const gaps = Array.from({ length: 30 }, (_, i) => {
      const last = new Date(at("2026-12-23T06:00:00Z").getTime() + i * 7919_000)
      return Math.round((nextAllowedAt(last, last).getTime() - last.getTime()) / 60_000)
    })
    expect(new Set(gaps).size).toBeGreaterThan(10)
  })

  it("בבוקר לפני 07:00 ואחרי 21:00 - לא לפני 07:00", () => {
    const early = getIsraelParts(nextAllowedAt(at("2026-12-23T03:00:00Z"), null))
    expect([early.hour >= 7, early.day]).toEqual([true, 23])
    const late = getIsraelParts(nextAllowedAt(at("2026-12-23T19:30:00Z"), null))
    expect([late.hour, late.day]).toEqual([7, 24])
  })
})

describe("restrictedDayReason - שבת וחגים", () => {
  it("שישי מ-15:00 ושבת חסומים; שישי בבוקר וראשון פתוחים", () => {
    expect(restrictedDayReason(at("2026-12-25T08:00:00Z"))).toBeNull()
    expect(restrictedDayReason(at("2026-12-25T13:00:00Z"))).toBe("שבת")
    expect(restrictedDayReason(at("2026-12-26T10:00:00Z"))).toBe("שבת")
    expect(restrictedDayReason(at("2026-12-27T10:00:00Z"))).toBeNull()
  })

  it("חגים (לפי הלוח העברי): פסח, ראש השנה, יום כיפור, וערב חג אחה״צ", () => {
    expect(restrictedDayReason(at("2027-04-22T09:00:00Z"))).toBe("חג")
    expect(restrictedDayReason(at("2027-10-02T09:00:00Z"))).not.toBeNull()
    expect(restrictedDayReason(at("2027-10-11T09:00:00Z"))).toBe("חג")
    expect(restrictedDayReason(at("2027-10-10T13:00:00Z"))).toBe("ערב חג")
    expect(restrictedDayReason(at("2027-10-10T07:00:00Z"))).toBeNull()
  })

  it("יום העצמאות (בתאריך הנצפה)", () => {
    expect(restrictedDayReason(at("2027-05-12T09:00:00Z"))).toBe("חג")
  })
})

describe("groupIneligibleReason", () => {
  const now = at("2026-12-23T10:00:00Z")

  it("קבוצה שכבר קיבלה פוסט היום - לא", () => {
    expect(groupIneligibleReason("g1", "other", [log("2026-12-23T06:00:00Z")], now)).toBe("GROUP_DAILY")
  })

  it("אותה משרה באותה קבוצה - רק אחרי 72 שעות", () => {
    const logs = [log(new Date(now.getTime() - 71 * H).toISOString())]
    expect(groupIneligibleReason("g1", "job1", logs, now)).toBe("JOB_72H")
    expect(groupIneligibleReason("g1", "job2", logs, now)).toBeNull()
    expect(groupIneligibleReason("g1", "job1", [log(new Date(now.getTime() - 73 * H).toISOString())], now)).toBeNull()
  })

  it("פוסט שנמחק / קבוצה שחסמה - 14 יום; קבוצה שאוסרת פרסום - תמיד", () => {
    const removed = [log("2026-12-13T10:00:00Z", { status: "SKIPPED", errorMessage: "GROUP_REMOVED" })]
    expect(groupIneligibleReason("g1", "job2", removed, now)).toBe("GROUP_PENALTY")
    expect(groupIneligibleReason("g1", "job2", [log("2026-12-01T10:00:00Z", { status: "SKIPPED", errorMessage: "GROUP_BLOCKED" })], now)).toBeNull()
    expect(groupIneligibleReason("g1", "job2", [log("2026-01-01T10:00:00Z", { status: "SKIPPED", errorMessage: "GROUP_BANNED" })], now)).toBe("GROUP_BANNED")
  })
})

describe("textSimilarity", () => {
  const a = "דרושים/ות בחיפה: מלגזן\n📍 אזור התעשייה\n💰 45 ₪ לשעה\n✅ ניסיון במלגזה\n📲 0507358667"

  it("זהה = 1, גם אם רק הטלפון והאימוג'ים שונים", () => {
    expect(textSimilarity(a, a.replace("📲 0507358667", "לפרטים בוואטסאפ"))).toBeGreaterThan(0.85)
  })

  it("משרות שונות - דמיון נמוך", () => {
    expect(textSimilarity(a, "משרה פתוחה בבאר שבע – נציג שירות\nמתן מענה טלפוני ללקוחות\nמשמרות נוחות")).toBeLessThan(0.3)
  })

  it("isTooSimilar בודק מול כל הפוסטים של היום", () => {
    expect(isTooSimilar(a, ["משהו אחר לגמרי", a])).toBe(true)
    expect(isTooSimilar(a, ["משהו אחר לגמרי"])).toBe(false)
  })
})

describe("scoreGroup", () => {
  it("קבוצה גדולה עדיפה; היסטוריה של כשלים ומחיקות מורידה", () => {
    expect(scoreGroup({ id: "g1", memberCount: 50_000 }, [])).toBeGreaterThan(scoreGroup({ id: "g1", memberCount: 500 }, []))
    const bad = [log("2026-12-22T10:00:00Z", { status: "SKIPPED", errorMessage: "GROUP_REMOVED" })]
    expect(scoreGroup({ id: "g1", memberCount: 50_000 }, bad)).toBeLessThan(scoreGroup({ id: "g2", memberCount: 5_000 }, bad))
  })
})

describe("findFacebookWarning - אזהרה או אימות מפייסבוק = עצירה מיידית", () => {
  it("מזהה הודעות הגבלה/אזהרה בעברית ובאנגלית", () => {
    expect(findFacebookWarning("נראה שהשתמשת בתכונה הזו מהר מדי")).toBeTruthy()
    expect(findFacebookWarning("אנחנו מגבילים את התדירות שבה אפשר לפרסם")).toBeTruthy()
    expect(findFacebookWarning("You're temporarily blocked from posting")).toBeTruthy()
    expect(findFacebookWarning("We limit how often you can post")).toBeTruthy()
    expect(findFacebookWarning("החשבון שלך הוגבל")).toBeTruthy()
  })

  it("לא מזהה טקסט רגיל של קבוצה", () => {
    expect(findFacebookWarning("כתוב משהו... פוסט ציבורי. הפוסט ממתין לאישור מנהל")).toBeNull()
    expect(findFacebookWarning("כללי הקבוצה: אין לפרסם ספאם. לכבד את תקנון הקהילה. No spam")).toBeNull()
  })
})

