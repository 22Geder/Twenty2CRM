import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  prisma: {
    employer: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    position: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    tag: { findFirst: vi.fn(), create: vi.fn() },
    activityLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))

import {
  closeJob, closeJobSchema, createJob, createJobSchema, isSameJob,
  normalizeJobKey, updateJob, updateJobSchema,
} from '@/lib/muse-job-write'

const employer = { id: 'emp-1', name: 'מעסיק בדיקה', email: 'hr@example.com' }
const jobRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'job-1', title: 'מחסנאי/ת', description: null, requirements: null, location: 'אשדוד',
  salaryRange: '48 ש"ח', employmentType: null, employerId: 'emp-1', active: true,
  openings: 2, priority: 0, contactEmail: null, contactName: null, workHours: null,
  benefits: null, transportation: null,
  createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-02'), closedAt: null,
  employer: { id: 'emp-1', name: employer.name },
  tags: [],
  ...overrides,
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mocks.prisma))
  mocks.prisma.activityLog.create.mockResolvedValue({ id: 'log-1' })
  mocks.prisma.employer.findUnique.mockResolvedValue(employer)
  mocks.prisma.employer.findMany.mockResolvedValue([])
  mocks.prisma.position.findMany.mockResolvedValue([])
  mocks.prisma.tag.findFirst.mockResolvedValue(null)
  mocks.prisma.tag.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({ id: `tag-${data.name}` }))
})

describe('muse job write schemas', () => {
  it('requires approved=true literally', () => {
    expect(createJobSchema.safeParse({ action: 'create_job', title: 'מחסנאי', city: 'אשדוד', employerId: 'emp-1' }).success).toBe(false)
    expect(createJobSchema.safeParse({ action: 'create_job', approved: false, title: 'מחסנאי', city: 'אשדוד', employerId: 'emp-1' }).success).toBe(false)
    expect(updateJobSchema.safeParse({ action: 'update_job', jobId: 'job-1', openings: 3 }).success).toBe(false)
    expect(closeJobSchema.safeParse({ action: 'close_job', approved: true, jobId: 'job-1' }).success).toBe(true)
  })

  it('validates openings and title/city lengths', () => {
    const base = { action: 'create_job', approved: true, title: 'מחסנאי', city: 'אשדוד', employerId: 'emp-1' }
    expect(createJobSchema.safeParse({ ...base, openings: 0 }).success).toBe(false)
    expect(createJobSchema.safeParse({ ...base, openings: 2.5 }).success).toBe(false)
    expect(createJobSchema.safeParse({ ...base, title: 'א' }).success).toBe(false)
  })

  it('validates tags[] on create/update and still requires approved', () => {
    const base = { action: 'create_job', approved: true, title: 'מחסנאי', city: 'אשדוד', employerId: 'emp-1' }
    expect(createJobSchema.safeParse({ ...base, tags: ['מחסן', 'מלגזה'] }).success).toBe(true)
    expect(createJobSchema.safeParse({ ...base, tags: 'מחסן' }).success).toBe(false)
    expect(createJobSchema.safeParse({ ...base, tags: ['א'] }).success).toBe(false)
    expect(createJobSchema.safeParse({ ...base, tags: Array.from({ length: 31 }, (_, i) => `תג${i}`) }).success).toBe(false)
    expect(updateJobSchema.safeParse({ action: 'update_job', jobId: 'job-1', tags: ['מחסן'] }).success).toBe(false)
    expect(updateJobSchema.safeParse({ action: 'update_job', approved: true, jobId: 'job-1', tags: ['מחסן'] }).success).toBe(true)
  })

  it('normalizes titles/cities for dedupe', () => {
    expect(normalizeJobKey('  מחסנאי/ת  -  לילה ')).toBe('מחסנאי ת לילה')
    expect(isSameJob({ title: 'מחסנאי/ת', location: 'אשדוד' }, { title: 'מחסנאי ת', location: ' אשדוד ' })).toBe(true)
    expect(isSameJob({ title: 'מחסנאי', location: 'אשדוד' }, { title: 'מחסנאי', location: 'חיפה' })).toBe(false)
  })
})

describe('create_job', () => {
  it('dedupes employer+title+city without writing', async () => {
    mocks.prisma.position.findMany.mockResolvedValue([jobRow()])
    const res = await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerId: 'emp-1', title: 'מחסנאי ת', city: 'אשדוד', openings: 5,
    }))
    expect(res).toMatchObject({ ok: true, created: false, deduped: true })
    expect(mocks.prisma.position.create).not.toHaveBeenCalled()
    expect(mocks.prisma.activityLog.create).not.toHaveBeenCalled()
  })

  it('creates job for existing employer and audits before/after', async () => {
    mocks.prisma.position.create.mockResolvedValue(jobRow({ id: 'job-2' }))
    const res = await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerId: 'emp-1', title: 'מלגזן/ית', city: 'אשדוד',
      salary: '55 ש"ח לשעה', requirements: 'רישיון מלגזה', openings: 3,
    }))
    expect(res).toMatchObject({ ok: true, httpStatus: 201, created: true, deduped: false })
    expect(mocks.prisma.position.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ title: 'מלגזן/ית', location: 'אשדוד', salaryRange: '55 ש"ח לשעה', openings: 3, active: true, closedAt: null }),
    }))
    const audit = mocks.prisma.activityLog.create.mock.calls[0][0]
    expect(audit.data.type).toBe('MUSE_CREATE_JOB')
    expect(JSON.parse(audit.data.metadata)).toMatchObject({ approved: true, jobId: 'job-2', before: null })
  })

  it('creates with deduped tags plus auto tags via existing tag mechanism', async () => {
    mocks.prisma.position.create.mockResolvedValue(jobRow({
      id: 'job-tags',
      tags: [{ name: 'מחסן' }, { name: 'מלגזה' }, { name: employer.name }, { name: 'אשדוד' }, { name: 'משרה מלאה' }],
    }))
    const res = await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerId: 'emp-1', title: 'מחסנאי/ת', city: 'אשדוד',
      employmentType: 'משרה מלאה', tags: ['מחסן', 'מחסן', 'מלגזה'],
    }))
    expect(res).toMatchObject({ ok: true, created: true })
    if (!('job' in res)) throw new Error('expected job')
    expect(res.job.tags).toEqual(expect.arrayContaining(['מחסן', 'מלגזה', 'אשדוד', 'משרה מלאה']))
    const data = mocks.prisma.position.create.mock.calls[0][0].data
    expect(data.tags.connect).toHaveLength(5)
    expect(new Set(data.tags.connect.map((t: { id: string }) => t.id)).size).toBe(5)
    expect(JSON.parse(data.keywords)).toEqual(expect.arrayContaining(['מחסן', 'מלגזה']))
    const meta = JSON.parse(mocks.prisma.activityLog.create.mock.calls[0][0].data.metadata)
    expect(meta.tags).toEqual(['מחסן', 'מלגזה', employer.name, 'אשדוד', 'משרה מלאה'])
    expect(meta.after.tags).toEqual(expect.arrayContaining(['מחסן', 'מלגזה']))
  })

  it('creates a new employer only with name+email', async () => {
    const missing = await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerName: 'מעסיק חדש', title: 'מחסנאי', city: 'לוד',
    }))
    expect(missing).toMatchObject({ ok: false, httpStatus: 400, code: 'EMPLOYER_EMAIL_REQUIRED_FOR_NEW_EMPLOYER' })

    mocks.prisma.employer.findUnique.mockResolvedValue(null)
    mocks.prisma.employer.create.mockResolvedValue({ id: 'emp-2', name: 'מעסיק חדש', email: 'new@example.com' })
    mocks.prisma.position.create.mockResolvedValue(jobRow({ id: 'job-3', employerId: 'emp-2' }))
    const res = await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerName: 'מעסיק חדש', employerEmail: 'new@example.com',
      title: 'מחסנאי', city: 'לוד',
    }))
    expect(res).toMatchObject({ ok: true, created: true, employerCreated: true })
  })

  it('rejects unknown employer, ambiguous employer and missing city', async () => {
    mocks.prisma.employer.findUnique.mockResolvedValue(null)
    expect(await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerId: 'nope', title: 'מחסנאי', city: 'לוד',
    }))).toMatchObject({ httpStatus: 404, code: 'EMPLOYER_NOT_FOUND' })

    mocks.prisma.employer.findMany.mockResolvedValue([employer, { ...employer, id: 'emp-9' }])
    expect(await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerName: employer.name, title: 'מחסנאי', city: 'לוד',
    }))).toMatchObject({ httpStatus: 409, code: 'EMPLOYER_AMBIGUOUS' })

    expect(await createJob(createJobSchema.parse({
      action: 'create_job', approved: true, employerId: 'emp-1', title: 'מחסנאי',
    }))).toMatchObject({ httpStatus: 400, code: 'CITY_REQUIRED' })
  })
})

describe('update_job / close_job', () => {
  it('updates fields and audits before/after, never deletes', async () => {
    mocks.prisma.position.findUnique.mockResolvedValue(jobRow())
    mocks.prisma.position.update.mockResolvedValue(jobRow({ openings: 7, salaryRange: '52 ש"ח' }))
    const res = await updateJob(updateJobSchema.parse({
      action: 'update_job', approved: true, jobId: 'job-1', openings: 7, salaryRange: '52 ש"ח',
    }))
    expect(res).toMatchObject({ ok: true, updated: true })
    const audit = mocks.prisma.activityLog.create.mock.calls[0][0]
    const meta = JSON.parse(audit.data.metadata)
    expect(meta.before.openings).toBe(2)
    expect(meta.after.openings).toBe(7)
  })

  it('updates only tags, merging without duplicates or removal, and audits', async () => {
    mocks.prisma.position.findUnique.mockResolvedValue(jobRow({ tags: [{ name: 'מחסן' }] }))
    // תגית קיימת במערכת ממוחזרת, לא נוצרת מחדש
    mocks.prisma.tag.findFirst.mockImplementation(async ({ where }: any) =>
      where.name.equals === 'ייצור' ? { id: 'tag-existing-yitzur' } : null)
    mocks.prisma.position.update.mockResolvedValue(jobRow({
      tags: [{ name: 'מחסן' }, { name: 'ייצור' }, { name: employer.name }, { name: 'אשדוד' }],
    }))
    const res = await updateJob(updateJobSchema.parse({
      action: 'update_job', approved: true, jobId: 'job-1', tags: ['מחסן', 'ייצור', 'ייצור'],
    }))
    expect(res).toMatchObject({ ok: true, updated: true })
    if (!('job' in res)) throw new Error('expected job')
    expect(res.job.tags).toEqual(expect.arrayContaining(['מחסן', 'ייצור']))
    const data = mocks.prisma.position.update.mock.calls[0][0].data
    // מחסן כבר מחובר למשרה: לא מחברים שוב, ולא מסירים שום תגית (אין disconnect/set)
    expect(data.tags.connect.map((t: { id: string }) => t.id)).toEqual(
      expect.arrayContaining(['tag-existing-yitzur', `tag-${employer.name}`, 'tag-אשדוד']))
    expect(data.tags.connect).toHaveLength(3)
    expect(data.tags.disconnect).toBeUndefined()
    expect(data.tags.set).toBeUndefined()
    expect(mocks.prisma.tag.create).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: 'ייצור' }) }))
    expect(JSON.parse(data.keywords)).toEqual(expect.arrayContaining(['מחסן', 'ייצור']))
    const meta = JSON.parse(mocks.prisma.activityLog.create.mock.calls[0][0].data.metadata)
    expect(meta.before.tags).toEqual(['מחסן'])
    expect(meta.after.tags).toEqual(expect.arrayContaining(['מחסן', 'ייצור']))
    expect(meta.tags).toEqual(expect.arrayContaining(['מחסן', 'ייצור']))
  })

  it('rejects empty update, missing job and duplicate-producing update', async () => {
    expect(await updateJob(updateJobSchema.parse({ action: 'update_job', approved: true, jobId: 'job-1' })))
      .toMatchObject({ httpStatus: 400, code: 'NO_FIELDS_TO_UPDATE' })
    expect(await updateJob(updateJobSchema.parse({ action: 'update_job', approved: true, jobId: 'job-1', tags: [] })))
      .toMatchObject({ httpStatus: 400, code: 'NO_FIELDS_TO_UPDATE' })
    mocks.prisma.position.findUnique.mockResolvedValue(null)
    expect(await updateJob(updateJobSchema.parse({ action: 'update_job', approved: true, jobId: 'x', openings: 1 })))
      .toMatchObject({ httpStatus: 404, code: 'JOB_NOT_FOUND' })

    mocks.prisma.position.findUnique.mockResolvedValue(jobRow())
    mocks.prisma.position.findMany.mockResolvedValue([jobRow({ id: 'job-2', title: 'מלגזן' })])
    expect(await updateJob(updateJobSchema.parse({ action: 'update_job', approved: true, jobId: 'job-1', title: 'מלגזן' })))
      .toMatchObject({ httpStatus: 409, code: 'DUPLICATE_JOB', duplicateJobId: 'job-2' })
    expect(mocks.prisma.position.update).not.toHaveBeenCalled()
  })

  it('closes with active=false + closedAt and is idempotent', async () => {
    mocks.prisma.position.findUnique.mockResolvedValue(jobRow())
    mocks.prisma.position.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      jobRow({ active: data.active, closedAt: data.closedAt }))
    const res = await closeJob(closeJobSchema.parse({ action: 'close_job', approved: true, jobId: 'job-1', reason: 'אוישה' }))
    expect(res).toMatchObject({ ok: true, closed: true, alreadyClosed: false })
    expect(mocks.prisma.position.update.mock.calls[0][0].data.active).toBe(false)
    expect(mocks.prisma.position.update.mock.calls[0][0].data.closedAt).toBeInstanceOf(Date)

    vi.clearAllMocks()
    mocks.prisma.position.findUnique.mockResolvedValue(jobRow({ active: false, closedAt: new Date('2026-12-20') }))
    const again = await closeJob(closeJobSchema.parse({ action: 'close_job', approved: true, jobId: 'job-1' }))
    expect(again).toMatchObject({ ok: true, alreadyClosed: true })
    expect(mocks.prisma.position.update).not.toHaveBeenCalled()
  })
})
