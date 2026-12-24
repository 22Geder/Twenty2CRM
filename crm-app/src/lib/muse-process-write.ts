// פעולות תהליך עבור Muse בלבד (bridge מאומת, אבירן או עובדים):
// הכנסת מועמד לתהליך משרה, עדכון סטטוס תהליך (בתהליך/התקבל/נפל) וקביעת ראיון.
// approved=true חובה בכל פעולה, כפילות בטוחה, יומן ביקורת עם מי ביצע, בלי מחיקה.
// ראיון נשמר במערכת (Interview + candidate.interviewDate) ומסונכרן ליומני הצוות
// המחוברים; זימון למועמד נשלח רק אם sendInviteToCandidate=true במפורש.
import { z } from 'zod'
import { prisma } from './prisma'
import { buildInProcessCandidateData } from './in-process-candidate'
import { syncCandidateInterviewToTeamCalendars } from './candidate-interview-calendar'
import { syncCandidateStatusToTeamCalendars } from './candidate-status-calendar'
import { createCalendarEvent } from './google-calendar'

const id = z.string().trim().min(1).max(128)

export const addCandidateToJobPipelineSchema = z.object({
  action: z.literal('add_candidate_to_job_pipeline'),
  approved: z.literal(true),
  candidateId: id,
  jobId: id,
  note: z.string().trim().max(1000).optional(),
})

export const PROCESS_STATUSES = ['in_process', 'accepted', 'dropped'] as const
export type ProcessStatus = (typeof PROCESS_STATUSES)[number]

const statusInput = z.enum([
  'in_process', 'accepted', 'hired', 'dropped', 'rejected',
  'בתהליך', 'התקבל', 'התקבלה', 'נפל', 'נפלה', 'נדחה', 'נדחתה',
])

export function normalizeProcessStatus(raw: string): ProcessStatus {
  if (['accepted', 'hired', 'התקבל', 'התקבלה'].includes(raw)) return 'accepted'
  if (['dropped', 'rejected', 'נפל', 'נפלה', 'נדחה', 'נדחתה'].includes(raw)) return 'dropped'
  return 'in_process'
}

// מיפוי לסטטוסים הקיימים במערכת (Application + Candidate), כמו מסכי ה-CRM.
export function processStatusMapping(status: ProcessStatus) {
  if (status === 'accepted') {
    return { applicationStatus: 'HIRED', applicationStage: 'HIRED', employmentStatus: 'EMPLOYED' }
  }
  if (status === 'dropped') {
    return { applicationStatus: 'REJECTED', applicationStage: 'REJECTED', employmentStatus: 'REJECTED' }
  }
  return { applicationStatus: 'IN_PROCESS', applicationStage: 'IN_PROCESS', employmentStatus: 'IN_PROCESS' }
}

export const updateCandidateProcessStatusSchema = z.object({
  action: z.literal('update_candidate_process_status'),
  approved: z.literal(true),
  candidateId: id,
  jobId: id,
  status: statusInput,
  reason: z.string().trim().max(1000).optional(),
  hiredAt: z.string().trim().max(64).optional(),
})

export const scheduleInterviewSchema = z.object({
  action: z.literal('schedule_interview'),
  approved: z.literal(true),
  candidateId: id,
  jobId: id,
  scheduledAt: z.string().trim().min(10).max(64),
  durationMinutes: z.number().int().min(10).max(480).optional().default(60),
  type: z.enum(['PHONE', 'VIDEO', 'ONSITE', 'TECHNICAL', 'HR']).optional().default('ONSITE'),
  location: z.string().trim().max(300).optional(),
  meetingUrl: z.string().trim().url().max(500).optional(),
  notes: z.string().trim().max(2000).optional(),
  schedulerEmail: z.string().trim().email().max(200).optional(),
  sendInviteToCandidate: z.boolean().optional().default(false),
})

export type AddCandidateToJobPipelineRequest = z.infer<typeof addCandidateToJobPipelineSchema>
export type UpdateCandidateProcessStatusRequest = z.infer<typeof updateCandidateProcessStatusSchema>
export type ScheduleInterviewRequest = z.infer<typeof scheduleInterviewSchema>

type Actor = 'aviran' | 'team'

const fail = (action: string, httpStatus: number, code: string) =>
  ({ ok: false as const, httpStatus, action, code })

async function loadCandidateAndJob(candidateId: string, jobId: string) {
  const [candidate, position] = await Promise.all([
    prisma.candidate.findUnique({
      where: { id: candidateId },
      select: {
        id: true, name: true, email: true, phone: true, employmentStatus: true,
        inProcessPositionId: true, inProcessAt: true, hiredAt: true,
        hiredToEmployerId: true, interviewDate: true, unsubscribed: true,
      },
    }),
    prisma.position.findUnique({
      where: { id: jobId },
      select: {
        id: true, title: true, location: true, active: true, closedAt: true,
        employerId: true, recruiterId: true,
        employer: { select: { id: true, name: true } },
      },
    }),
  ])
  return { candidate, position }
}

function auditData(action: string, actor: Actor, candidateId: string, jobId: string, extra: Record<string, unknown>) {
  return {
    type: `MUSE_${action.toUpperCase()}`,
    description: `Muse bridge ${action} by ${actor}: candidate ${candidateId}, job ${jobId} (approved by Aviran)`,
    // בלי פרטי קשר ובלי הערות חופשיות ביומן — רק מטא־דאטה
    metadata: JSON.stringify({ action, actor, approved: true, candidateId, jobId, ...extra }),
  }
}

function processView(
  candidate: { id: string; name: string; employmentStatus: string | null; inProcessPositionId: string | null; hiredAt: Date | null },
  position: { id: string; title: string; location: string | null },
  application: { id: string; status: string; stage: string; appliedAt: Date; updatedAt: Date },
  status: ProcessStatus,
) {
  return {
    candidateId: candidate.id,
    candidateName: candidate.name,
    jobId: position.id,
    jobTitle: position.title,
    jobCity: position.location,
    applicationId: application.id,
    processStatus: status,
    applicationStatus: application.status,
    applicationStage: application.stage,
    candidateEmploymentStatus: candidate.employmentStatus,
    inProcessPositionId: candidate.inProcessPositionId,
    hiredAt: candidate.hiredAt?.toISOString() ?? null,
    appliedAt: application.appliedAt?.toISOString?.() ?? application.appliedAt,
    updatedAt: application.updatedAt?.toISOString?.() ?? application.updatedAt,
  }
}

// ליבת שינוי הסטטוס, משותפת להכנסה לתהליך ולעדכון סטטוס. טרנזקציה אחת:
// Application + שדות המועמד + יומן ביקורת. בלי מחיקה.
async function applyProcessStatus(
  action: string,
  actor: Actor,
  candidateId: string,
  jobId: string,
  status: ProcessStatus,
  opts: { reason?: string; hiredAt?: string } = {},
) {
  const { candidate, position } = await loadCandidateAndJob(candidateId, jobId)
  if (!candidate) return fail(action, 404, 'CANDIDATE_NOT_FOUND')
  if (!position) return fail(action, 404, 'JOB_NOT_FOUND')
  if (status === 'in_process' && (!position.active || position.closedAt)) {
    return fail(action, 409, 'JOB_NOT_ACTIVE')
  }
  if (candidate.unsubscribed && status === 'in_process') {
    return fail(action, 409, 'CANDIDATE_UNSUBSCRIBED')
  }

  const existing = await prisma.application.findUnique({
    where: { candidateId_positionId: { candidateId, positionId: jobId } },
    select: { id: true, status: true, stage: true, appliedAt: true, updatedAt: true },
  })
  const map = processStatusMapping(status)
  const alreadyThere = Boolean(existing && existing.status === map.applicationStatus)

  const now = new Date()
  const hiredAt = status === 'accepted'
    ? (opts.hiredAt ? new Date(opts.hiredAt) : candidate.hiredAt ?? now)
    : candidate.hiredAt
  if (status === 'accepted' && opts.hiredAt && Number.isNaN(hiredAt?.getTime())) {
    return fail(action, 400, 'INVALID_HIRED_AT')
  }

  const result = await prisma.$transaction(async (tx: typeof prisma) => {
    const application = await tx.application.upsert({
      where: { candidateId_positionId: { candidateId, positionId: jobId } },
      create: {
        candidateId, positionId: jobId,
        status: map.applicationStatus, stage: map.applicationStage,
        source: `MUSE_${actor.toUpperCase()}`,
        ...(status === 'dropped' ? { rejectedAt: now, rejectionReason: opts.reason ?? null } : {}),
      },
      update: {
        status: map.applicationStatus, stage: map.applicationStage,
        ...(status === 'dropped'
          ? { rejectedAt: now, rejectionReason: opts.reason ?? null }
          : { rejectedAt: null, rejectionReason: null }),
      },
      select: { id: true, status: true, stage: true, appliedAt: true, updatedAt: true },
    })

    // שדות המועמד: לא דורסים תהליך פעיל אחר בלי סיבה, ולא מוחקים היסטוריה.
    const candidateData: Record<string, unknown> = {}
    if (status === 'in_process') {
      Object.assign(candidateData, buildInProcessCandidateData({
        // מועמד שהתקבל כבר לא יורד חזרה ל"בתהליך" בגלל משרה נוספת
        employmentStatus: candidate.employmentStatus === 'EMPLOYED' ? 'EMPLOYED' : 'IN_PROCESS',
        inProcessPositionId: candidate.inProcessPositionId ?? jobId,
        inProcessAt: candidate.inProcessAt ?? now,
      }))
    } else if (status === 'accepted') {
      candidateData.employmentStatus = 'EMPLOYED'
      candidateData.hiredAt = hiredAt
      candidateData.hiredToEmployerId = position.employerId
      Object.assign(candidateData, buildInProcessCandidateData({ inProcessPositionId: null, inProcessAt: null }))
    } else {
      // נפל ממשרה זו: אם זו המשרה הראשית בתהליך — מנקים אותה; אם יש תהליך
      // אחר פעיל, המועמד נשאר בתהליך שם ולא מסומן כנדחה כללית.
      const otherActive = await tx.application.findFirst({
        where: {
          candidateId, positionId: { not: jobId },
          status: { in: ['IN_PROCESS', 'NEW', 'SCREENING', 'PHONE_INTERVIEW', 'ONSITE_INTERVIEW', 'OFFER'] },
        },
        select: { positionId: true },
      })
      if (otherActive) {
        Object.assign(candidateData, buildInProcessCandidateData({
          employmentStatus: candidate.employmentStatus === 'EMPLOYED' ? 'EMPLOYED' : 'IN_PROCESS',
          inProcessPositionId: candidate.inProcessPositionId === jobId ? otherActive.positionId : candidate.inProcessPositionId,
          inProcessAt: candidate.inProcessAt ?? now,
        }))
      } else if (candidate.employmentStatus !== 'EMPLOYED') {
        candidateData.employmentStatus = 'REJECTED'
        Object.assign(candidateData, buildInProcessCandidateData({ inProcessPositionId: null, inProcessAt: null }))
      }
    }

    const updatedCandidate = await tx.candidate.update({
      where: { id: candidateId },
      data: candidateData,
      select: { id: true, name: true, employmentStatus: true, inProcessPositionId: true, hiredAt: true },
    })

    await tx.activityLog.create({
      data: {
        ...auditData(action, actor, candidateId, jobId, {
          processStatus: status,
          applicationId: application.id,
          previousApplicationStatus: existing?.status ?? null,
          created: !existing,
          deduped: alreadyThere,
          hasReason: Boolean(opts.reason),
        }),
        applicationId: application.id,
      },
    })

    return { application, updatedCandidate }
  })

  // סנכרון יומני צוות כמו מסכי המערכת; כשל יומן לא מבטל סטטוס שנשמר
  let calendarSynced = false
  try {
    await syncCandidateStatusToTeamCalendars({
      candidateId, candidateName: candidate.name,
      status: map.employmentStatus as 'IN_PROCESS' | 'EMPLOYED' | 'REJECTED',
      statusDate: status === 'accepted' && hiredAt ? hiredAt : now,
      positionTitle: position.title, employerName: position.employer?.name ?? null,
    })
    calendarSynced = true
  } catch { /* מדווחים calendarSynced=false */ }

  return {
    ok: true as const,
    httpStatus: existing ? 200 : 201,
    action,
    created: !existing,
    deduped: alreadyThere,
    calendarSynced,
    ...processView(result.updatedCandidate, position, result.application, status),
  }
}

export async function addCandidateToJobPipeline(input: AddCandidateToJobPipelineRequest, actor: Actor = 'aviran') {
  return applyProcessStatus('add_candidate_to_job_pipeline', actor, input.candidateId, input.jobId, 'in_process', { reason: input.note })
}

export async function updateCandidateProcessStatus(input: UpdateCandidateProcessStatusRequest, actor: Actor = 'aviran') {
  return applyProcessStatus(
    'update_candidate_process_status', actor, input.candidateId, input.jobId,
    normalizeProcessStatus(input.status), { reason: input.reason, hiredAt: input.hiredAt },
  )
}

async function resolveScheduler(positionRecruiterId: string | null, schedulerEmail?: string) {
  const select = { id: true, name: true, email: true, googleCalendarRefreshToken: true, googleCalendarEmail: true }
  if (schedulerEmail) {
    return prisma.user.findUnique({ where: { email: schedulerEmail.toLowerCase() }, select })
  }
  if (positionRecruiterId) {
    const recruiter = await prisma.user.findUnique({ where: { id: positionRecruiterId }, select })
    if (recruiter) return recruiter
  }
  // ברירת מחדל: האדמין הפעיל הראשון (אבירן), כמו קביעה ידנית מהמסך שלו
  return prisma.user.findFirst({
    where: { active: true, role: 'ADMIN' },
    orderBy: { createdAt: 'asc' },
    select,
  })
}

export async function scheduleInterview(input: ScheduleInterviewRequest, actor: Actor = 'aviran') {
  const action = 'schedule_interview'
  const scheduledAt = new Date(input.scheduledAt)
  if (Number.isNaN(scheduledAt.getTime())) return fail(action, 400, 'INVALID_SCHEDULED_AT')

  const { candidate, position } = await loadCandidateAndJob(input.candidateId, input.jobId)
  if (!candidate) return fail(action, 404, 'CANDIDATE_NOT_FOUND')
  if (!position) return fail(action, 404, 'JOB_NOT_FOUND')
  if (!position.active || position.closedAt) return fail(action, 409, 'JOB_NOT_ACTIVE')

  const scheduler = await resolveScheduler(position.recruiterId, input.schedulerEmail)
  if (!scheduler) return fail(action, 409, 'SCHEDULER_NOT_FOUND')

  // כפילות: אותו מועמד+משרה+זמן בדיוק לא נוצר פעמיים
  const duplicate = await prisma.interview.findFirst({
    where: { candidateId: input.candidateId, positionId: input.jobId, scheduledAt, status: 'SCHEDULED' },
    select: { id: true, applicationId: true, googleCalendarEventId: true },
  })
  if (duplicate) {
    return {
      ok: true as const, httpStatus: 200, action, created: false, deduped: true,
      interviewId: duplicate.id, applicationId: duplicate.applicationId,
      candidateId: candidate.id, candidateName: candidate.name,
      jobId: position.id, jobTitle: position.title,
      scheduledAt: scheduledAt.toISOString(), durationMinutes: input.durationMinutes,
      type: input.type, location: input.location ?? position.location,
      schedulerName: scheduler.name, googleCalendarEventId: duplicate.googleCalendarEventId,
      calendarSynced: Boolean(duplicate.googleCalendarEventId),
      inviteSentToCandidate: false,
    }
  }

  const title = `ראיון עבודה: ${candidate.name} — ${position.title}`
  const result = await prisma.$transaction(async (tx: typeof prisma) => {
    // ראיון מחייב תהליך: אם אין Application, יוצרים בתהליך באותה טרנזקציה
    const application = await tx.application.upsert({
      where: { candidateId_positionId: { candidateId: input.candidateId, positionId: input.jobId } },
      create: {
        candidateId: input.candidateId, positionId: input.jobId,
        status: 'IN_PROCESS', stage: 'IN_PROCESS', source: `MUSE_${actor.toUpperCase()}`,
      },
      update: {},
      select: { id: true, status: true },
    })
    const interview = await tx.interview.create({
      data: {
        title, type: input.type, scheduledAt, duration: input.durationMinutes,
        location: input.location ?? position.location, meetingUrl: input.meetingUrl ?? null,
        notes: input.notes ?? null, status: 'SCHEDULED',
        applicationId: application.id, positionId: input.jobId,
        candidateId: input.candidateId, schedulerId: scheduler.id,
      },
      select: { id: true },
    })
    await tx.candidate.update({
      where: { id: input.candidateId },
      data: {
        interviewDate: scheduledAt, interviewReminderSent: false,
        ...buildInProcessCandidateData({
          employmentStatus: candidate.employmentStatus === 'EMPLOYED' ? 'EMPLOYED' : 'IN_PROCESS',
          inProcessPositionId: candidate.inProcessPositionId ?? input.jobId,
          inProcessAt: candidate.inProcessAt ?? new Date(),
        }),
      },
    })
    await tx.activityLog.create({
      data: {
        ...auditData(action, actor, input.candidateId, input.jobId, {
          interviewId: interview.id, applicationId: application.id,
          scheduledAt: scheduledAt.toISOString(), durationMinutes: input.durationMinutes,
          type: input.type, schedulerId: scheduler.id,
          sendInviteToCandidate: input.sendInviteToCandidate,
        }),
        applicationId: application.id,
      },
    })
    return { application, interview }
  })

  // יומן: סנכרון ליומני הצוות המחוברים (מתויג, בלי כפילות). כשל יומן לא
  // מבטל ראיון שכבר נשמר במערכת — מדווחים calendarSynced בכנות.
  let calendarSynced = false
  let calendarError: string | null = null
  try {
    await syncCandidateInterviewToTeamCalendars({
      candidateId: candidate.id, candidateName: candidate.name,
      interviewDate: scheduledAt, positionTitle: position.title,
      employerName: position.employer?.name ?? null,
    })
    calendarSynced = true
  } catch (err) {
    calendarError = err instanceof Error ? err.message : 'calendar sync failed'
  }

  // זימון למועמד רק בבקשה מפורשת, דרך היומן של הקובע אם מחובר
  let inviteSentToCandidate = false
  let googleCalendarEventId: string | null = null
  if (input.sendInviteToCandidate && candidate.email && scheduler.googleCalendarRefreshToken) {
    try {
      googleCalendarEventId = await createCalendarEvent(scheduler.googleCalendarRefreshToken, {
        title,
        description: [`ראיון עם: ${candidate.name}`, `תפקיד: ${position.title}`, input.notes ? `הערות: ${input.notes}` : '']
          .filter(Boolean).join('\n'),
        startTime: scheduledAt, durationMinutes: input.durationMinutes,
        location: input.location ?? position.location ?? undefined,
        meetingUrl: input.meetingUrl,
        attendeeEmails: [scheduler.email, candidate.email],
        organizerEmail: scheduler.email,
      })
      await prisma.interview.update({ where: { id: result.interview.id }, data: { googleCalendarEventId } })
      inviteSentToCandidate = true
    } catch (err) {
      calendarError = calendarError ?? (err instanceof Error ? err.message : 'invite failed')
    }
  }

  return {
    ok: true as const, httpStatus: 201, action, created: true, deduped: false,
    interviewId: result.interview.id, applicationId: result.application.id,
    candidateId: candidate.id, candidateName: candidate.name,
    jobId: position.id, jobTitle: position.title,
    scheduledAt: scheduledAt.toISOString(), durationMinutes: input.durationMinutes,
    type: input.type, location: input.location ?? position.location,
    schedulerName: scheduler.name,
    calendarSynced, calendarError, googleCalendarEventId, inviteSentToCandidate,
  }
}
