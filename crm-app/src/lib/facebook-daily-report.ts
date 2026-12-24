// הדוח היומי לאבירן: פורסמו, נמחקו, נחסמו, תגובות. טהור.

import { isAccountBlockError } from "./facebook-policy"

export type ReportRow = { status: string; errorMessage: string | null; createdAt: Date; group: { name: string }; post: { label: string | null } }

export type TeamReportRow = { workerName: string; status: string; comments: number | null; inquiries: number | null; suitable: number | null }

/** שורה לכל עובד: מתוכנן, פורסם, נמחק/נחסם, תגובות, פניות ומתאימים */
function teamSection(rows: TeamReportRow[]): string {
  const byWorker = new Map<string, TeamReportRow[]>()
  for (const r of rows) byWorker.set(r.workerName, [...(byWorker.get(r.workerName) ?? []), r])
  const sum = (list: TeamReportRow[], key: "comments" | "inquiries" | "suitable") => list.reduce((n, r) => n + (r[key] ?? 0), 0)
  const count = (list: TeamReportRow[], statuses: string[]) => list.filter((r) => statuses.includes(r.status)).length
  return `\nצוות (פרסום ידני):\n${[...byWorker.entries()]
    .map(([name, list]) => {
      const published = count(list, ["PUBLISHED", "POST_REMOVED", "GROUP_BLOCKED"])
      const blocked = count(list, ["ACCOUNT_BLOCKED"]) ? " | נחסם בפייסבוק" : ""
      return `• ${name}: פורסמו ${published}/${list.length} | נמחקו ${count(list, ["POST_REMOVED"])} | תגובות ${sum(list, "comments")} | פניות ${sum(list, "inquiries")} | מתאימים ${sum(list, "suitable")}${blocked}`
    })
    .join("\n")}`
}

const dateFmt = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric" })
const timeFmt = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" })

export function buildDailyReport(rows: ReportRow[], state: { date: Date; stoppedUntil: Date | null; dailyLimit: number; manualOnly?: boolean; team?: TeamReportRow[] }) {
  const published = rows.filter((r) => r.status === "SUCCESS")
  const removed = rows.filter((r) => r.errorMessage === "GROUP_REMOVED")
  const blocked = rows.filter((r) => isAccountBlockError(r.errorMessage) || r.errorMessage === "GROUP_BLOCKED" || r.errorMessage === "GROUP_BANNED")
  const failed = rows.filter((r) => r.status === "FAILED" && !blocked.includes(r))
  const line = (r: ReportRow) => `• ${timeFmt.format(r.createdAt)} | ${r.post.label || "פוסט"} | ${r.group.name}`
  const section = (title: string, list: ReportRow[]) => (list.length ? `\n${title}:\n${list.map(line).join("\n")}` : "")

  const status = state.manualOnly
    ? "מצב: פרסום ידני בלבד (האוטומטי כבוי)"
    : state.stoppedUntil
      ? `מצב: עצירה עד ${dateFmt.format(state.stoppedUntil)} ${timeFmt.format(state.stoppedUntil)} (אחרי חסימה)`
      : `מצב: פעיל, עד ${state.dailyLimit} פוסטים ביום`

  const day = dateFmt.format(state.date)
  const text = [
    `דוח פרסום בקבוצות פייסבוק – ${day}`,
    status,
    `פורסמו: ${published.length} | נמחקו: ${removed.length} | נחסמו: ${blocked.length} | נכשלו: ${failed.length}`,
    "תגובות: לא נמדדות אוטומטית – בדקו בפוסטים ועדכנו אם משהו נמחק (מסך 'לוג פרסום').",
    section("פורסמו", published),
    section("נמחקו", removed),
    section("חסימות", blocked),
    section("כשלים", failed),
    state.team?.length ? teamSection(state.team) : "",
  ]
    .filter(Boolean)
    .join("\n")

  return { subject: `דוח פייסבוק ${day}: ${published.length} פורסמו${state.stoppedUntil ? " (בעצירה)" : ""}`, text }
}
