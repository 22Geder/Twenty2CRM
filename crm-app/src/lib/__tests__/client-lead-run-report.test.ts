import { describe, expect, it } from "vitest"
import { planOutreachRun, type RunLead } from "../client-lead-run"
import { buildLeadFilterWhere, LeadSelectionSchema, leadSelectionWhere } from "../client-lead-filters"
import {
  buildOutreachReportEmail,
  formatIsraelDateTime,
  reportSlotForTime,
  type OutreachReportData,
} from "../client-outreach-report"

function lead(overrides: Partial<RunLead>): RunLead {
  return {
    id: "l1",
    email: null,
    phone: null,
    status: "new",
    emailSentAt: null,
    lastContactedAt: null,
    voiceCallAttemptedAt: null,
    voiceCallAt: null,
    autoCallEnabled: false,
    ...overrides,
  }
}

describe("הפעלת רשימת לידים", () => {
  it("ליד חדש עם מייל וטלפון נכנס לשני התורים", () => {
    const plan = planOutreachRun([lead({ email: "HR@Acme.co.il", phone: "972501234567" })], { email: true, call: true })
    expect(plan.emailTargets).toEqual(["hr@acme.co.il"])
    expect(plan.callIds).toEqual(["l1"])
  })

  it("מי שכבר קיבל מייל או שיחה לא מקבל שוב", () => {
    const sent = new Date("2026-12-01T10:00:00Z")
    const plan = planOutreachRun(
      [
        lead({ id: "a", email: "a@acme.co.il", emailSentAt: sent, lastContactedAt: sent }),
        lead({ id: "b", phone: "972501111111", voiceCallAttemptedAt: sent }),
        lead({ id: "c", phone: "972502222222", voiceCallAt: sent }),
        lead({ id: "d", phone: "972503333333", autoCallEnabled: true }),
      ],
      { email: true, call: true }
    )
    expect(plan.emailTargets).toEqual([])
    expect(plan.callIds).toEqual([])
    expect(plan.alreadyEmailed).toBe(1)
    expect(plan.alreadyCalled).toBe(2)
    expect(plan.alreadyInCallQueue).toBe(1)
  })

  it("ליד שקיבל מייל עדיין יכול להיכנס לתור החיוג", () => {
    const sent = new Date("2026-12-01T10:00:00Z")
    const plan = planOutreachRun(
      [lead({ email: "a@acme.co.il", phone: "972501234567", emailSentAt: sent, lastContactedAt: sent })],
      { email: true, call: true }
    )
    expect(plan.emailTargets).toEqual([])
    expect(plan.callIds).toEqual(["l1"])
  })

  it("ליד לא רלוונטי וליד ישן שטופל ידנית מדולגים", () => {
    const plan = planOutreachRun(
      [
        lead({ id: "a", email: "a@acme.co.il", phone: "972501234567", status: "not_relevant" }),
        lead({ id: "b", email: "b@acme.co.il", phone: "972502222222", lastContactedAt: new Date() }),
      ],
      { email: true, call: true }
    )
    expect(plan.emailTargets).toEqual([])
    expect(plan.callIds).toEqual([])
    expect(plan.notRelevant).toBe(1)
  })

  it("אפשר להפעיל ערוץ אחד בלבד, ומייל כפול נכנס פעם אחת", () => {
    const leads = [
      lead({ id: "a", email: "a@acme.co.il", phone: "972501234567" }),
      lead({ id: "b", email: "A@acme.co.il" }),
      lead({ id: "c", email: "לא מייל" }),
    ]
    expect(planOutreachRun(leads, { email: true, call: false })).toMatchObject({
      emailTargets: ["a@acme.co.il"],
      callIds: [],
    })
    expect(planOutreachRun(leads, { email: false, call: true })).toMatchObject({ emailTargets: [], callIds: ["a"] })
  })

  it("מסנן לידים לא רלוונטיים (בנייה/מנהל פרויקט/Mobileye) ומתעדף נהגי שטח ו-HR ראשונים", () => {
    const plan = planOutreachRun(
      [
        lead({ id: "pm", name: "ולדימיר - מנהל פרויקט", email: "pm@build.co.il", phone: "972501111111" }),
        lead({ id: "mob", name: "Mobileye", email: "x@mobileye.com", jobType: "הייטק וטכנולוגיה" }),
        lead({ id: "gen", name: "מפעל כללי", email: "gen@acme.co.il" }),
        lead({ id: "log", name: "מרלו״ג צפון", email: "log@north-log.co.il", jobType: "לוגיסטיקה ושילוח" }),
        lead({ id: "drv", name: "הובלות הדרום - מנהלת גיוס", email: "hr@drivers.co.il", jobType: "רכב ותחבורה" }),
      ],
      { email: true, call: true }
    )
    expect(plan.notRelevant).toBe(2)
    expect(plan.callIds).toEqual([])
    expect(plan.emailTargets).toEqual(["hr@drivers.co.il", "log@north-log.co.il", "gen@acme.co.il"])
  })
})

describe("בחירת לידים לפעולה מרובה", () => {
  it("מקבל ids או filter, לא שניהם ולא אף אחד", () => {
    expect(LeadSelectionSchema.safeParse({ ids: ["a"] }).success).toBe(true)
    expect(LeadSelectionSchema.safeParse({ filter: {} }).success).toBe(true)
    expect(LeadSelectionSchema.safeParse({}).success).toBe(false)
    expect(LeadSelectionSchema.safeParse({ ids: ["a"], filter: {} }).success).toBe(false)
    expect(LeadSelectionSchema.safeParse({ ids: [] }).success).toBe(false)
  })

  it("סינון ריק = כל הלידים, ids = רק מה שסומן", () => {
    expect(leadSelectionWhere({ filter: {} })).toEqual({})
    expect(leadSelectionWhere({ ids: ["a", "b"] })).toEqual({ id: { in: ["a", "b"] } })
  })

  it("סינון לפי תצוגה, תחום ותאריך בשעון ישראל", () => {
    const where = buildLeadFilterWhere({ view: "email_sent", jobType: " לוגיסטיקה ", year: 2026, month: 12, day: 2 })
    expect(where).toEqual({
      AND: [
        { emailSentAt: { not: null } },
        { jobType: "לוגיסטיקה" },
        { createdAt: { gte: new Date("2026-12-01T22:00:00Z"), lt: new Date("2026-12-02T22:00:00Z") } },
      ],
    })
  })

  it("תצוגה לא מוכרת ושנה לא הגיונית לא מסננות", () => {
    expect(buildLeadFilterWhere({ view: "nope", year: 5, month: 1 })).toEqual({})
  })

  it("סינון hasEmail / hasPhone מסנן לפי קיום מייל או טלפון", () => {
    expect(buildLeadFilterWhere({ hasEmail: true })).toEqual({ AND: [{ email: { not: null } }] })
    expect(buildLeadFilterWhere({ hasPhone: true })).toEqual({ AND: [{ phone: { not: null } }] })
  })
})

describe("דוח התקדמות למייל", () => {
  const data: OutreachReportData = {
    dateLabel: "02.12.2026",
    timeLabel: "12:00",
    emailsSentToday: 23,
    emailsFailedToday: 0,
    emailsPending: 374,
    nextEmailAt: new Date("2026-12-02T10:04:00Z"),
    lastEmailAt: new Date("2026-12-13T14:00:00Z"),
    emailsSentTotal: 26,
    callsToday: 7,
    answeredToday: 3,
    callsPending: 501,
    calledTotal: 7,
    answeredTotal: 3,
    noAnswerTotal: 4,
    interestedTotal: 1,
    needsHandling: 1,
    followUpToday: 0,
    recruitedTotal: 0,
    leadsTotal: 842,
    emailPaused: false,
    callPaused: false,
    senderConnected: true,
    voiceBotConfigured: true,
  }

  it("הדוח כולל כמה נשלח היום וכמה נשאר", () => {
    const email = buildOutreachReportEmail(data, "12:00", "https://crm.example/dashboard/client-outreach")
    expect(email.subject).toBe("דוח גיוס לקוחות של 12:00 - 02.12.2026: 23 מיילים, 7 שיחות")
    expect(email.text).toContain("נשלחו היום: 23 מתוך 90")
    expect(email.text).toContain("ממתינים בתור: 374")
    expect(email.text).toContain("המייל הבא: 02.12.2026 12:04")
    expect(email.text).toContain("חויגו היום: 7 מתוך 420")
    expect(email.text).toContain("היה מענה / לא היה מענה (סה״כ): 3 / 4")
    expect(email.text).not.toContain("לתשומת לב")
    expect(email.html).toContain("https://crm.example/dashboard/client-outreach")
  })

  it("מתריע כשמשהו לא עובד", () => {
    const email = buildOutreachReportEmail(
      { ...data, voiceBotConfigured: false, emailPaused: true, emailsFailedToday: 2, emailsPending: 0, callsPending: 0 },
      "18:00",
      "https://crm.example"
    )
    expect(email.text).toContain("הבוט הקולי לא מוגדר בשרת")
    expect(email.text).toContain("שליחת המיילים מושהית")
    expect(email.text).toContain("2 מיילים נכשלו היום")
    expect(email.text).toContain("אין לידים בתור")
  })

  it("בוחר את הדוח לפי השעה בישראל (09:00, 12:00, 15:00, 18:00), גם כשהשרת ב-UTC", () => {
    expect(reportSlotForTime(new Date("2026-12-02T07:00:00Z"))).toBe("09:00")
    expect(reportSlotForTime(new Date("2026-12-02T10:00:00Z"))).toBe("12:00")
    expect(reportSlotForTime(new Date("2026-12-02T13:00:00Z"))).toBe("15:00")
    expect(reportSlotForTime(new Date("2026-12-02T16:00:00Z"))).toBe("18:00")
    // שעון קיץ: 09:00 UTC = 12:00 בישראל
    expect(reportSlotForTime(new Date("2026-07-01T09:00:00Z"))).toBe("12:00")
    expect(reportSlotForTime(new Date("2026-07-01T12:00:00Z"))).toBe("15:00")
    expect(reportSlotForTime(new Date("2026-07-01T15:00:00Z"))).toBe("18:00")
    expect(formatIsraelDateTime(new Date("2026-07-01T15:00:00Z"))).toBe("01.07.2026 18:00")
  })
})
