import { describe, it, expect } from "vitest"
import { buildDailyReport } from "../facebook-daily-report"

const row = (status: string, errorMessage: string | null, group: string, post = "מלגזן · לוד") => ({
  status, errorMessage, createdAt: new Date("2026-12-23T08:00:00Z"), group: { name: group }, post: { label: post },
})

describe("buildDailyReport", () => {
  it("פורסמו, נמחקו, נחסמו, תגובות - ומתי חוזרים אחרי עצירה", () => {
    const { subject, text } = buildDailyReport(
      [row("SUCCESS", null, "דרושים לוד"), row("SKIPPED", "GROUP_REMOVED", "דרושים רמלה"), row("FAILED", "ACCOUNT_RESTRICTED: DIALOG_STILL_OPEN", "דרושים אשדוד")],
      { date: new Date("2026-12-23T18:00:00Z"), stoppedUntil: new Date("2026-12-25T00:01:00Z"), dailyLimit: 0 }
    )
    expect(subject).toContain("23.12.2026")
    expect(text).toContain("פורסמו: 1")
    expect(text).toContain("נמחקו: 1")
    expect(text).toContain("נחסמו: 1")
    expect(text).toContain("תגובות: לא נמדדות אוטומטית")
    expect(text).toContain("דרושים לוד")
    expect(text).toMatch(/עצירה עד .*25/)
  })

  it("פרסום ידני: שורה לכל עובד עם תגובות ופניות", () => {
    const team = [
      { workerName: "דור", status: "PUBLISHED", comments: 2, inquiries: 1, suitable: 1 },
      { workerName: "דור", status: "PLANNED", comments: null, inquiries: null, suitable: null },
      { workerName: "ליאל", status: "ACCOUNT_BLOCKED", comments: null, inquiries: null, suitable: null },
    ]
    const { text } = buildDailyReport([], { date: new Date("2026-12-24T18:00:00Z"), stoppedUntil: null, dailyLimit: 12, manualOnly: true, team })
    expect(text).toContain("פרסום ידני בלבד")
    expect(text).toContain("דור: פורסמו 1/2 | נמחקו 0 | תגובות 2 | פניות 1 | מתאימים 1")
    expect(text).toContain("ליאל: פורסמו 0/1")
    expect(text).toContain("נחסם בפייסבוק")
  })
})
