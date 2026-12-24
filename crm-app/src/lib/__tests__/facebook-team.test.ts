import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  prisma: { facebookTeamTask: { findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() }, user: { findMany: vi.fn() } },
  alert: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }))
vi.mock("@/lib/facebook-publish-history", () => ({ alertFacebookProblem: mocks.alert, loadPublishHistory: vi.fn(), isShabbatApproved: vi.fn() }))

import { listTeamTasks, updateTeamTask } from "../facebook-team"

const task = { id: "t1", day: "2026-12-24", workerId: "w1", status: "PLANNED", publishedAt: null as Date | null, note: null }
const now = new Date("2026-12-24T10:00:00Z")

beforeEach(() => {
  vi.resetAllMocks()
  mocks.prisma.facebookTeamTask.update.mockResolvedValue({})
  mocks.prisma.facebookTeamTask.updateMany.mockResolvedValue({})
  mocks.prisma.facebookTeamTask.findMany.mockResolvedValue([])
  mocks.prisma.user.findMany.mockResolvedValue([{ id: "w1", name: "דור" }])
})

describe("לוח צוות - שרת", () => {
  it("משימה שדולגה נשארת בלוח; משימה שהוחלפה בחלוקה מחדש מוסתרת", async () => {
    mocks.prisma.facebookTeamTask.findMany.mockResolvedValue([
      { ...task, id: "a", status: "SKIPPED" },
      { ...task, id: "b", status: "SKIPPED", note: "REPLANNED" },
    ])
    expect((await listTeamTasks("2026-12-24")).map((t) => t.id)).toEqual(["a"])
  })

  it("פורסם - נרשמת שעה; ביטול סימון - מנקה אותה", async () => {
    await updateTeamTask(task as never, { status: "PUBLISHED" }, "דור", now)
    expect(mocks.prisma.facebookTeamTask.update).toHaveBeenLastCalledWith({ where: { id: "t1" }, data: { status: "PUBLISHED", publishedAt: now } })
    await updateTeamTask({ ...task, status: "PUBLISHED", publishedAt: now } as never, { status: "PLANNED" }, "דור", now)
    expect(mocks.prisma.facebookTeamTask.update).toHaveBeenLastCalledWith({ where: { id: "t1" }, data: { status: "PLANNED", publishedAt: null } })
  })

  it("חסימה: שאר המשימות של היום מתבטלות ונשלחת התראה עם מה שפייסבוק כתב", async () => {
    await updateTeamTask(task as never, { status: "ACCOUNT_BLOCKED", note: "מהר מדי" }, "דור", now)
    expect(mocks.prisma.facebookTeamTask.updateMany).toHaveBeenCalledWith({ where: { workerId: "w1", day: "2026-12-24", status: "PLANNED" }, data: { status: "SKIPPED", note: "ACCOUNT_BLOCKED" } })
    expect(mocks.alert).toHaveBeenCalledWith("דור נחסם בפייסבוק", expect.stringContaining("מהר מדי"))
  })
})
