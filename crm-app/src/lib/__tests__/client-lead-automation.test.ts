import { describe, expect, it } from "vitest"
import {
  CALL_DAILY_LIMIT,
  CALL_MAX_UNANSWERED_RETRIES,
  CALL_RESULT_GRACE_MINUTES,
  CALL_RETRY_COOLDOWN_HOURS,
  DEFAULT_CALL_MONTHLY_BUDGET_USD,
  callInProgressWhere,
  countUnansweredRetries,
  decideAutoCall,
  estimateMonthlyCallSpendUsd,
  getLastCallAt,
  isEligibleForUnansweredRetry,
  phoneMatchKey,
  toE164Israel,
} from "../client-lead-calls"
import { extractLeadsFromText } from "../client-lead-import"
import { canonicalPhone } from "../client-lead-intake"
import { buildLeadUpdateData, isEmptyLeadPatch, LeadPatchSchema } from "../client-lead-update"
import { endOfIsraelDay, isLeadView, leadViewWhere } from "../client-lead-views"

// 16.6.2026 הוא יום שלישי, שעון קיץ (UTC+3): 13:00 בישראל = 10:00 UTC
const TUE_13PM = new Date("2026-06-16T10:00:00Z")
const base = { now: TUE_13PM, paused: false, callsToday: 0, lastAttemptAt: null }

describe("decideAutoCall", () => {
  it("מאשר שיחה בתוך שעות הפעילות", () => {
    expect(decideAutoCall(base)).toEqual({ allowed: true })
  })

  it("לא מחייג לפני 12:00 ולא מ-19:00 והלאה (שעון ישראל)", () => {
    expect(decideAutoCall({ ...base, now: new Date("2026-06-16T08:59:00Z") })).toEqual({
      allowed: false,
      reason: "outside working hours",
    })
    expect(decideAutoCall({ ...base, now: new Date("2026-06-16T09:00:00Z") })).toEqual({ allowed: true })
    expect(decideAutoCall({ ...base, now: new Date("2026-06-16T15:59:00Z") })).toEqual({ allowed: true })
    expect(decideAutoCall({ ...base, now: new Date("2026-06-16T16:00:00Z") })).toEqual({
      allowed: false,
      reason: "outside working hours",
    })
  })

  it("לא מחייג בשישי ובשבת", () => {
    expect(decideAutoCall({ ...base, now: new Date("2026-06-19T11:00:00Z") })).toEqual({
      allowed: false,
      reason: "not a work day",
    })
    expect(decideAutoCall({ ...base, now: new Date("2026-06-20T11:00:00Z") })).toEqual({
      allowed: false,
      reason: "not a work day",
    })
  })

  it("עוצר בתקרה היומית של 200", () => {
    expect(decideAutoCall({ ...base, callsToday: CALL_DAILY_LIMIT - 1 })).toEqual({ allowed: true })
    expect(decideAutoCall({ ...base, callsToday: CALL_DAILY_LIMIT })).toEqual({
      allowed: false,
      reason: "daily limit reached",
    })
  })

  it("רצפת מרווח של דקה אחת בין חיוגים (טיק cron)", () => {
    const now = new Date("2026-06-16T11:00:00Z")
    expect(decideAutoCall({ ...base, now, lastAttemptAt: new Date("2026-06-16T10:59:30Z") })).toEqual({
      allowed: false,
      reason: "waiting for interval",
    })
    expect(decideAutoCall({ ...base, now, lastAttemptAt: new Date("2026-06-16T10:59:00Z") })).toEqual({
      allowed: true,
    })
  })

  it("לא מחייג כל עוד שיחה קודמת בעיצומה (אין עליה דיווח)", () => {
    const now = new Date("2026-06-16T11:00:00Z")
    expect(
      decideAutoCall({ ...base, now, lastAttemptAt: new Date("2026-06-16T10:58:00Z"), callInProgress: true })
    ).toEqual({ allowed: false, reason: "call in progress" })
    expect(
      decideAutoCall({ ...base, now, lastAttemptAt: new Date("2026-06-16T10:58:00Z"), callInProgress: false })
    ).toEqual({ allowed: true })
  })

  it("callInProgressWhere: חיוג בתוך חלון ה-grace בלי שום תוצאה", () => {
    const now = new Date("2026-06-16T08:00:00Z")
    expect(callInProgressWhere(now)).toEqual({
      voiceCallAttemptedAt: { gte: new Date(now.getTime() - CALL_RESULT_GRACE_MINUTES * 60000) },
      voiceCallAt: null,
      voiceCallResult: null,
    })
  })

  it("השהיה גוברת על הכל", () => {
    expect(decideAutoCall({ ...base, paused: true })).toEqual({ allowed: false, reason: "paused" })
  })

  it("עוצר אוטומטית כשמגיעים לתקרת התקציב החודשית ($40)", () => {
    expect(DEFAULT_CALL_MONTHLY_BUDGET_USD).toBe(40)
    expect(decideAutoCall({ ...base, monthlySpendUsd: 39.9, monthlyBudgetUsd: 40 })).toEqual({ allowed: true })
    expect(decideAutoCall({ ...base, monthlySpendUsd: 40, monthlyBudgetUsd: 40 })).toEqual({
      allowed: false,
      reason: "monthly budget reached",
    })
    expect(estimateMonthlyCallSpendUsd({ answered: 350, voicemail: 40, inProgress: 2 })).toBe(37.1)
  })

  it("המרווח והשעות מאפשרים חיוג רציף כל היום עד 19:00 (420 דקות)", () => {
    let calls = 0
    let last: Date | null = null
    for (let t = new Date("2026-06-16T00:00:00Z").getTime(); t < new Date("2026-06-17T00:00:00Z").getTime(); t += 60000) {
      const now = new Date(t)
      if (decideAutoCall({ now, paused: false, callsToday: calls, lastAttemptAt: last }).allowed) {
        calls += 1
        last = now
      }
    }
    expect(calls).toBe(CALL_DAILY_LIMIT)
  })
})

describe("unanswered call retry eligibility", () => {
  const now = new Date("2026-06-16T14:00:00Z")
  const fiveHoursAgo = new Date(now.getTime() - (CALL_RETRY_COOLDOWN_HOURS + 1) * 3600000)
  const oneHourAgo = new Date(now.getTime() - 3600000)

  const baseLead = {
    autoCallEnabled: true,
    phone: "0501234567",
    status: "contacted",
    voiceCallAt: null,
    voiceCallAttemptedAt: fiveHoursAgo,
    voiceCallResult: "no_answer",
    notes: null as string | null,
  }

  it("מאשר חיוג חוזר לליד שלא ענה אחרי חלון ההמתנה", () => {
    expect(isEligibleForUnansweredRetry(baseLead, now)).toBe(true)
    expect(isEligibleForUnansweredRetry({ ...baseLead, voiceCallResult: "busy" }, now)).toBe(true)
    expect(isEligibleForUnansweredRetry({ ...baseLead, voiceCallResult: "voicemail" }, now)).toBe(true)
  })

  it("לא מחייג שוב לפני שעברו שעות ההמתנה או למי שכבר ענה/נכשל", () => {
    expect(isEligibleForUnansweredRetry({ ...baseLead, voiceCallAttemptedAt: oneHourAgo }, now)).toBe(false)
    expect(isEligibleForUnansweredRetry({ ...baseLead, voiceCallAt: fiveHoursAgo }, now)).toBe(false)
    expect(isEligibleForUnansweredRetry({ ...baseLead, voiceCallResult: "answered" }, now)).toBe(false)
    expect(isEligibleForUnansweredRetry({ ...baseLead, voiceCallResult: "failed" }, now)).toBe(false)
  })

  it("עוצר אחרי תקרת הניסיונות החוזרים", () => {
    const notes = Array.from({ length: CALL_MAX_UNANSWERED_RETRIES }, (_, i) => `[חיוג חוזר #${i + 1}]`).join("\n")
    expect(countUnansweredRetries(notes)).toBe(CALL_MAX_UNANSWERED_RETRIES)
    expect(isEligibleForUnansweredRetry({ ...baseLead, notes }, now)).toBe(false)
  })
})

describe("toE164Israel", () => {
  it("ממיר פורמטים ישראליים נפוצים", () => {
    expect(toE164Israel("050-1234567")).toBe("+972501234567")
    expect(toE164Israel("972501234567")).toBe("+972501234567")
    expect(toE164Israel("+972501234567")).toBe("+972501234567")
  })

  it("דוחה מספר לא תקין", () => {
    expect(toE164Israel("12345")).toBeNull()
    expect(toE164Israel("")).toBeNull()
  })
})

describe("getLastCallAt", () => {
  it("מחזיר את המאוחר מבין החיוג והתוצאה", () => {
    const a = new Date("2026-06-01T10:00:00Z")
    const b = new Date("2026-06-02T10:00:00Z")
    expect(getLastCallAt({ voiceCallAttemptedAt: a, voiceCallAt: b })).toEqual(b)
    expect(getLastCallAt({ voiceCallAttemptedAt: a, voiceCallAt: null })).toEqual(a)
    expect(getLastCallAt({ voiceCallAttemptedAt: null, voiceCallAt: null })).toBeNull()
  })
})

describe("buildLeadUpdateData", () => {
  const now = new Date("2026-06-16T07:00:00Z")

  it("סימון טופל/גויס שומר גם את התאריך, וביטול מנקה אותו", () => {
    expect(buildLeadUpdateData({ handled: true, recruited: true }, now)).toEqual({
      handled: true,
      handledAt: now,
      recruitedAt: now,
    })
    expect(buildLeadUpdateData({ handled: false, recruited: false }, now)).toEqual({
      handled: false,
      handledAt: null,
      recruitedAt: null,
    })
  })

  it("תאריך חזרה נשמר כצהריים UTC כך שהיום לא זז בין אזורי זמן", () => {
    const data = buildLeadUpdateData({ followUpAt: "2026-07-01" }, now)
    expect((data?.followUpAt as Date).toISOString()).toBe("2026-07-01T12:00:00.000Z")
    expect(buildLeadUpdateData({ followUpAt: null }, now)).toEqual({ followUpAt: null })
  })

  it("תאריך לא תקין נדחה", () => {
    expect(buildLeadUpdateData({ followUpAt: "לא תאריך" }, now)).toBeNull()
  })

  it("סימון 'לא רלוונטי' מוציא את הליד מתור החיוג", () => {
    expect(buildLeadUpdateData({ status: "not_relevant" }, now)).toEqual({
      status: "not_relevant",
      autoCallEnabled: false,
    })
  })

  it("מזהה עדכון ריק ודוחה סטטוס לא מוכר", () => {
    expect(isEmptyLeadPatch({})).toBe(true)
    expect(isEmptyLeadPatch({ seekingWorkers: null })).toBe(false)
    expect(LeadPatchSchema.safeParse({ status: "deleted" }).success).toBe(false)
  })
})

describe("תצוגות לידים", () => {
  it("מזהה שמות תצוגה תקינים בלבד", () => {
    expect(isLeadView("call_queue")).toBe(true)
    expect(isLeadView("drop table")).toBe(false)
    expect(isLeadView(null)).toBe(false)
  })

  it("'לחזור היום' כולל את היום ואת מה שעבר, לא את מחר (שעון ישראל)", () => {
    const now = new Date("2026-06-16T07:00:00Z")
    const end = endOfIsraelDay(now)
    expect(end.toISOString()).toBe("2026-06-16T21:00:00.000Z")
    expect(leadViewWhere("followup_today", now)).toEqual({ followUpAt: { lt: end }, handled: false })
    // תאריך חזרה של היום נשמר כ-12:00 UTC ולכן נכלל; של מחר לא
    expect(new Date("2026-06-16T12:00:00Z") < end).toBe(true)
    expect(new Date("2026-06-17T12:00:00Z") < end).toBe(false)
  })

  it("תור החיוג כולל רק לידים עם טלפון שעוד לא חויגו ולא סומנו לא רלוונטי - בלי תלות במייל", () => {
    expect(leadViewWhere("call_queue")).toEqual({
      autoCallEnabled: true,
      phone: { not: null },
      voiceCallAttemptedAt: null,
      voiceCallAt: null,
      status: { not: "not_relevant" },
    })
  })

  it("'לא היה מענה' = תוצאה מפורשת או חיוג ישן בלי דיווח; 'היה מענה' = תוצאה או זמן שיחה", () => {
    const now = new Date("2026-06-16T07:00:00Z")
    expect(leadViewWhere("no_answer", now)).toEqual({
      voiceCallAt: null,
      OR: [
        { voiceCallResult: { in: ["no_answer", "busy", "failed", "voicemail"] } },
        { voiceCallResult: null, voiceCallAttemptedAt: { not: null, lt: new Date("2026-06-16T06:55:00Z") } },
      ],
    })
    expect(leadViewWhere("answered", now)).toEqual({
      OR: [{ voiceCallResult: "answered" }, { voiceCallAt: { not: null } }],
    })
  })

  it("'עם מייל' מסנן רק לידים עם כתובת מייל", () => {
    expect(isLeadView("has_email")).toBe(true)
    expect(leadViewWhere("has_email")).toEqual({ email: { not: null } })
  })
})

describe("זיהוי טלפונים בקליטת לידים", () => {
  it("ח.פ או מספר חשוף בלי קידומת לא מזוהה כטלפון", () => {
    expect(extractLeadsFromText("חברה בעמ, 513456789")).toEqual([])
    expect(extractLeadsFromText("חברה בעמ, 513456789, 050-1234567")).toEqual([
      { name: "חברה בעמ", email: null, phone: "972501234567" },
    ])
  })

  it("קו נייח וקו נייד מזוהים שניהם", () => {
    expect(extractLeadsFromText("03-6123456")).toHaveLength(1)
    expect(extractLeadsFromText("+972-50-1234567")).toHaveLength(1)
  })

  it("אותו מספר בפורמטים שונים מקבל צורה אחידה", () => {
    expect(canonicalPhone("03-6123456")).toBe("97236123456")
    expect(canonicalPhone("036123456")).toBe("97236123456")
    expect(canonicalPhone("050-1234567")).toBe("972501234567")
    expect(canonicalPhone("972501234567")).toBe("972501234567")
    expect(canonicalPhone("  ")).toBeNull()
    expect(canonicalPhone(null)).toBeNull()
  })

  it("מפתח ההשוואה זהה לאותו מספר בכל פורמט", () => {
    expect(phoneMatchKey("050-1234567")).toBe(phoneMatchKey("972501234567"))
    expect(phoneMatchKey("03-6123456")).toBe(phoneMatchKey("97236123456"))
    expect(phoneMatchKey("123")).toBeNull()
  })
})
