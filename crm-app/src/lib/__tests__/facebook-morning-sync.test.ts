import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  isRateLimited: vi.fn(() => false),
  syncFacebookGroupsAndPositions: vi.fn(),
  syncAllFacebookAccounts: vi.fn(),
}))

vi.mock("@/lib/facebook-rate-limit", () => ({ isRateLimited: mocks.isRateLimited }))
vi.mock("@/lib/facebook-morning-sync", () => ({
  syncFacebookGroupsAndPositions: mocks.syncFacebookGroupsAndPositions,
  syncAllFacebookAccounts: mocks.syncAllFacebookAccounts,
}))

import { GET } from "@/app/api/cron/facebook-morning-sync/route"

function makeRequest(secretHeader?: string) {
  return new NextRequest("http://localhost/api/cron/facebook-morning-sync", {
    headers: secretHeader !== undefined ? { "X-Cron-Secret": secretHeader } : {},
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = "test-cron-secret"
  mocks.isRateLimited.mockReturnValue(false)
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe("GET /api/cron/facebook-morning-sync", () => {
  it("מחזיר 401 ללא X-Cron-Secret תקין", async () => {
    const res = await GET(makeRequest("wrong"))
    expect(res.status).toBe(401)
  })

  it("מדלג כשהסנכרון רץ לאחרונה (rate limit)", async () => {
    mocks.isRateLimited.mockReturnValueOnce(true)
    const res = await GET(makeRequest("test-cron-secret"))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toEqual({ skipped: true, reason: "RATE_LIMITED" })
  })

  it("מריץ סנכרון קבוצות + משרות ומחזיר את מספרי הסנכרון", async () => {
    mocks.syncAllFacebookAccounts.mockResolvedValueOnce({ accounts: [{ accountId: "acc-1", ok: true, syncedGroupsCount: 42 }], primary: {
      ok: true,
      syncedGroupsCount: 42,
      autoTemplatesCount: 14,
      positionsSynced: {
        activePositions: 18,
        createdPosts: 3,
        refreshedPosts: 2,
        readyWithGroups: 16,
      },
      syncedAt: "2026-12-02T05:30:00.000Z",
    } })

    const res = await GET(makeRequest("test-cron-secret"))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toMatchObject({
      syncedCount: 42,
      autoTemplatesCount: 14,
      positionsSynced: {
        activePositions: 18,
        createdPosts: 3,
        refreshedPosts: 2,
        readyWithGroups: 16,
      },
    })
  })

  it("מדווח skipped כשאין חשבון פייסבוק מחובר", async () => {
    mocks.syncAllFacebookAccounts.mockResolvedValueOnce({ accounts: [], primary: {
      ok: false,
      reason: "NOT_CONNECTED",
      error: "אין חשבון פייסבוק מחובר",
    } })

    const res = await GET(makeRequest("test-cron-secret"))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toMatchObject({ skipped: true, reason: "NOT_CONNECTED" })
  })
})
