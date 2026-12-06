import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  saveParsedJob: vi.fn(),
  pauseFacebookPublishingForPositions: vi.fn(),
  syncPositionToWebsite: vi.fn(),
  deactivatePositionOnWebsite: vi.fn(),
  prisma: {
    employer: {
      findUnique: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    position: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}))

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}))
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({
  authOptions: {},
}))
vi.mock("@/lib/prisma", () => ({
  prisma: mocks.prisma,
}))
vi.mock("@/lib/job-position-save", () => ({
  saveParsedJob: mocks.saveParsedJob,
}))
vi.mock("@/lib/facebook-publish-board", () => ({
  pauseFacebookPublishingForPositions: mocks.pauseFacebookPublishingForPositions,
}))
vi.mock("@/lib/twenty2jobs-sync", () => ({
  syncPositionToWebsite: mocks.syncPositionToWebsite,
  deactivatePositionOnWebsite: mocks.deactivatePositionOnWebsite,
}))

import { POST } from "@/app/api/positions/bulk-save/route"

function makeBulkSaveRequest(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/positions/bulk-save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("POST /api/positions/bulk-save — סנכרון אופליין אוטומטי וחסימת פייסבוק", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getServerSession.mockResolvedValue({ user: { id: "recruiter-1", email: "r@hr22.co.il" } })
    mocks.prisma.employer.findUnique.mockResolvedValue({ id: "emp-1", name: "סלע לוגיסטיקה" })
    mocks.prisma.position.findMany.mockResolvedValue([])
    mocks.prisma.position.updateMany.mockResolvedValue({ count: 0 })
    mocks.pauseFacebookPublishingForPositions.mockResolvedValue({ pausedSchedules: 0, revertedPosts: 0 })
    mocks.syncPositionToWebsite.mockResolvedValue({ success: true })
    mocks.deactivatePositionOnWebsite.mockResolvedValue({ success: true })
  })

  it("מעביר לאופליין משרות פעילות של הלקוח שלא הופיעו בעדכון, שומר על keepActivePositionIds ועוצר תזמוני פייסבוק", async () => {
    mocks.saveParsedJob
      .mockResolvedValueOnce({ status: "saved", id: "pos-new-1", title: "מלגזן בלוד" })
      .mockResolvedValueOnce({ status: "updated", id: "pos-existing-1", title: "מחסנאי באשדוד" })

    // אימות keepActivePositionIds שייך ללקוח (למשל משרה כפולה שהמגייס סימן skip)
    mocks.prisma.position.findMany
      .mockResolvedValueOnce([{ id: "pos-skipped-dup" }])
      // שאילתת המשרות הפעילות החסרות של הלקוח
      .mockResolvedValueOnce([
        { id: "pos-stale-1", title: "נהג חלוקה", location: "חיפה" },
        { id: "pos-stale-2", title: "נציג שירות", location: "תל אביב" },
      ])

    mocks.prisma.position.updateMany.mockResolvedValueOnce({ count: 2 })
    mocks.pauseFacebookPublishingForPositions.mockResolvedValueOnce({ pausedSchedules: 4, revertedPosts: 2 })

    const res = await POST(
      makeBulkSaveRequest({
        employerId: "emp-1",
        active: true,
        onDuplicate: "update",
        keepActivePositionIds: ["pos-skipped-dup", "foreign-pos-ignored"],
        jobs: [
          { title: "מלגזן בלוד", location: "לוד" },
          { title: "מחסנאי באשדוד", location: "אשדוד" },
        ],
      })
    )

    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toMatchObject({
      success: true,
      saved: 1,
      updated: 1,
      duplicates: 0,
      failed: 0,
      deactivated: 2,
      pausedFacebookSchedules: 4,
      deactivatedPositions: [
        { id: "pos-stale-1", title: "נהג חלוקה", location: "חיפה" },
        { id: "pos-stale-2", title: "נציג שירות", location: "תל אביב" },
      ],
    })

    // מוודא שהמשרות שנשמרו, עודכנו או נמצאות ב-keepActivePositionIds מוגנות מכיבוי
    const missingQuery = mocks.prisma.position.findMany.mock.calls[1][0]
    expect(missingQuery.where.employerId).toBe("emp-1")
    expect(missingQuery.where.active).toBe(true)
    expect(missingQuery.where.id.notIn.sort()).toEqual(
      ["pos-existing-1", "pos-new-1", "pos-skipped-dup"].sort()
    )

    // מוודא שמבוצע updateMany עם active=false ו-closedAt (לעולם לא delete!)
    expect(mocks.prisma.position.updateMany).toHaveBeenCalledTimes(1)
    const updateManyCall = mocks.prisma.position.updateMany.mock.calls[0][0]
    expect(updateManyCall.where).toEqual({ id: { in: ["pos-stale-1", "pos-stale-2"] } })
    expect(updateManyCall.data.active).toBe(false)
    expect(updateManyCall.data.closedAt).toBeInstanceOf(Date)

    // מוודא שתזמוני פייסבוק למשרות שכבו נעצרים מיד
    expect(mocks.pauseFacebookPublishingForPositions).toHaveBeenCalledWith(["pos-stale-1", "pos-stale-2"])
  })

  it("לא מכבה משרות קיימות כאשר המשתמש בוחר מצב הוספה בלבד (deactivateMissing=false)", async () => {
    mocks.saveParsedJob.mockResolvedValueOnce({ status: "saved", id: "pos-new-1", title: "פקחי תנועה" })

    const res = await POST(
      makeBulkSaveRequest({
        employerId: "emp-1",
        active: true,
        deactivateMissing: false,
        jobs: [{ title: "פקחי תנועה", location: "ירושלים" }],
      })
    )

    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.deactivated).toBe(0)
    expect(mocks.prisma.position.updateMany).not.toHaveBeenCalled()
    expect(mocks.pauseFacebookPublishingForPositions).not.toHaveBeenCalled()
  })

  it("לא מכבה משרות קיימות כברירת מחדל כאשר שומרים טיוטות לא פעילות (active=false)", async () => {
    mocks.saveParsedJob.mockResolvedValueOnce({ status: "saved", id: "pos-draft-1", title: "טיוטת משרה" })

    const res = await POST(
      makeBulkSaveRequest({
        employerId: "emp-1",
        active: false,
        jobs: [{ title: "טיוטת משרה" }],
      })
    )

    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.deactivated).toBe(0)
    expect(mocks.prisma.position.updateMany).not.toHaveBeenCalled()
  })

  it("כלל ברזל לבטיחות: לא מכבה אף משרה קיימת אם כל שמירות המשרות בקובץ נכשלו", async () => {
    mocks.saveParsedJob.mockResolvedValue({ status: "error", error: "שמירת המשרה נכשלה" })
    mocks.prisma.position.findMany.mockResolvedValueOnce([{ id: "pos-kept-1" }])

    const res = await POST(
      makeBulkSaveRequest({
        employerId: "emp-1",
        active: true,
        deactivateMissing: true,
        keepActivePositionIds: ["pos-kept-1"],
        jobs: [{ title: "משרה א" }, { title: "משרה ב" }],
      })
    )

    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.failed).toBe(2)
    expect(data.deactivated).toBe(0)
    expect(mocks.prisma.position.updateMany).not.toHaveBeenCalled()
    expect(mocks.pauseFacebookPublishingForPositions).not.toHaveBeenCalled()
  })

  it("תומך בסנכרון אופליין כאשר כל המשרות בקובץ סומנו בדילוג ככפילויות (jobs=[] עם keepActivePositionIds)", async () => {
    mocks.prisma.position.findMany
      .mockResolvedValueOnce([{ id: "pos-dup-1" }])
      .mockResolvedValueOnce([{ id: "pos-removed-1", title: "משרה שהסתיימה", location: "נתניה" }])
    mocks.prisma.position.updateMany.mockResolvedValueOnce({ count: 1 })
    mocks.pauseFacebookPublishingForPositions.mockResolvedValueOnce({ pausedSchedules: 1, revertedPosts: 1 })

    const res = await POST(
      makeBulkSaveRequest({
        employerId: "emp-1",
        active: true,
        deactivateMissing: true,
        keepActivePositionIds: ["pos-dup-1"],
        jobs: [],
      })
    )

    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.deactivated).toBe(1)
    expect(data.pausedFacebookSchedules).toBe(1)
    expect(mocks.prisma.position.updateMany).toHaveBeenCalledTimes(1)
  })
})
