import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const model = () => ({ findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() })
  return {
    prisma: {
      facebookModuleSettings: model(), facebookAccount: model(), facebookSchedule: model(), facebookPublishLog: model(),
      facebookPost: model(), facebookGroup: model(), position: model(), user: model(), notification: model(),
    },
    publishPostToGroup: vi.fn(),
    renderPostImage: vi.fn(),
    sendCrmEmail: vi.fn(),
    listCandidates: vi.fn(),
    ensureReadyPostById: vi.fn(),
    isPositionActive: vi.fn(),
    pausePositions: vi.fn(),
  }
})

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }))
vi.mock("@/lib/facebook-session-crypto", () => ({ decryptFacebookSession: () => "{}" }))
vi.mock("@/lib/email-sender", () => ({ sendCrmEmail: mocks.sendCrmEmail }))
vi.mock("@/lib/facebook-playwright", () => ({
  launchFacebookBrowser: vi.fn(async () => ({ close: vi.fn().mockResolvedValue(undefined) })),
  createFacebookContext: vi.fn(async () => ({})),
  publishPostToGroup: mocks.publishPostToGroup,
  randomDelayMs: () => 0,
  sleep: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/lib/facebook-post-image", () => ({ pickImageTemplate: () => "blue", renderPostImage: mocks.renderPostImage }))
vi.mock("@/lib/facebook-publish-board", () => ({
  listAutopilotPostCandidates: mocks.listCandidates,
  ensureReadyPostById: mocks.ensureReadyPostById,
  isPositionActiveForFacebook: mocks.isPositionActive,
  pauseFacebookPublishingForPositions: mocks.pausePositions,
  AUTOPILOT_QUEUE_CUTOVER_ISO: "2026-12-01T00:00:00.000Z",
}))

import { GET } from "@/app/api/cron/facebook-publish/route"

const request = (secret = "s") => new NextRequest("http://localhost/api/cron/facebook-publish", { headers: { "X-Cron-Secret": secret } })
const settings = { id: "set", active: true, dailyPublishLimit: 120, autopilotEnabled: true, autopilotRepublishAfterDays: 3, maxRunDurationMinutes: 20 }
const account = { id: "acc-1", status: "CONNECTED", encryptedSession: "v1.a.b.c", isPublishing: false, publishingLockedAt: null, connectedById: "user-1", publishesToday: 0, lastUsedAt: null }
const manualPost = { id: "post-1", source: "MANUAL", positionId: null, originalContent: "מחפשים נהג חלוקה לאזור המרכז", enhancedContent: null, useEnhanced: false, mediaUrls: null, status: "SCHEDULED", createdById: "user-1" }
const scheduleRow = (groupIds: string[], post: Record<string, unknown> = manualPost) => ({
  id: "sched-1", postId: post.id, post, groupIds: JSON.stringify(groupIds), type: "ONCE", recurrenceRule: null, nextRunAt: new Date("2026-12-23T07:00:00Z"), createdAt: new Date("2026-12-23T07:00:00Z"),
})
const entry = (createdAt: string, extra: Record<string, unknown> = {}) => ({
  status: "SUCCESS", errorMessage: null, createdAt: new Date(createdAt), groupId: "gx", content: null, imageRef: null, postId: "other", post: { positionId: null }, ...extra,
})

let history: ReturnType<typeof entry>[] = []

const run = async () => (await GET(request())).json()

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-23T10:00:00Z")) // יום רביעי 12:00 בישראל
  process.env.CRON_SECRET = "s"
  history = []
  mocks.prisma.facebookModuleSettings.findFirst.mockResolvedValue(settings)
  mocks.prisma.facebookModuleSettings.update.mockResolvedValue({})
  mocks.prisma.facebookAccount.findMany.mockResolvedValue([account])
  mocks.prisma.facebookAccount.update.mockResolvedValue({})
  mocks.prisma.facebookPublishLog.findMany.mockImplementation(async (args: { where: { scheduleId?: string } }) => (args.where.scheduleId ? [] : history))
  mocks.prisma.facebookPublishLog.create.mockResolvedValue({ id: "log-1" })
  mocks.prisma.facebookPublishLog.update.mockResolvedValue({})
  mocks.prisma.facebookSchedule.findMany.mockResolvedValue([scheduleRow(["g1", "g2", "g3"])])
  mocks.prisma.facebookSchedule.update.mockResolvedValue({})
  mocks.prisma.facebookSchedule.updateMany.mockResolvedValue({})
  mocks.prisma.facebookSchedule.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "auto-1", ...data, recurrenceRule: null, createdAt: new Date() }))
  mocks.prisma.facebookPost.update.mockResolvedValue({})
  mocks.prisma.facebookGroup.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id })))
  mocks.prisma.facebookGroup.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: `קבוצה ${where.id}`, url: `https://www.facebook.com/groups/${where.id}/`, memberCount: 10 }))
  mocks.prisma.facebookGroup.update.mockResolvedValue({})
  mocks.prisma.user.findMany.mockResolvedValue([{ id: "admin-1" }])
  mocks.prisma.notification.create.mockResolvedValue({})
  mocks.prisma.notification.findFirst.mockResolvedValue(null)
  mocks.publishPostToGroup.mockResolvedValue({ success: true, mediaAttached: true })
  mocks.renderPostImage.mockResolvedValue("/tmp/does-not-exist.png")
  mocks.listCandidates.mockResolvedValue([])
  mocks.isPositionActive.mockResolvedValue(true)
  mocks.pausePositions.mockResolvedValue({})
  mocks.sendCrmEmail.mockResolvedValue({ method: "resend" })
})

afterEach(() => {
  vi.useRealTimers()
  delete process.env.CRON_SECRET
})

describe("cron facebook-publish - שערים", () => {
  it("401 בלי סוד נכון", async () => {
    expect((await GET(request("x"))).status).toBe(401)
  })

  it("MODULE_DISABLED / NOT_CONNECTED / ALREADY_RUNNING", async () => {
    mocks.prisma.facebookModuleSettings.findFirst.mockResolvedValueOnce({ ...settings, active: false })
    expect((await run()).reason).toBe("MODULE_DISABLED")
    mocks.prisma.facebookAccount.findMany.mockResolvedValueOnce([])
    expect((await run()).reason).toBe("NOT_CONNECTED")
    mocks.prisma.facebookAccount.findMany.mockResolvedValueOnce([{ ...account, isPublishing: true, publishingLockedAt: new Date() }])
    expect((await run()).reason).toBe("ALREADY_RUNNING")
  })

  it("48 שעות אחרי חסימה - לא נוגעים בפייסבוק", async () => {
    history = [entry("2026-12-23T00:01:00Z", { status: "FAILED", errorMessage: "ACCOUNT_RESTRICTED: DIALOG_STILL_OPEN" })]
    const body = await run()
    expect(body.reason).toBe("ACCOUNT_RESTRICTED")
    expect(body.resumesAt).toBe("2026-12-25T00:01:00.000Z")
    expect(mocks.publishPostToGroup).not.toHaveBeenCalled()
  })

  it("שבת - רק באישור", async () => {
    vi.setSystemTime(new Date("2026-12-26T10:00:00Z"))
    expect((await run()).reason).toBe("SHABBAT_OR_HOLIDAY")
    mocks.prisma.notification.findFirst.mockResolvedValue({ data: JSON.stringify({ until: "2026-12-27T00:00:00Z" }) })
    expect((await run()).successCount).toBe(1)
  })

  it("מחוץ ל-07:00-21:00", async () => {
    vi.setSystemTime(new Date("2026-12-23T04:00:00Z"))
    expect((await run()).reason).toBe("OUTSIDE_PUBLISH_WINDOW")
  })

  it("12 ביום - גם אם בהגדרות נשמר 120", async () => {
    history = Array.from({ length: 12 }, () => entry("2026-12-23T06:00:00Z"))
    const body = await run()
    expect(body.reason).toBe("DAILY_LIMIT_REACHED")
    expect(body.dailyLimit).toBe(12)
  })

  it("מרווח: לפני 45 דקות מהפוסט האחרון לא מפרסמים", async () => {
    history = [entry("2026-12-23T09:40:00Z")]
    expect((await run()).reason).toBe("PACING")
    expect(mocks.publishPostToGroup).not.toHaveBeenCalled()
  })
})

describe("cron facebook-publish - פרסום", () => {
  it("פוסט אחד לריצה, נשמר ביומן עם הטקסט, הנוסח, והתזמון נשאר ממתין", async () => {
    const body = await run()
    expect(body.successCount).toBe(1)
    expect(mocks.publishPostToGroup).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.facebookPublishLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ groupId: "g1", variant: "manual", content: expect.stringContaining("נהג חלוקה") }) })
    expect(mocks.prisma.facebookSchedule.update).toHaveBeenLastCalledWith({ where: { id: "sched-1" }, data: { status: "PENDING" } })
    expect(mocks.prisma.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: "user-1", title: "להגיב לתגובות בפוסט" }) })
  })

  it("קבוצה שכבר קיבלה היום פוסט - עוברים לקבוצה הבאה", async () => {
    history = [entry("2026-12-23T06:00:00Z", { groupId: "g1" })]
    await run()
    expect(mocks.publishPostToGroup.mock.calls[0][1]).toBe("https://www.facebook.com/groups/g2/")
  })

  it("טקסט דומה מדי לפוסט מהיום - לא מפרסמים", async () => {
    history = [entry("2026-12-23T06:00:00Z", { content: manualPost.originalContent })]
    expect((await run()).reason).toBe("NO_ELIGIBLE_POST")
    expect(mocks.publishPostToGroup).not.toHaveBeenCalled()
  })

  it("משרה באופליין - משהים", async () => {
    mocks.prisma.facebookSchedule.findMany.mockResolvedValue([scheduleRow(["g1"], { ...manualPost, positionId: "pos-1" })])
    mocks.isPositionActive.mockResolvedValue(false)
    await run()
    expect(mocks.pausePositions).toHaveBeenCalledWith(["pos-1"])
    expect(mocks.publishPostToGroup).not.toHaveBeenCalled()
  })

  it("טייס אוטומטי: מתזמן (משרה, קבוצה אחת) עם נוסח אקראי ותמונה", async () => {
    mocks.prisma.facebookSchedule.findMany.mockResolvedValue([])
    mocks.listCandidates.mockResolvedValue([{ kind: "job", positionId: "pos-1", groupId: "g7", title: "מלגזן" }])
    mocks.ensureReadyPostById.mockResolvedValue({ id: "post-a" })
    mocks.prisma.facebookPost.findUnique.mockResolvedValue({ ...manualPost, id: "post-a", source: "AUTO_POSITION", positionId: "pos-1", originalContent: "🚨 דרושים/ות בלוד – מלגזן", status: "DRAFT" })
    mocks.prisma.position.findUnique.mockResolvedValue({ title: "מלגזן", description: "רישיון מלגזה", location: "לוד", salaryRange: null, employmentType: null, workHours: null, benefits: null, transportation: null, recruiterId: "rec-1", employer: { name: "סלע" } })
    const body = await run()
    expect(body.successCount).toBe(1)
    expect(mocks.prisma.facebookSchedule.create).toHaveBeenCalledWith({ data: expect.objectContaining({ groupIds: JSON.stringify(["g7"]) }) })
    const data = mocks.prisma.facebookPublishLog.create.mock.calls[0][0].data
    expect(data.variant).toMatch(/^t\d-b\d-c\d$/)
    expect(data.imageRef).toBe("blue")
    expect(data.content).not.toContain("סלע")
    expect(mocks.prisma.facebookSchedule.update).toHaveBeenLastCalledWith({ where: { id: "auto-1" }, data: { status: "COMPLETED" } })
    expect(mocks.prisma.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: "rec-1" }) })
  })
})

describe("cron facebook-publish - חסימות", () => {
  it("אזהרה של פייסבוק - עצירה והתראה מיידית לאבירן במייל", async () => {
    mocks.publishPostToGroup.mockResolvedValue({ success: false, error: "FACEBOOK_WARNING: מהר מדי" })
    const body = await run()
    expect(body.blocked).toBe(true)
    expect(mocks.sendCrmEmail).toHaveBeenCalledWith(expect.objectContaining({ to: ["office@hr22group.com"] }))
  })

  it("שני 'הדיאלוג נשאר פתוח' רצופים = חסימה של החשבון", async () => {
    history = [entry("2026-12-23T07:00:00Z", { status: "FAILED", errorMessage: "DIALOG_STILL_OPEN: x" })]
    mocks.publishPostToGroup.mockResolvedValue({ success: false, error: "DIALOG_STILL_OPEN: y" })
    await run()
    expect(mocks.prisma.facebookPublishLog.update).toHaveBeenCalledWith({ where: { id: "log-1" }, data: expect.objectContaining({ errorMessage: "ACCOUNT_RESTRICTED: DIALOG_STILL_OPEN: y" }) })
  })

  it("checkpoint - מנתקים את החשבון ומשהים תזמונים", async () => {
    mocks.publishPostToGroup.mockResolvedValue({ success: false, blocked: true, error: "BLOCKED_INDICATOR: /checkpoint/" })
    await run()
    expect(mocks.prisma.facebookAccount.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SUSPECTED_BLOCKED" }) }))
    expect(mocks.prisma.facebookSchedule.updateMany).toHaveBeenCalled()
  })
})