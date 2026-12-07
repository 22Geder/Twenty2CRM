import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"

const mockRequireAdminSession = vi.fn()
const mockSetOutreachAutomationSettings = vi.fn()
const mockStartOutreachForLeads = vi.fn()
const mockRescheduleQueuedClientEmails = vi.fn()
const mockProcessDueClientEmailOutreachQueue = vi.fn()
const mockFindFirst = vi.fn()
const mockUpdate = vi.fn()

vi.mock("@/lib/require-admin", () => ({
  requireAdminSession: (...args: unknown[]) => mockRequireAdminSession(...args),
}))

vi.mock("@/lib/client-outreach-settings", () => ({
  setOutreachAutomationSettings: (...args: unknown[]) => mockSetOutreachAutomationSettings(...args),
}))

vi.mock("@/lib/client-lead-run", () => ({
  startOutreachForLeads: (...args: unknown[]) => mockStartOutreachForLeads(...args),
}))

vi.mock("@/lib/client-email-outreach-queue", () => ({
  DEFAULT_DAILY_START_HOUR: 8,
  DEFAULT_DAILY_END_HOUR: 19,
  getIsraelParts: () => ({ year: 2026, month: 12, day: 7, hour: 10, minute: 30, second: 0 }),
  isIsraelWorkDay: () => true,
  rescheduleQueuedClientEmails: (...args: unknown[]) => mockRescheduleQueuedClientEmails(...args),
  processDueClientEmailOutreachQueue: (...args: unknown[]) => mockProcessDueClientEmailOutreachQueue(...args),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    clientEmailOutreachQueueItem: {
      findFirst: (...args: unknown[]) => mockFindFirst(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
    },
  },
}))

import { POST } from "@/app/api/client-leads/email-autopilot/route"

describe("POST /api/client-leads/email-autopilot", () => {
  const originalCronSecret = process.env.CRON_SECRET

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = "test-secret-123"
  })

  afterEach(() => {
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = originalCronSecret
  })

  it("מחזיר 401 ללא הרשאת אדמין וללא X-Cron-Secret תקין", async () => {
    mockRequireAdminSession.mockResolvedValue({ session: null, error: "Unauthorized", status: 401 })

    const req = new NextRequest("http://localhost/api/client-leads/email-autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it("מפעיל טייס אוטומטי למיילים, מכניס לידים בלי לגעת בשיחות, מושך מייל ראשון ושולח מיד", async () => {
    mockRequireAdminSession.mockResolvedValue({ session: { user: { id: "u1", role: "ADMIN" } } })
    mockSetOutreachAutomationSettings.mockResolvedValue({ emailPaused: false, callPaused: true })
    mockStartOutreachForLeads.mockResolvedValue({
      selected: 120,
      emailQueued: 45,
      emailAlreadyQueued: 10,
      emailAlreadySent: 50,
      callQueued: 0,
      callAlreadyQueued: 0,
      callAlreadyDone: 0,
      notRelevant: 15,
      firstEmailAt: new Date("2026-12-07T08:35:00Z"),
      lastEmailAt: new Date("2026-12-08T10:00:00Z"),
      truncated: false,
    })
    const futureDate = new Date(Date.now() + 5 * 60_000)
    mockRescheduleQueuedClientEmails.mockResolvedValue({
      rescheduled: 55,
      firstScheduledAt: futureDate,
      lastScheduledAt: new Date("2026-12-08T10:00:00Z"),
    })
    mockFindFirst.mockResolvedValue({ id: "q1", scheduledAt: futureDate })
    mockUpdate.mockResolvedValue({ id: "q1" })
    mockProcessDueClientEmailOutreachQueue.mockResolvedValue({
      processed: 1,
      sent: 1,
      failed: 0,
      skipped: 0,
    })

    const req = new NextRequest("http://localhost/api/client-leads/email-autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    })
    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mockSetOutreachAutomationSettings).toHaveBeenCalledWith({ emailPaused: false })
    expect(mockStartOutreachForLeads).toHaveBeenCalledWith({}, { email: true, call: false })
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "q1" } })
    )
    expect(mockProcessDueClientEmailOutreachQueue).toHaveBeenCalledTimes(1)
    expect(body.enabled).toBe(true)
    expect(body.emailQueued).toBe(45)
    expect(body.immediate.sent).toBe(1)
  })

  it("מאפשר הפעלה עם X-Cron-Secret תקין", async () => {
    mockSetOutreachAutomationSettings.mockResolvedValue({ emailPaused: false })
    mockStartOutreachForLeads.mockResolvedValue({
      selected: 0,
      emailQueued: 0,
      emailAlreadyQueued: 0,
      emailAlreadySent: 0,
      callQueued: 0,
      callAlreadyQueued: 0,
      callAlreadyDone: 0,
      notRelevant: 0,
      firstEmailAt: null,
      lastEmailAt: null,
      truncated: false,
    })
    mockRescheduleQueuedClientEmails.mockResolvedValue({
      rescheduled: 0,
      firstScheduledAt: null,
      lastScheduledAt: null,
    })
    mockProcessDueClientEmailOutreachQueue.mockResolvedValue({
      processed: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
    })

    const req = new NextRequest("http://localhost/api/client-leads/email-autopilot", {
      method: "POST",
      headers: { "X-Cron-Secret": "test-secret-123" },
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(mockRequireAdminSession).not.toHaveBeenCalled()
  })

  it("משהה את שליחת המיילים כאשר enabled=false", async () => {
    mockRequireAdminSession.mockResolvedValue({ session: { user: { id: "u1", role: "ADMIN" } } })
    mockSetOutreachAutomationSettings.mockResolvedValue({ emailPaused: true })

    const req = new NextRequest("http://localhost/api/client-leads/email-autopilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    })
    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({ enabled: false, emailPaused: true })
    expect(mockStartOutreachForLeads).not.toHaveBeenCalled()
  })
})
