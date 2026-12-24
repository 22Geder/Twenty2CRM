import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  prisma: {
    candidate: { findUnique: vi.fn(), update: vi.fn() },
    position: { findUnique: vi.fn() },
    application: { findUnique: vi.fn(), findFirst: vi.fn(), upsert: vi.fn() },
    interview: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
    activityLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  syncStatus: vi.fn(),
  syncInterview: vi.fn(),
  createCalendarEvent: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }))
vi.mock('@/lib/candidate-status-calendar', () => ({ syncCandidateStatusToTeamCalendars: mocks.syncStatus }))
vi.mock('@/lib/candidate-interview-calendar', () => ({ syncCandidateInterviewToTeamCalendars: mocks.syncInterview }))
vi.mock('@/lib/google-calendar', () => ({ createCalendarEvent: mocks.createCalendarEvent }))

import {
  addCandidateToJobPipeline,
  addCandidateToJobPipelineSchema,
  normalizeProcessStatus,
  processStatusMapping,
  scheduleInterview,
  scheduleInterviewSchema,
  updateCandidateProcessStatus,
  updateCandidateProcessStatusSchema,
} from '@/lib/muse-process-write'

const candidate = (over: Record<string, unknown> = {}) => ({
  id: 'cand-1', name: 'יגאל שער', email: 'y@example.com', phone: '0501234567',
  employmentStatus: null, inProcessPositionId: null, inProcessAt: null,
  hiredAt: null, hiredToEmployerId: null, interviewDate: null, unsubscribed: false, ...over,
})
const position = (over: Record<string, unknown> = {}) => ({
  id: 'job-1', title: 'איש גיוס מועמדים', location: 'אשדוד', active: true, closedAt: null,
  employerId: 'emp-1', recruiterId: null, employer: { id: 'emp-1', name: 'קבוצה 2טוגדר בע"מ' }, ...over,
})
const application = (over: Record<string, unknown> = {}) => ({
  id: 'app-1', status: 'IN_PROCESS', stage: 'IN_PROCESS',
  appliedAt: new Date('2026-12-24'), updatedAt: new Date('2026-12-24'), ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mocks.prisma))
  mocks.prisma.candidate.findUnique.mockResolvedValue(candidate())
  mocks.prisma.position.findUnique.mockResolvedValue(position())
  mocks.prisma.application.findUnique.mockResolvedValue(null)
  mocks.prisma.application.findFirst.mockResolvedValue(null)
  mocks.prisma.application.upsert.mockResolvedValue(application())
  mocks.prisma.candidate.update.mockResolvedValue({
    id: 'cand-1', name: 'יגאל שער', employmentStatus: 'IN_PROCESS', inProcessPositionId: 'job-1', hiredAt: null,
  })
  mocks.prisma.activityLog.create.mockResolvedValue({ id: 'log-1' })
  mocks.prisma.interview.findFirst.mockResolvedValue(null)
  mocks.prisma.interview.create.mockResolvedValue({ id: 'int-1' })
  mocks.prisma.user.findFirst.mockResolvedValue({
    id: 'user-1', name: 'אבירן', email: 'office@hr22group.com',
    googleCalendarRefreshToken: 'token', googleCalendarEmail: 'office@hr22group.com',
  })
  mocks.syncStatus.mockResolvedValue(undefined)
  mocks.syncInterview.mockResolvedValue(undefined)
  mocks.createCalendarEvent.mockResolvedValue('gcal-1')
})

describe('process schemas and mapping', () => {
  it('requires approved=true', () => {
    expect(addCandidateToJobPipelineSchema.safeParse({ action: 'add_candidate_to_job_pipeline', approved: false, candidateId: 'c', jobId: 'j' }).success).toBe(false)
    expect(updateCandidateProcessStatusSchema.safeParse({ action: 'update_candidate_process_status', approved: true, candidateId: 'c', jobId: 'j', status: 'התקבל' }).success).toBe(true)
    expect(scheduleInterviewSchema.safeParse({ action: 'schedule_interview', approved: true, candidateId: 'c', jobId: 'j', scheduledAt: '2026-12-25T10:00:00+02:00' }).success).toBe(true)
  })
  it('normalizes Hebrew and English statuses', () => {
    expect(normalizeProcessStatus('התקבל')).toBe('accepted')
    expect(normalizeProcessStatus('נפל')).toBe('dropped')
    expect(normalizeProcessStatus('בתהליך')).toBe('in_process')
    expect(processStatusMapping('accepted')).toMatchObject({ applicationStatus: 'HIRED', employmentStatus: 'EMPLOYED' })
    expect(processStatusMapping('dropped')).toMatchObject({ applicationStatus: 'REJECTED', employmentStatus: 'REJECTED' })
  })
})

describe('add_candidate_to_job_pipeline', () => {
  it('creates application, marks candidate in process, audits team actor', async () => {
    const res = await addCandidateToJobPipeline(
      addCandidateToJobPipelineSchema.parse({ action: 'add_candidate_to_job_pipeline', approved: true, candidateId: 'cand-1', jobId: 'job-1' }), 'team')
    expect(res).toMatchObject({ ok: true, httpStatus: 201, created: true, deduped: false, processStatus: 'in_process', calendarSynced: true })
    expect(mocks.prisma.application.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ status: 'IN_PROCESS', stage: 'IN_PROCESS', source: 'MUSE_TEAM' }),
    }))
    expect(mocks.prisma.candidate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ employmentStatus: 'IN_PROCESS', inProcessPositionId: 'job-1' }),
    }))
    const audit = mocks.prisma.activityLog.create.mock.calls[0][0]
    expect(JSON.parse(audit.data.metadata)).toMatchObject({ actor: 'team', approved: true, candidateId: 'cand-1', jobId: 'job-1' })
  })
  it('dedupes when already in process for the job', async () => {
    mocks.prisma.application.findUnique.mockResolvedValue(application())
    const res = await addCandidateToJobPipeline(
      addCandidateToJobPipelineSchema.parse({ action: 'add_candidate_to_job_pipeline', approved: true, candidateId: 'cand-1', jobId: 'job-1' }), 'team')
    expect(res).toMatchObject({ ok: true, created: false, deduped: true })
  })
  it('rejects inactive job and missing candidate', async () => {
    mocks.prisma.position.findUnique.mockResolvedValue(position({ active: false }))
    expect(await addCandidateToJobPipeline(
      addCandidateToJobPipelineSchema.parse({ action: 'add_candidate_to_job_pipeline', approved: true, candidateId: 'cand-1', jobId: 'job-1' }), 'team'))
      .toMatchObject({ ok: false, code: 'JOB_NOT_ACTIVE' })
    mocks.prisma.candidate.findUnique.mockResolvedValue(null)
    expect(await addCandidateToJobPipeline(
      addCandidateToJobPipelineSchema.parse({ action: 'add_candidate_to_job_pipeline', approved: true, candidateId: 'x', jobId: 'job-1' }), 'team'))
      .toMatchObject({ ok: false, code: 'CANDIDATE_NOT_FOUND' })
  })
})

describe('update_candidate_process_status', () => {
  it('accepted marks HIRED/EMPLOYED with employer from job', async () => {
    mocks.prisma.application.upsert.mockResolvedValue(application({ status: 'HIRED', stage: 'HIRED' }))
    mocks.prisma.candidate.update.mockResolvedValue({
      id: 'cand-1', name: 'יגאל שער', employmentStatus: 'EMPLOYED', inProcessPositionId: null, hiredAt: new Date('2026-12-24'),
    })
    const res = await updateCandidateProcessStatus(updateCandidateProcessStatusSchema.parse({
      action: 'update_candidate_process_status', approved: true, candidateId: 'cand-1', jobId: 'job-1', status: 'התקבל',
    }), 'team')
    expect(res).toMatchObject({ ok: true, processStatus: 'accepted', applicationStatus: 'HIRED' })
    expect(mocks.prisma.candidate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ employmentStatus: 'EMPLOYED', hiredToEmployerId: 'emp-1', inProcessPositionId: null }),
    }))
  })
  it('dropped with another active process keeps candidate in process there', async () => {
    mocks.prisma.candidate.findUnique.mockResolvedValue(candidate({ employmentStatus: 'IN_PROCESS', inProcessPositionId: 'job-1' }))
    mocks.prisma.application.findFirst.mockResolvedValue({ positionId: 'job-2' })
    mocks.prisma.application.upsert.mockResolvedValue(application({ status: 'REJECTED', stage: 'REJECTED' }))
    const res = await updateCandidateProcessStatus(updateCandidateProcessStatusSchema.parse({
      action: 'update_candidate_process_status', approved: true, candidateId: 'cand-1', jobId: 'job-1', status: 'נפל', reason: 'לא מתאים',
    }), 'aviran')
    expect(res).toMatchObject({ ok: true, processStatus: 'dropped' })
    expect(mocks.prisma.candidate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ employmentStatus: 'IN_PROCESS', inProcessPositionId: 'job-2' }),
    }))
  })
})

describe('schedule_interview', () => {
  const input = () => scheduleInterviewSchema.parse({
    action: 'schedule_interview', approved: true, candidateId: 'cand-1', jobId: 'job-1',
    scheduledAt: '2026-12-25T10:00:00+02:00', durationMinutes: 60, type: 'ONSITE', location: 'אשדוד',
  })
  it('creates interview, process and team calendar sync without inviting candidate by default', async () => {
    const res = await scheduleInterview(input(), 'team')
    expect(res).toMatchObject({ ok: true, httpStatus: 201, created: true, interviewId: 'int-1', calendarSynced: true, inviteSentToCandidate: false })
    expect(mocks.prisma.interview.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ candidateId: 'cand-1', positionId: 'job-1', schedulerId: 'user-1', status: 'SCHEDULED' }),
    }))
    expect(mocks.syncInterview).toHaveBeenCalled()
    expect(mocks.createCalendarEvent).not.toHaveBeenCalled()
  })
  it('dedupes same candidate+job+time', async () => {
    mocks.prisma.interview.findFirst.mockResolvedValue({ id: 'int-9', applicationId: 'app-1', googleCalendarEventId: null })
    const res = await scheduleInterview(input(), 'team')
    expect(res).toMatchObject({ ok: true, created: false, deduped: true, interviewId: 'int-9' })
    expect(mocks.prisma.interview.create).not.toHaveBeenCalled()
  })
  it('invites candidate only when explicitly requested', async () => {
    const res = await scheduleInterview(scheduleInterviewSchema.parse({
      action: 'schedule_interview', approved: true, candidateId: 'cand-1', jobId: 'job-1',
      scheduledAt: '2026-12-25T10:00:00+02:00', sendInviteToCandidate: true,
    }), 'aviran')
    expect(res).toMatchObject({ ok: true, inviteSentToCandidate: true, googleCalendarEventId: 'gcal-1' })
    expect(mocks.createCalendarEvent).toHaveBeenCalledWith('token', expect.objectContaining({
      attendeeEmails: ['office@hr22group.com', 'y@example.com'],
    }))
  })
})
