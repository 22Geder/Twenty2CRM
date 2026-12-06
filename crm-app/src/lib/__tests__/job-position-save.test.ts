import { beforeEach, describe, expect, it, vi } from "vitest"

const prismaMock = vi.hoisted(() => ({
  position: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  tag: { findFirst: vi.fn(), create: vi.fn() },
  employer: { findUnique: vi.fn() },
}))

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))

import { findDuplicatePosition, saveParsedJob } from "../job-position-save"
import type { ParsedJob } from "../job-import-parser"

const baseJob = (overrides: Partial<ParsedJob> = {}): ParsedJob => ({
  title: "נהג מונית",
  location: "חיפה",
  description: "תיאור",
  requirements: "• רישיון",
  employmentType: "משרה מלאה",
  salaryRange: "12,000 ₪",
  workHours: "",
  benefits: "",
  transportation: "",
  contactName: "דנה",
  contactEmail: "dana@example.co.il",
  tags: ["נהג", "מונית"],
  suggestedTags: [],
  openings: 2,
  originalText: "",
  confidence: 80,
  ...overrides,
})

describe("saveParsedJob", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    prismaMock.employer.findUnique.mockResolvedValue({ name: "UMI" })
    prismaMock.position.findFirst.mockResolvedValue(null)
    prismaMock.position.findUnique.mockResolvedValue(null)
    prismaMock.tag.findFirst.mockResolvedValue(null)
    let n = 0
    prismaMock.tag.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({ id: `new-${++n}-${data.name}` }))
    prismaMock.position.create.mockImplementation(async ({ data }: { data: { title: string } }) => ({ id: "pos-1", title: data.title }))
    prismaMock.position.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: { title: string } }) => ({
      id: where.id,
      title: data.title,
    }))
  })

  it("שומר עם כל השדות, contactEmail, recruiterId וערכי null לשדות ריקים", async () => {
    const result = await saveParsedJob(baseJob(), { employerId: "emp-1", recruiterId: "user-1", active: true })
    expect(result).toEqual({ status: "saved", id: "pos-1", title: "נהג מונית" })

    const data = prismaMock.position.create.mock.calls[0][0].data
    expect(data).toMatchObject({
      employerId: "emp-1",
      recruiterId: "user-1",
      contactEmail: "dana@example.co.il",
      contactName: "דנה",
      active: true,
      openings: 2,
      employmentType: "משרה מלאה",
      workHours: null,
      benefits: null,
      transportation: null,
    })
    const keywords = JSON.parse(data.keywords)
    expect(keywords).toEqual(expect.arrayContaining(["נהג מונית", "נהג", "UMI", "חיפה"]))
  })

  it("'לא צוין' נשמר כ-null וברירת מחדל active=false", async () => {
    await saveParsedJob(baseJob({ employmentType: "לא צוין" }), { employerId: "emp-1" })
    const data = prismaMock.position.create.mock.calls[0][0].data
    expect(data.employmentType).toBeNull()
    expect(data.active).toBe(false)
  })

  it("אימייל לא תקין לא נשמר", async () => {
    await saveParsedJob(baseJob({ contactEmail: "not-an-email" }), { employerId: "emp-1" })
    expect(prismaMock.position.create.mock.calls[0][0].data.contactEmail).toBeNull()
  })

  it("כפילות: מדלג ולא יוצר משרה", async () => {
    prismaMock.position.findFirst.mockResolvedValue({ id: "old-1", title: "נהג מונית", active: true })
    const result = await saveParsedJob(baseJob(), { employerId: "emp-1" })
    expect(result).toEqual({ status: "duplicate", id: "old-1", title: "נהג מונית" })
    expect(prismaMock.position.create).not.toHaveBeenCalled()
  })

  it("allowDuplicate יוצר גם כשיש כפילות", async () => {
    prismaMock.position.findFirst.mockResolvedValue({ id: "old-1", title: "נהג מונית", active: true })
    const result = await saveParsedJob(baseJob(), { employerId: "emp-1", allowDuplicate: true })
    expect(result.status).toBe("saved")
    expect(prismaMock.position.findFirst).not.toHaveBeenCalled()
  })

  it("onDuplicate='update' מעדכן משרה קיימת בלי למחוק אותה ובלי לדרוס שדות קיימים ב-null", async () => {
    prismaMock.position.findFirst.mockResolvedValue({ id: "existing-pos-7", title: "נהג מונית", active: false })
    prismaMock.position.findUnique.mockResolvedValue({
      id: "existing-pos-7",
      title: "נהג מונית",
      location: "חיפה",
      openings: 4,
      recruiterId: "recruiter-existing",
      tags: [{ name: "שירותיות" }],
    })

    const result = await saveParsedJob(
      baseJob({
        description: "תיאור מעודכן מקובץ Word",
        requirements: "",
        salaryRange: "",
        workHours: "07:00-16:00",
        benefits: "",
        transportation: "",
        contactName: "",
        contactEmail: "",
        openings: 1,
      }),
      {
        employerId: "emp-1",
        recruiterId: "user-new",
        active: true,
        onDuplicate: "update",
      }
    )

    expect(result).toEqual({ status: "updated", id: "existing-pos-7", title: "נהג מונית" })
    expect(prismaMock.position.create).not.toHaveBeenCalled()
    expect(prismaMock.position.update).toHaveBeenCalledTimes(1)

    const updateCall = prismaMock.position.update.mock.calls[0][0]
    expect(updateCall.where).toEqual({ id: "existing-pos-7" })
    expect(updateCall.data).toMatchObject({
      title: "נהג מונית",
      description: "תיאור מעודכן מקובץ Word",
      location: "חיפה",
      employmentType: "משרה מלאה",
      workHours: "07:00-16:00",
      active: true,
    })

    // שדות ריקים בחילוץ החדש אינם נשלחים כ-null כדי לא למחוק מידע קיים ב-DB
    expect(updateCall.data).not.toHaveProperty("requirements")
    expect(updateCall.data).not.toHaveProperty("salaryRange")
    expect(updateCall.data).not.toHaveProperty("benefits")
    expect(updateCall.data).not.toHaveProperty("transportation")
    expect(updateCall.data).not.toHaveProperty("contactName")
    expect(updateCall.data).not.toHaveProperty("contactEmail")
    // לא דורס מגייס קיים ולא מאפס 4 תקנים ל-1 ברירת מחדל
    expect(updateCall.data).not.toHaveProperty("recruiterId")
    expect(updateCall.data).not.toHaveProperty("openings")

    const mergedKeywords = JSON.parse(updateCall.data.keywords)
    expect(mergedKeywords).toEqual(expect.arrayContaining(["נהג מונית", "שירותיות", "חיפה"]))
    expect(updateCall.data.tags.connect.length).toBeGreaterThan(0)
  })

  it("onDuplicate='update' יוצר משרה חדשה אם לא קיימת כפילות אצל הלקוח", async () => {
    prismaMock.position.findFirst.mockResolvedValue(null)
    const result = await saveParsedJob(baseJob(), {
      employerId: "emp-1",
      active: true,
      onDuplicate: "update",
    })
    expect(result).toEqual({ status: "saved", id: "pos-1", title: "נהג מונית" })
    expect(prismaMock.position.create).toHaveBeenCalledTimes(1)
    expect(prismaMock.position.update).not.toHaveBeenCalled()
  })

  it("תגית קיימת בשימוש חוזר (ללא רגישות לאותיות) וחדשה נוצרת כ-POSITION עם צבע", async () => {
    prismaMock.tag.findFirst.mockImplementation(async ({ where }: { where: { name: { equals: string } } }) =>
      where.name.equals === "נהג" ? { id: "existing-tag" } : null)

    await saveParsedJob(baseJob(), { employerId: "emp-1" })

    expect(prismaMock.tag.findFirst.mock.calls[0][0].where.name).toEqual({ equals: "נהג", mode: "insensitive" })
    const created = prismaMock.tag.create.mock.calls.map((c) => c[0].data)
    expect(created.every((d: { type: string; color: string }) => d.type === "POSITION" && !!d.color)).toBe(true)
    expect(created.map((d: { name: string }) => d.name)).not.toContain("נהג")
    expect(created.map((d: { name: string }) => d.name)).toEqual(expect.arrayContaining(["מונית", "UMI", "חיפה", "משרה מלאה"]))

    const connect = prismaMock.position.create.mock.calls[0][0].data.tags.connect
    expect(connect).toContainEqual({ id: "existing-tag" })
  })

  it("מגביל ל-15 תגיות כולל אוטומטיות", async () => {
    const tags = Array.from({ length: 15 }, (_, i) => `תגית${i}`)
    await saveParsedJob(baseJob({ tags }), { employerId: "emp-1" })
    expect(prismaMock.position.create.mock.calls[0][0].data.tags.connect).toHaveLength(15)
  })

  it("חסר שם משרה: שגיאה ללא גישה ל-DB", async () => {
    const result = await saveParsedJob(baseJob({ title: "  " }), { employerId: "emp-1" })
    expect(result.status).toBe("error")
    expect(prismaMock.position.create).not.toHaveBeenCalled()
  })

  it("שגיאת DB מוחזרת כשגיאה כללית בלי פרטים פנימיים", async () => {
    prismaMock.position.create.mockRejectedValue(new Error("connection string postgres://secret"))
    const result = await saveParsedJob(baseJob(), { employerId: "emp-1" })
    expect(result).toEqual({ status: "error", error: "שמירת המשרה נכשלה" })
  })
  it("onDuplicate='update' עם active=true מאפס closedAt=null כדי להחזיר משרה מאופליין לפעילות", async () => {
    prismaMock.position.findFirst.mockResolvedValue({ id: "offline-pos-1", title: "נהג מונית", active: false })
    prismaMock.position.findUnique.mockResolvedValue({
      id: "offline-pos-1",
      title: "נהג מונית",
      location: "חיפה",
      openings: 1,
      recruiterId: "user-1",
      active: false,
      tags: [],
    })

    await saveParsedJob(baseJob(), {
      employerId: "emp-1",
      active: true,
      onDuplicate: "update",
    })

    const updateCall = prismaMock.position.update.mock.calls[0][0]
    expect(updateCall.data.active).toBe(true)
    expect(updateCall.data.closedAt).toBeNull()
  })

  it("onDuplicate='update' עם active=false על משרה פעילה מגדיר closedAt", async () => {
    prismaMock.position.findFirst.mockResolvedValue({ id: "active-pos-1", title: "נהג מונית", active: true })
    prismaMock.position.findUnique.mockResolvedValue({
      id: "active-pos-1",
      title: "נהג מונית",
      location: "חיפה",
      openings: 1,
      recruiterId: "user-1",
      active: true,
      tags: [],
    })

    await saveParsedJob(baseJob(), {
      employerId: "emp-1",
      active: false,
      onDuplicate: "update",
    })

    const updateCall = prismaMock.position.update.mock.calls[0][0]
    expect(updateCall.data.active).toBe(false)
    expect(updateCall.data.closedAt).toBeInstanceOf(Date)
  })
})

describe("findDuplicatePosition", () => {
  beforeEach(() => vi.resetAllMocks())

  it("מחפש לפי מעסיק ושם משרה ללא רגישות לאותיות ומתעדף משרה פעילה ועדכנית (orderBy)", async () => {
    prismaMock.position.findFirst.mockResolvedValue(null)
    await findDuplicatePosition("emp-1", " נהג מונית ", "חיפה")
    const callArg = prismaMock.position.findFirst.mock.calls[0][0]
    expect(callArg.where).toMatchObject({
      employerId: "emp-1",
      title: { equals: "נהג מונית", mode: "insensitive" },
      location: { equals: "חיפה", mode: "insensitive" },
    })
    expect(callArg.orderBy).toEqual([{ active: "desc" }, { updatedAt: "desc" }])
  })
})
