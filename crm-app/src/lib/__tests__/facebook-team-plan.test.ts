import { describe, it, expect } from "vitest"
import { planTeamDay, regionOfCity, type TeamGroup, type TeamHistory, type TeamJob, type TeamWorker, type PlannedTask } from "../facebook-team-plan"
import { textSimilarity } from "../facebook-policy"
import { getIsraelParts } from "../israel-time"

const CITIES = ["אשדוד", "ראשון לציון", "חיפה", "באר שבע", "נתניה", "עפולה"]
const groups: TeamGroup[] = CITIES.flatMap((city, c) =>
  Array.from({ length: 12 }, (_, i) => ({ key: `${c}-${i}`, name: `דרושים ${city} ${i}`, url: `https://www.facebook.com/groups/${c}-${i}/`, city, category: "GENERAL", memberCount: 1000 * (i + 1), isJobRelated: true }))
)
const jobs: TeamJob[] = Array.from({ length: 60 }, (_, i) => ({
  positionId: `p${i}`,
  title: ["מלגזן", "מחסנאי", "נציג שירות", "נהג חלוקה", "מלקט", "טכנאי"][i % 6] + ` ${i}`,
  description: `ניסיון בתחום ${i}\nאחריות ודיוק ${i}\nעבודה בצוות ${i}`,
  location: CITIES[i % CITIES.length], salaryRange: `${40 + (i % 10)} ₪`, employmentType: null, workHours: null, benefits: null, transportation: null,
  employerName: "סלע", createdAt: new Date(2026, 11, 1 + (i % 20)), updatedAt: null,
}))

const worker = (id: string, extra: Partial<TeamWorker> = {}): TeamWorker => ({ id, name: id, blockLogs: [], ...extra })
const now = new Date("2026-12-24T04:00:00Z") // חמישי 06:00 בישראל
const rng = () => {
  let s = 7
  return () => ((s = (s * 16807) % 2147483647) / 2147483647)
}
const plan = (workers: TeamWorker[], extra: Partial<Parameters<typeof planTeamDay>[0]> = {}) =>
  planTeamDay({ now, workers, jobs, groups, history: [], perWorker: 8, rng: rng(), ...extra })

const byWorker = (tasks: PlannedTask[], id: string) => tasks.filter((t) => t.workerId === id).sort((a, b) => a.slotAt.getTime() - b.slotAt.getTime())
const minutes = (d: Date) => { const p = getIsraelParts(d); return p.hour * 60 + p.minute }

describe("planTeamDay - חלוקה יומית לעובדים", () => {
  it("לכל עובד חלון שעות נפרד, מרווח 45-120 דק', בתוך 07:00-21:00", () => {
    const { tasks } = plan([worker("a"), worker("b"), worker("c")])
    const ranges = ["a", "b", "c"].map((id) => byWorker(tasks, id))
    for (const list of ranges) {
      expect(list.length).toBeGreaterThanOrEqual(2)
      for (let i = 1; i < list.length; i++) {
        const gap = (list[i].slotAt.getTime() - list[i - 1].slotAt.getTime()) / 60_000
        expect(gap).toBeGreaterThanOrEqual(45)
        expect(gap).toBeLessThanOrEqual(120)
      }
    }
    const spans = ranges.map((l) => [minutes(l[0].slotAt), minutes(l[l.length - 1].slotAt)]).sort((x, y) => x[0] - y[0])
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThan(spans[i - 1][1])
    expect(tasks.every((t) => minutes(t.slotAt) >= 7 * 60 && minutes(t.slotAt) < 21 * 60)).toBe(true)
  })

  it("קבוצה פעם ביום, משרה לעובד אחד בלבד, בלי שם מעסיק ובלי טקסט חוזר", () => {
    const { tasks } = plan([worker("a"), worker("b"), worker("c"), worker("d")])
    expect(new Set(tasks.map((t) => t.groupKey)).size).toBe(tasks.length)
    const owners = new Map<string, Set<string>>()
    for (const t of tasks) owners.set(t.positionId, (owners.get(t.positionId) ?? new Set()).add(t.workerId))
    expect([...owners.values()].every((s) => s.size === 1)).toBe(true)
    expect(tasks.every((t) => !t.content.includes("סלע"))).toBe(true)
    for (let i = 0; i < tasks.length; i++) for (let j = i + 1; j < tasks.length; j++) expect(textSimilarity(tasks[i].content, tasks[j].content)).toBeLessThanOrEqual(0.85)
  })

  it("הקבוצה מתאימה לעיר המשרה; עם 3 עובדים - אזור לכל אחד", () => {
    const { tasks, regions } = plan([worker("a"), worker("b"), worker("c")])
    for (const t of tasks) {
      expect(groups.find((g) => g.key === t.groupKey)!.city).toBe(t.city)
      expect(regionOfCity(t.city)).toBe(regions[t.workerId])
    }
    expect(new Set(Object.values(regions))).toEqual(new Set(["south", "center", "north"]))
  })

  it("עובד חסום לא מקבל משימות 48 שעות; אחרי החזרה 5 ביום; תקרה 12", () => {
    const blocked = worker("a", { blockLogs: [{ status: "FAILED", errorMessage: "ACCOUNT_RESTRICTED", createdAt: new Date("2026-12-23T05:00:00Z"), groupId: "0-0" }] })
    const res = plan([blocked, worker("b")])
    expect(byWorker(res.tasks, "a")).toEqual([])
    expect(res.unavailable).toEqual([{ workerId: "a", reason: "BLOCKED" }])
    const ramped = worker("a", { blockLogs: [{ status: "FAILED", errorMessage: "ACCOUNT_RESTRICTED", createdAt: new Date("2026-12-21T05:00:00Z"), groupId: "0-0" }] })
    expect(byWorker(plan([ramped]).tasks, "a")).toHaveLength(5)
    expect(byWorker(plan([worker("a")], { perWorker: 30 }).tasks, "a").length).toBeLessThanOrEqual(12)
  })

  it("שישי - רק עד 15:00; שבת - אין חלוקה", () => {
    const friday = plan([worker("a")], { now: new Date("2026-12-25T04:00:00Z") })
    expect(friday.tasks.length).toBeGreaterThan(0)
    expect(friday.tasks.every((t) => minutes(t.slotAt) < 15 * 60)).toBe(true)
    expect(plan([worker("a")], { now: new Date("2026-12-26T06:00:00Z") }).tasks).toEqual([])
    expect(plan([worker("a")], { now: new Date("2026-12-26T06:00:00Z"), shabbatApproved: true }).tasks.length).toBeGreaterThan(0)
  })

  it("חלוקה באמצע היום מתחילה מעכשיו", () => {
    const { tasks } = plan([worker("a")], { now: new Date("2026-12-24T09:00:00Z") })
    expect(minutes(tasks[0].slotAt)).toBeGreaterThan(11 * 60)
  })

  it("היסטוריה: קבוצה שפורסם בה היום, משרה+קבוצה ב-72 שעות, מחיקה ב-14 יום, לא חבר", () => {
    const h = (groupKey: string, status: TeamHistory["status"], at: string, extra: Partial<TeamHistory> = {}): TeamHistory => ({ groupKey, status, at: new Date(at), jobKey: "x", workerId: "z", content: null, comments: null, inquiries: null, ...extra })
    const only = (key: string) => groups.filter((g) => g.key === key)
    const single = (history: TeamHistory[]) => plan([worker("a")], { jobs: [jobs[0]], groups: only("0-0"), history }).tasks
    expect(single([])).toHaveLength(1)
    expect(single([h("0-0", "PUBLISHED", "2026-12-24T03:00:00Z")])).toEqual([])
    expect(single([h("0-0", "PUBLISHED", "2026-12-22T06:00:00Z", { jobKey: "p0" })])).toEqual([])
    expect(single([h("0-0", "POST_REMOVED", "2026-12-14T06:00:00Z")])).toEqual([])
    expect(single([h("0-0", "GROUP_BANNED", "2026-10-01T06:00:00Z")])).toEqual([])
    expect(single([h("0-0", "NOT_MEMBER", "2026-12-20T06:00:00Z", { workerId: "a" })])).toEqual([])
    expect(single([h("0-0", "NOT_MEMBER", "2026-12-20T06:00:00Z")])).toHaveLength(1)
  })

  it("קבוצה בלי תגובות שבועיים יוצאת מהרשימה", () => {
    const h = (at: string, comments: number): TeamHistory => ({ groupKey: "0-0", status: "PUBLISHED", at: new Date(at), jobKey: "x", workerId: "z", content: null, comments, inquiries: 0 })
    const single = (history: TeamHistory[]) => plan([worker("a")], { jobs: [jobs[0]], groups: groups.filter((g) => g.key === "0-0"), history }).tasks
    expect(single([h("2026-12-08T06:00:00Z", 0), h("2026-12-18T06:00:00Z", 0)])).toEqual([])
    expect(single([h("2026-12-08T06:00:00Z", 0), h("2026-12-18T06:00:00Z", 3)])).toHaveLength(1)
  })

  it("תמונות ברוטציה ופוסטים בלי תמונה; קישור לכל היותר 1 מתוך 6", () => {
    const { tasks } = plan([worker("a")], { perWorker: 12 })
    const list = byWorker(tasks, "a")
    expect(list.some((t) => t.imageTemplate === null)).toBe(true)
    for (let i = 1; i < list.length; i++) if (list[i].imageTemplate) expect(list[i].imageTemplate).not.toBe(list[i - 1].imageTemplate)
    expect(list.filter((t) => t.contactType === "link").length).toBeLessThanOrEqual(Math.ceil(list.length / 6))
    expect(new Set(list.map((t) => t.contactType)).size).toBeGreaterThanOrEqual(3)
  })

  it("משרה 'תקנים סגורים' לא מחולקת", () => {
    expect(plan([worker("a")], { jobs: [{ ...jobs[0], title: "לרישיון ב' התקנים כרגע סגורים." }] }).tasks).toEqual([])
  })
})
