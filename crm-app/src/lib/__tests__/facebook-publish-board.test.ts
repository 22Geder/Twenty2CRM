import { beforeEach, describe, it, expect, vi } from "vitest"

const prismaMock = vi.hoisted(() => ({
  position: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  facebookPost: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  facebookSchedule: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
}))

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))

import { computeBoard, selectGroupsForPosition, parseGroupIds, pickAutopilotCandidates, listAutopilotPairs, type BoardGroupInput, type BoardPositionInput, type BoardPostInput } from "../facebook-publish-board-core"
import { isPositionActiveForFacebook, pauseFacebookPublishingForPositions, pauseLegacyAutopilotBacklog, pauseStalePositionFacebookSchedules } from "../facebook-publish-board"
import { parseMemberCount } from "../facebook-playwright"

const group = (id: string, city: string | null, extra: Partial<BoardGroupInput> = {}): BoardGroupInput => ({
  id, name: `דרושים ${city ?? "ארצי"} ${id}`, city, isJobRelated: true, category: "GENERAL", active: true, ...extra,
})

const position = (id: string, title: string, location: string | null, employer = { id: "e1", name: "סלע" }, createdAt = "2026-01-01"): BoardPositionInput => ({
  id, title, description: null, location, createdAt: new Date(createdAt), employer,
})

const post = (positionId: string, extra: Partial<BoardPostInput> = {}): BoardPostInput => ({
  id: `post-${positionId}`, positionId, originalContent: "x", enhancedContent: null, useEnhanced: false, status: "DRAFT",
  suggestedGroupIds: null, schedules: [], publishLogs: [], ...extra,
})

const groups = [
  group("lod1", "לוד"), group("lod2", "לוד"), group("lod-general", "לוד", { isJobRelated: false }),
  group("haifa1", "חיפה"), group("inactive-lod", "לוד", { active: false }),
  group("nat-drivers", null, { category: "DRIVERS" }), group("nat-sales", null, { category: "SALES" }),
]

describe("selectGroupsForPosition", () => {
  it("משרה בלוד מקבלת את כל קבוצות הדרושים הפעילות של לוד בלבד", () => {
    const ids = selectGroupsForPosition(groups, "לוד", "GENERAL").map((g) => g.id)
    expect(ids.sort()).toEqual(["lod1", "lod2"])
  })

  it("מוסיף קבוצות ארציות מאותו תחום עיסוק", () => {
    const ids = selectGroupsForPosition(groups, "לוד", "DRIVERS").map((g) => g.id)
    expect(ids.sort()).toEqual(["lod1", "lod2", "nat-drivers"])
  })

  it("בלי עיר - רק ארציות לפי תחום, ובלי תחום כלום", () => {
    expect(selectGroupsForPosition(groups, null, "SALES").map((g) => g.id)).toEqual(["nat-sales"])
    expect(selectGroupsForPosition(groups, null, "GENERAL")).toEqual([])
  })

  it("בוחר רק את 5 הקבוצות עם הכי הרבה חברים של העיר", () => {
    const many = Array.from({ length: 25 }, (_, i) => group(`lod-${i}`, "לוד", { memberCount: (i + 1) * 1000 }))
    const picked = selectGroupsForPosition(many, "לוד", "GENERAL")
    expect(picked).toHaveLength(5)
    expect(picked.map((g) => g.memberCount)).toEqual([25000, 24000, 23000, 22000, 21000])
  })

  it("משלב עיר + תחום: גם קבוצות מכירות וגם קבוצות העיר נכנסות ל-5, גם כשקבוצות העיר גדולות יותר", () => {
    const pool = [
      ...Array.from({ length: 20 }, (_, i) => group(`lod-${i}`, "לוד", { memberCount: 50_000 + i })),
      ...Array.from({ length: 6 }, (_, i) => group(`sales-${i}`, null, { category: "SALES", memberCount: 1_000 + i })),
    ]
    const picked = selectGroupsForPosition(pool, "לוד", "SALES")
    expect(picked).toHaveLength(5)
    expect(picked.filter((g) => g.id.startsWith("sales-")).map((g) => g.id).sort()).toEqual(["sales-4", "sales-5"]) // 2 הגדולות מהתחום
    expect(picked.filter((g) => g.id.startsWith("lod-"))).toHaveLength(3)
    expect(picked[0].id).toBe("lod-19") // הגדולה ביותר ראשונה
  })

  it("קבוצת תחום ענקית עוקפת קבוצות עיר קטנות, אבל העיר עדיין מיוצגת", () => {
    const pool = [
      ...Array.from({ length: 12 }, (_, i) => group(`sales-${i}`, null, { category: "SALES", memberCount: 90_000 + i })),
      ...Array.from({ length: 5 }, (_, i) => group(`lod-${i}`, "לוד", { memberCount: 500 + i })),
    ]
    const picked = selectGroupsForPosition(pool, "לוד", "SALES")
    expect(picked).toHaveLength(5)
    expect(picked.filter((g) => g.id.startsWith("lod-"))).toHaveLength(2)
  })

  it("קבוצות בלי מספר חברים ידוע נכנסות רק אחרי הקבוצות שיש להן נתון", () => {
    const pool = [
      ...Array.from({ length: 8 }, (_, i) => group(`unknown-${i}`, "לוד")),
      ...Array.from({ length: 6 }, (_, i) => group(`known-${i}`, "לוד", { memberCount: 100 + i })),
    ]
    const picked = selectGroupsForPosition(pool, "לוד", "GENERAL").map((g) => g.id)
    expect(picked.every((id) => id.startsWith("known-"))).toBe(true)
    expect(picked).toHaveLength(5)
  })
})

describe("parseMemberCount", () => {
  it("מפענח פורמטים של פייסבוק בעברית ובאנגלית", () => {
    expect(parseMemberCount("קבוצה ציבורית · 45.2K חברים")).toBe(45200)
    expect(parseMemberCount("12,345 חברים")).toBe(12345)
    expect(parseMemberCount("\u200f1.2 אלף חברים\u200f")).toBe(1200)
    expect(parseMemberCount("Public group · 3.4M members")).toBe(3_400_000)
    expect(parseMemberCount("987 members")).toBe(987)
    expect(parseMemberCount("1 member")).toBe(1)
  })

  it("לא מנחש כשאין מספר צמוד למילה חברים", () => {
    expect(parseMemberCount("חברים")).toBeNull()
    expect(parseMemberCount("5\nחברים")).toBeNull()
    expect(parseMemberCount("")).toBeNull()
    expect(parseMemberCount(null)).toBeNull()
  })
})

describe("computeBoard", () => {
  const now = new Date("2026-02-01T10:00:00Z")

  it("מזהה עיר מה-location ומצרף קבוצות; מצב NEVER בלי פוסט", () => {
    const board = computeBoard([position("p1", "מלגזן", "לוד - אזור תעשייה")], groups, [], now)
    const entry = board.employers[0].positions[0]
    expect(entry.city).toBe("לוד")
    expect(entry.category).toBe("LOGISTICS")
    expect(entry.groups.map((g) => g.id).sort()).toEqual(["lod1", "lod2"])
    expect(entry.state).toBe("NEVER")
    expect(board.summary).toMatchObject({ totalPositions: 1, unpublished: 1, noGroups: 0 })
  })

  it("משרה בלי עיר מזוהה ובלי קבוצות ארציות -> NO_GROUPS", () => {
    const board = computeBoard([position("p1", "עובד כללי", "מרכז")], groups, [], now)
    expect(board.employers[0].positions[0].state).toBe("NO_GROUPS")
    expect(board.summary.noGroups).toBe(1)
  })

  it("מיון: טרם פורסם למעלה, פורסם למטה (הישן קודם), בתהליך אחריהם; מעסיקים לפי כמות לא-פורסם", () => {
    const positions = [
      position("pub-new", "א", "לוד", { id: "e1", name: "סלע" }, "2026-01-01"),
      position("pub-old", "ב", "לוד", { id: "e1", name: "סלע" }, "2026-01-02"),
      position("never", "ג", "לוד", { id: "e1", name: "סלע" }, "2026-01-03"),
      position("running", "ד", "לוד", { id: "e1", name: "סלע" }, "2026-01-04"),
      position("other-never", "ה", "חיפה", { id: "e2", name: "אלפא" }, "2026-01-05"),
      position("other-never2", "ו", "חיפה", { id: "e2", name: "אלפא" }, "2026-01-06"),
    ]
    const posts = [
      post("pub-new", { publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-20"), createdAt: new Date("2026-01-20"), groupId: "lod1" }] }),
      post("pub-old", { publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-10"), createdAt: new Date("2026-01-10"), groupId: "lod1" }] }),
      post("running", { schedules: [{ id: "s", active: true, status: "PENDING", nextRunAt: new Date("2026-02-01T11:00:00Z"), type: "ONCE" }] }),
    ]
    const board = computeBoard(positions, groups, posts, now)
    expect(board.employers.map((e) => e.employerName)).toEqual(["אלפא", "סלע"])
    const sela = board.employers[1]
    expect(sela.positions.map((p) => p.positionId)).toEqual(["never", "pub-old", "pub-new", "running"])
    expect(sela.positions[3].nextRunAt).toBe("2026-02-01T11:00:00.000Z")
    expect(board.summary).toMatchObject({ unpublished: 3, published: 2, inProgress: 1, publishedThisWeek: 0 })
  })

  it("פוסט עם קבוצות ידניות (suggestedGroupIds) גובר על הבחירה האוטומטית", () => {
    const board = computeBoard([position("p1", "נהג", "לוד")], groups, [post("p1", { suggestedGroupIds: JSON.stringify(["haifa1"]) })], now)
    const entry = board.employers[0].positions[0]
    expect(entry.groups.map((g) => g.id)).toEqual(["haifa1"])
    expect(entry.groupsOverridden).toBe(true)
  })

  it("מצב PUBLISHED גם כשיש תזמון מחזורי פעיל אחרי הצלחה", () => {
    const posts = [post("p1", {
      publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-31"), createdAt: new Date("2026-01-31"), groupId: "lod1" }],
      schedules: [{ id: "s", active: true, status: "PENDING", nextRunAt: new Date("2026-02-02"), type: "RECURRING" }],
    })]
    const entry = computeBoard([position("p1", "נהג", "לוד")], groups, posts, now).employers[0].positions[0]
    expect(entry.state).toBe("PUBLISHED")
    expect(entry.hasRecurring).toBe(true)
  })
})

describe("parseGroupIds", () => {
  it("מתמודד עם JSON שבור/לא מערך", () => {
    expect(parseGroupIds(null)).toBeNull()
    expect(parseGroupIds("{")).toBeNull()
    expect(parseGroupIds('{"a":1}')).toBeNull()
    expect(parseGroupIds('["a",1,"b"]')).toEqual(["a", "b"])
  })
})

describe("pickAutopilotCandidates", () => {
  const now = new Date("2026-02-01T10:00:00Z")
  const positions = [
    position("old-never", "א", "לוד", { id: "e1", name: "סלע" }, "2026-01-01"),
    position("new-never", "ב", "לוד", { id: "e2", name: "אלפא" }, "2026-01-30"),
    position("pub-recent", "ג", "לוד", { id: "e1", name: "סלע" }, "2026-01-02"),
    position("pub-stale", "ד", "לוד", { id: "e1", name: "סלע" }, "2026-01-03"),
    position("pub-oldest", "ה", "לוד", { id: "e1", name: "סלע" }, "2026-01-04"),
    position("queued", "ו", "לוד", { id: "e1", name: "סלע" }, "2026-01-31"),
    position("no-groups", "ז", null, { id: "e1", name: "סלע" }, "2026-02-01"),
  ]
  const posts = [
    post("pub-recent", { publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-31"), createdAt: new Date("2026-01-31"), groupId: "lod1" }] }),
    post("pub-stale", { publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-25"), createdAt: new Date("2026-01-25"), groupId: "lod1" }] }),
    post("pub-oldest", { publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-15"), createdAt: new Date("2026-01-15"), groupId: "lod1" }] }),
    post("queued", { schedules: [{ id: "s", active: true, status: "PENDING", nextRunAt: new Date("2026-02-01T11:00:00Z"), type: "ONCE" }] }),
  ]
  const board = computeBoard(positions, groups, posts, now)

  it("משרה חדשה שטרם פורסמה תמיד ראשונה; אחריה משרות שפורסמו הכי מזמן; מדלג על תור חי, טרי וללא קבוצות", () => {
    const picked = pickAutopilotCandidates(board, { now, republishAfterDays: 3, maxPositions: 10 })
    expect(picked.map((p) => p.positionId)).toEqual(["new-never", "old-never", "pub-oldest", "pub-stale"])
  })

  it("ברירת מחדל: משרה אחת לכל תקתוק", () => {
    expect(pickAutopilotCandidates(board, { now }).map((p) => p.positionId)).toEqual(["new-never"])
  })

  it("מחזיר ריק כשהכל טרי / בתור / בלי קבוצות", () => {
    const quiet = computeBoard([positions[2], positions[5], positions[6]], groups, posts, now)
    expect(pickAutopilotCandidates(quiet, { now, republishAfterDays: 3 })).toEqual([])
  })

  it("נותן עדיפות למשרה שעודכנה לאחרונה (updatedAt) גם מול משרה ישנה יותר שטרם פורסמה וגם בסבב פרסום חוזר", () => {
    const posList: BoardPositionInput[] = [
      { ...position("older-but-updated", "א", "לוד", { id: "e1", name: "סלע" }, "2026-01-05"), updatedAt: new Date("2026-01-31T12:00:00Z") },
      { ...position("created-mid", "ב", "לוד", { id: "e1", name: "סלע" }, "2026-01-20"), updatedAt: new Date("2026-01-20T00:00:00Z") },
      { ...position("pub-untouched", "ג", "לוד", { id: "e1", name: "סלע" }, "2026-01-01"), updatedAt: new Date("2026-01-01T00:00:00Z") },
      { ...position("pub-updated", "ד", "לוד", { id: "e1", name: "סלע" }, "2026-01-02"), updatedAt: new Date("2026-01-29T00:00:00Z") },
    ]
    const postList = [
      post("pub-untouched", { publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-10"), createdAt: new Date("2026-01-10"), groupId: "lod1" }] }),
      post("pub-updated", { publishLogs: [{ status: "SUCCESS", completedAt: new Date("2026-01-20"), createdAt: new Date("2026-01-20"), groupId: "lod1" }] }),
    ]
    const b = computeBoard(posList, groups, postList, now)
    const picked = pickAutopilotCandidates(b, { now, republishAfterDays: 3, maxPositions: 10 })
    expect(picked.map((p) => p.positionId)).toEqual(["older-but-updated", "created-mid", "pub-updated", "pub-untouched"])
  })
})

describe("listAutopilotPairs - (משרה, קבוצה) לפי כללי הקבוצות", () => {
  const now = new Date("2026-12-23T10:00:00Z")
  const many = [group("lod-big", "לוד", { memberCount: 90_000 }), group("lod-small", "לוד", { memberCount: 1_000 })]
  const positions = [position("new", "מלגזן", "לוד", undefined, "2026-12-20"), position("older", "מחסנאי", "לוד", undefined, "2026-12-01")]
  const board = computeBoard(positions, many, [], now)

  it("המשרה החדשה קודם, בקבוצה עם הניקוד הגבוה", () => {
    expect(listAutopilotPairs(board, [], { now }).map((p) => [p.position.positionId, p.groupId])).toEqual([["new", "lod-big"], ["older", "lod-big"]])
  })

  it("קבוצה שקיבלה פוסט היום או חסמה - לא נבחרת", () => {
    const logs = [{ status: "SUCCESS", errorMessage: null, createdAt: new Date("2026-12-23T06:00:00Z"), groupId: "lod-big", jobKey: "x" }]
    expect(listAutopilotPairs(board, logs, { now }).map((p) => p.groupId)).toEqual(["lod-small", "lod-small"])
    logs.push({ status: "SKIPPED", errorMessage: "GROUP_BANNED" as never, createdAt: new Date("2026-12-01T06:00:00Z"), groupId: "lod-small", jobKey: "x" })
    expect(listAutopilotPairs(board, logs, { now })).toEqual([])
  })
})

describe("חסימת משרות אופליין מפרסום בקבוצות פייסבוק", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("isPositionActiveForFacebook מתיר פוסט ידני ללא positionId ובודק active=true ו-closedAt=null למשרה מקושרת", async () => {
    expect(await isPositionActiveForFacebook(null)).toBe(true)
    expect(await isPositionActiveForFacebook(undefined)).toBe(true)
    expect(await isPositionActiveForFacebook("   ")).toBe(true)
    expect(prismaMock.position.findUnique).not.toHaveBeenCalled()

    prismaMock.position.findUnique.mockResolvedValueOnce({ active: true, closedAt: null })
    expect(await isPositionActiveForFacebook("pos-active")).toBe(true)

    prismaMock.position.findUnique.mockResolvedValueOnce({ active: false, closedAt: new Date("2026-12-01") })
    expect(await isPositionActiveForFacebook("pos-offline")).toBe(false)

    prismaMock.position.findUnique.mockResolvedValueOnce({ active: true, closedAt: new Date("2026-12-01") })
    expect(await isPositionActiveForFacebook("pos-closed")).toBe(false)

    prismaMock.position.findUnique.mockResolvedValueOnce(null)
    expect(await isPositionActiveForFacebook("pos-deleted")).toBe(false)
  })

  it("pauseFacebookPublishingForPositions עוצר תזמונים חיים עם POSITION_INACTIVE ומחזיר פוסטים SCHEDULED ל-DRAFT", async () => {
    expect(await pauseFacebookPublishingForPositions(["", "  "])).toEqual({
      pausedSchedules: 0,
      revertedPosts: 0,
    })

    prismaMock.facebookPost.findMany.mockResolvedValueOnce([{ id: "post-a" }, { id: "post-b" }])
    prismaMock.facebookSchedule.updateMany.mockResolvedValueOnce({ count: 3 })
    prismaMock.facebookPost.updateMany.mockResolvedValueOnce({ count: 1 })

    const res = await pauseFacebookPublishingForPositions(["pos-1", "pos-1", "pos-2"])
    expect(res).toEqual({ pausedSchedules: 3, revertedPosts: 1 })

    expect(prismaMock.facebookPost.findMany).toHaveBeenCalledWith({
      where: { positionId: { in: ["pos-1", "pos-2"] } },
      select: { id: true },
    })
    expect(prismaMock.facebookSchedule.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        postId: { in: ["post-a", "post-b"] },
        status: { notIn: ["COMPLETED", "FAILED"] },
      }),
      data: {
        active: false,
        status: "PAUSED",
        blockedReason: "POSITION_INACTIVE",
      },
    })
    expect(prismaMock.facebookPost.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["post-a", "post-b"] }, status: "SCHEDULED" },
      data: { status: "DRAFT" },
    })
  })

  it("pauseStalePositionFacebookSchedules מאתר תזמונים חיים של משרות שכבו ועוצר רק אותם", async () => {
    prismaMock.facebookPost.findMany
      .mockResolvedValueOnce([{ positionId: "pos-live" }, { positionId: "pos-dead" }])
      .mockResolvedValueOnce([{ id: "post-dead" }])
    prismaMock.position.findMany.mockResolvedValueOnce([{ id: "pos-live" }])
    prismaMock.facebookSchedule.updateMany.mockResolvedValueOnce({ count: 2 })
    prismaMock.facebookPost.updateMany.mockResolvedValueOnce({ count: 1 })

    const res = await pauseStalePositionFacebookSchedules()
    expect(res).toEqual({ pausedSchedules: 2 })
    expect(prismaMock.facebookPost.findMany).toHaveBeenNthCalledWith(2, {
      where: { positionId: { in: ["pos-dead"] } },
      select: { id: true },
    })
  })

  it("pauseLegacyAutopilotBacklog משהה תזמונים אוטומטיים ישנים שנערמו בפקק ומחזיר פוסטים ל-DRAFT", async () => {
    prismaMock.facebookSchedule.findMany.mockResolvedValueOnce([
      { id: "sched-old-1", postId: "post-1" },
      { id: "sched-old-2", postId: "post-2" },
    ])
    prismaMock.facebookSchedule.updateMany.mockResolvedValueOnce({ count: 2 })
    prismaMock.facebookPost.updateMany.mockResolvedValueOnce({ count: 2 })

    const res = await pauseLegacyAutopilotBacklog(new Date("2026-12-17T16:00:00.000Z"))
    expect(res).toEqual({ pausedSchedules: 2, revertedPosts: 2 })
    expect(prismaMock.facebookSchedule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["sched-old-1", "sched-old-2"] } },
      data: { active: false, status: "PAUSED", blockedReason: "QUEUE_RESET" },
    })
  })
})

