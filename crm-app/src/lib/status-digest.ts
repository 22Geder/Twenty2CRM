import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { getIsraelDateParts, israelWallTimeToUtc } from './candidate-hired-dates'
import {
  CANDIDATE_ENDED_WHERE,
  CANDIDATE_HIRED_WHERE,
  CANDIDATE_IN_PROCESS_WHERE,
  CANDIDATE_REJECTED_WHERE,
  getCandidateCanonicalStatus,
} from './candidate-status'
import {
  computeDigestMetric,
  getStatusDigestPeriodBounds,
  getStatusDigestWindow,
  sendCandidateStatusDigestEmail,
  type DigestMetricComparison,
  type StatusDigestEntry,
  type StatusDigestInProcessEntry,
  type StatusDigestInterviewEntry,
  type StatusDigestStats,
  type StatusDigestUploadedEntry,
} from './process-notifications'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function getStatusDigestMarkerKey(now: Date, reportTimeLabel: string): string {
  const il = getIsraelDateParts(now)
  return `status-digest:${il.year}-${pad2(il.month)}-${pad2(il.day)}:${reportTimeLabel}`
}

function distinctSentKey(row: { candidateId?: string | null; candidateName: string }): string {
  if (row.candidateId) return `id:${row.candidateId}`
  return `name:${row.candidateName.trim().toLowerCase()}`
}

export async function collectStatusDigestEntries(
  since: Date,
  until: Date,
  options?: { recentWindowSince?: Date }
): Promise<{
  hired: StatusDigestEntry[]
  rejected: StatusDigestEntry[]
  droppedFromHired: StatusDigestEntry[]
}> {
  const recentSince = options?.recentWindowSince ?? since

  const [candidates, applications, droppedCandidates, activityLogs] = await Promise.all([
    prisma.candidate.findMany({
      where: {
        OR: [
          {
            ...CANDIDATE_HIRED_WHERE,
            OR: [
              { hiredAt: { gte: since, lt: until } },
              { hiredAt: null, updatedAt: { gte: since, lt: until } },
            ],
          },
          {
            ...CANDIDATE_REJECTED_WHERE,
            updatedAt: { gte: since, lt: until },
          },
        ],
      },
      include: {
        hiredToEmployer: { select: { name: true } },
        inProcessPosition: {
          select: { title: true, employer: { select: { name: true } } },
        },
        applications: {
          where: { status: { in: ['HIRED', 'REJECTED'] } },
          orderBy: { updatedAt: 'desc' },
          take: 3,
          select: {
            status: true,
            rejectedAt: true,
            rejectionReason: true,
            updatedAt: true,
            position: {
              select: { title: true, employer: { select: { name: true } } },
            },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.application.findMany({
      where: {
        OR: [
          {
            status: 'HIRED',
            updatedAt: { gte: since, lt: until },
          },
          {
            status: 'REJECTED',
            OR: [
              { rejectedAt: { gte: since, lt: until } },
              { rejectedAt: null, updatedAt: { gte: since, lt: until } },
            ],
          },
        ],
      },
      include: {
        candidate: {
          select: {
            id: true,
            name: true,
            phone: true,
            employmentStatus: true,
            hiredAt: true,
          },
        },
        position: {
          select: { title: true, employer: { select: { name: true } } },
        },
      },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.candidate.findMany({
      where: {
        ...CANDIDATE_ENDED_WHERE,
        OR: [
          { employmentEndAt: { gte: since, lt: until } },
          { employmentEndAt: null, updatedAt: { gte: since, lt: until } },
        ],
      },
      include: {
        hiredToEmployer: { select: { name: true } },
        applications: {
          where: { status: 'HIRED' },
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: {
            position: { select: { title: true, employer: { select: { name: true } } } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.activityLog?.findMany
      ? prisma.activityLog.findMany({
          where: {
            type: { in: ['CANDIDATE_DROPPED_FROM_HIRED', 'CANDIDATE_REJECTED'] },
            createdAt: { gte: since, lt: until },
          },
          orderBy: { createdAt: 'desc' },
        })
      : Promise.resolve([]),
  ])

  const hiredMap = new Map<string, StatusDigestEntry>()
  const rejectedMap = new Map<string, StatusDigestEntry>()
  const droppedMap = new Map<string, StatusDigestEntry>()

  for (const c of candidates) {
    const apps = c.applications || []
    const latestApp = apps[0]
    const positionTitle =
      c.inProcessPosition?.title || latestApp?.position?.title || null
    const employerName =
      c.hiredToEmployer?.name ||
      c.inProcessPosition?.employer?.name ||
      latestApp?.position?.employer?.name ||
      null

    const isHired = c.employmentStatus !== 'ENDED' && (c.employmentStatus === 'EMPLOYED' || c.hiredAt != null)
    if (isHired) {
      if (c.hiredAt && (c.hiredAt < since || c.hiredAt >= until)) {
        continue
      }
      const ts = c.hiredAt || c.updatedAt
      hiredMap.set(c.id, {
        candidateId: c.id,
        candidateName: c.name,
        phone: c.phone,
        positionTitle,
        employerName,
        updatedAt: ts,
        isRecentWindow: ts >= recentSince,
      })
    } else if (c.employmentStatus === 'REJECTED') {
      const rejectedApps = apps.filter((a) => a.status === 'REJECTED')
      if (
        rejectedApps.length > 0 &&
        rejectedApps.every((a) => a.rejectedAt != null && a.rejectedAt < since)
      ) {
        continue
      }
      const latestRejected = rejectedApps[0]
      const ts = latestRejected?.rejectedAt || c.updatedAt
      rejectedMap.set(c.id, {
        candidateId: c.id,
        candidateName: c.name,
        phone: c.phone,
        positionTitle,
        employerName,
        rejectionReason: latestRejected?.rejectionReason || null,
        updatedAt: ts,
        isRecentWindow: ts >= recentSince,
      })
    }
  }

  for (const app of applications) {
    if (!app.candidate) continue
    if (app.candidate.employmentStatus === 'ENDED') continue

    if (app.status === 'HIRED') {
      if (app.candidate.hiredAt && app.candidate.hiredAt < since) continue
    } else if (app.status === 'REJECTED') {
      if (app.candidate.employmentStatus === 'EMPLOYED' || app.candidate.hiredAt != null) continue
    }

    const targetMap = app.status === 'HIRED' ? hiredMap : rejectedMap
    const existing = targetMap.get(app.candidate.id)
    const appUpdatedAt =
      app.status === 'REJECTED' && app.rejectedAt ? app.rejectedAt : app.updatedAt

    if (!existing) {
      targetMap.set(app.candidate.id, {
        candidateId: app.candidate.id,
        candidateName: app.candidate.name,
        phone: app.candidate.phone,
        positionTitle: app.position?.title || null,
        employerName: app.position?.employer?.name || null,
        rejectionReason: app.status === 'REJECTED' ? app.rejectionReason || null : null,
        updatedAt: appUpdatedAt,
        isRecentWindow: appUpdatedAt >= recentSince,
      })
    } else {
      if (!existing.positionTitle && app.position?.title) {
        existing.positionTitle = app.position.title
      }
      if (!existing.employerName && app.position?.employer?.name) {
        existing.employerName = app.position.employer.name
      }
      if (!existing.rejectionReason && app.rejectionReason) {
        existing.rejectionReason = app.rejectionReason
      }
    }
  }

  for (const c of droppedCandidates) {
    const latestApp = c.applications[0]
    const ts = c.employmentEndAt || c.updatedAt
    droppedMap.set(c.id, {
      candidateId: c.id,
      candidateName: c.name,
      phone: c.phone,
      positionTitle: latestApp?.position?.title || null,
      employerName: c.hiredToEmployer?.name || latestApp?.position?.employer?.name || null,
      updatedAt: ts,
      isRecentWindow: ts >= recentSince,
    })
  }

  for (const log of activityLogs) {
    if (!log.metadata) continue
    try {
      const meta = JSON.parse(log.metadata) as {
        candidateId?: string
        candidateName?: string
        phone?: string | null
        positionTitle?: string | null
        employerName?: string | null
      }
      if (!meta.candidateId || !meta.candidateName) continue
      const targetMap =
        log.type === 'CANDIDATE_REJECTED' ? rejectedMap : droppedMap
      if (targetMap.has(meta.candidateId)) continue
      targetMap.set(meta.candidateId, {
        candidateId: meta.candidateId,
        candidateName: meta.candidateName,
        phone: meta.phone ?? null,
        positionTitle: meta.positionTitle ?? null,
        employerName: meta.employerName ?? null,
        updatedAt: log.createdAt,
        isRecentWindow: log.createdAt >= recentSince,
      })
    } catch {
      // ignore malformed log metadata
    }
  }

  for (const droppedId of droppedMap.keys()) {
    hiredMap.delete(droppedId)
  }

  const sortByRecent = (a: StatusDigestEntry, b: StatusDigestEntry) =>
    b.updatedAt.getTime() - a.updatedAt.getTime()

  return {
    hired: [...hiredMap.values()].sort(sortByRecent),
    rejected: [...rejectedMap.values()].sort(sortByRecent),
    droppedFromHired: [...droppedMap.values()].sort(sortByRecent),
  }
}

export async function collectDailySentAndInProcess(
  now: Date = new Date(),
  recentSince?: Date
): Promise<{
  sentToday: StatusDigestEntry[]
  inProcessCandidates: StatusDigestInProcessEntry[]
  sentTodayCandidateIds: Set<string>
}> {
  const { todayStart } = getStatusDigestPeriodBounds(now)
  const windowStart = recentSince ?? todayStart

  const [sentRowsToday, appliedRowsToday, activeInProcessRows] = await Promise.all([
    prisma.employerEmailHistory?.findMany
      ? prisma.employerEmailHistory.findMany({
          where: { sentAt: { gte: todayStart, lte: now } },
          orderBy: { sentAt: 'desc' },
        })
      : Promise.resolve([]),
    prisma.application?.findMany
      ? prisma.application.findMany({
          where: { appliedAt: { gte: todayStart, lte: now } },
          include: {
            candidate: { select: { id: true, name: true, phone: true } },
            position: { select: { id: true, title: true, employer: { select: { name: true } } } },
          },
          orderBy: { appliedAt: 'desc' },
        })
      : Promise.resolve([]),
    prisma.candidate.findMany({
      where: CANDIDATE_IN_PROCESS_WHERE,
      include: {
        inProcessPosition: {
          select: { title: true, employer: { select: { name: true } } },
        },
        applications: {
          where: {
            OR: [
              { status: { in: ['IN_PROCESS', 'SCREENING', 'INTERVIEW', 'OFFER', 'NEW'] } },
              { stage: 'IN_PROCESS' },
            ],
          },
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: {
            position: { select: { title: true, employer: { select: { name: true } } } },
          },
        },
      },
      orderBy: { inProcessAt: 'desc' },
    }),
  ])

  const sentCandidateIds = [
    ...new Set([
      ...sentRowsToday.map((r) => r.candidateId).filter((id): id is string => Boolean(id)),
      ...(appliedRowsToday || [])
        .map((a) => a.candidate?.id)
        .filter((id): id is string => Boolean(id)),
    ]),
  ]
  const phoneByCandidateId = new Map<string, string | null>()
  for (const app of appliedRowsToday || []) {
    if (app.candidate?.id) {
      phoneByCandidateId.set(app.candidate.id, app.candidate.phone ?? null)
    }
  }
  const missingPhoneIds = sentCandidateIds.filter((id) => !phoneByCandidateId.has(id))
  if (missingPhoneIds.length > 0 && prisma.candidate?.findMany) {
    const phoneRows = await prisma.candidate.findMany({
      where: { id: { in: missingPhoneIds } },
      select: { id: true, phone: true },
    })
    for (const row of phoneRows || []) {
      phoneByCandidateId.set(row.id, row.phone)
    }
  }

  const sentByCandidate = new Map<
    string,
    {
      candidateId: string | null
      candidateName: string
      phone: string | null
      positions: Set<string>
      latestSentAt: Date
    }
  >()

  for (const row of sentRowsToday) {
    const key = distinctSentKey(row)
    const posLabel = [row.positionTitle, row.employerName ? `(${row.employerName})` : null]
      .filter(Boolean)
      .join(' ')
    const existing = sentByCandidate.get(key)
    if (!existing) {
      sentByCandidate.set(key, {
        candidateId: row.candidateId || null,
        candidateName: row.candidateName,
        phone: row.candidateId ? phoneByCandidateId.get(row.candidateId) ?? null : null,
        positions: new Set(posLabel ? [posLabel] : []),
        latestSentAt: row.sentAt,
      })
    } else {
      if (posLabel) existing.positions.add(posLabel)
      if (row.sentAt > existing.latestSentAt) existing.latestSentAt = row.sentAt
    }
  }

  for (const app of appliedRowsToday || []) {
    if (!app.candidate || !app.appliedAt) continue
    const key = `id:${app.candidate.id}`
    const posLabel = [
      app.position?.title,
      app.position?.employer?.name ? `(${app.position.employer.name})` : null,
    ]
      .filter(Boolean)
      .join(' ')
    const existing = sentByCandidate.get(key)
    if (!existing) {
      sentByCandidate.set(key, {
        candidateId: app.candidate.id,
        candidateName: app.candidate.name,
        phone: app.candidate.phone ?? null,
        positions: new Set(posLabel ? [posLabel] : []),
        latestSentAt: app.appliedAt,
      })
    } else {
      if (posLabel) existing.positions.add(posLabel)
      if (app.appliedAt > existing.latestSentAt) existing.latestSentAt = app.appliedAt
    }
  }

  // השלמה: מועמדים שנכנסו לתהליך היום עם משרה משויכת (גם אם לא נוצרה רשומת מייל)
  for (const c of activeInProcessRows || []) {
    if (!c.inProcessAt || c.inProcessAt < todayStart || c.inProcessAt > now) continue
    const key = `id:${c.id}`
    const fallbackApp = c.applications?.[0]
    const posTitle = c.inProcessPosition?.title || fallbackApp?.position?.title || null
    const empName = c.inProcessPosition?.employer?.name || fallbackApp?.position?.employer?.name || null
    const posLabel = [posTitle, empName ? `(${empName})` : null].filter(Boolean).join(' ')
    if (!posLabel && sentByCandidate.has(key)) continue
    const existing = sentByCandidate.get(key)
    if (!existing) {
      sentByCandidate.set(key, {
        candidateId: c.id,
        candidateName: c.name,
        phone: c.phone ?? null,
        positions: new Set(posLabel ? [posLabel] : []),
        latestSentAt: c.inProcessAt,
      })
      sentCandidateIds.push(c.id)
    } else if (posLabel) {
      existing.positions.add(posLabel)
    }
  }

  const sentToday: StatusDigestEntry[] = [...sentByCandidate.values()]
    .map((item) => ({
      candidateId: item.candidateId,
      candidateName: item.candidateName,
      phone: item.phone,
      positionTitle: [...item.positions].join(' • ') || null,
      employerName: null,
      updatedAt: item.latestSentAt,
      isRecentWindow: item.latestSentAt >= windowStart,
    }))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())

  const sentTodayCandidateIds = new Set(sentCandidateIds)
  const inProcessCandidates: StatusDigestInProcessEntry[] = (activeInProcessRows || [])
    .map((c) => {
      const fallbackApp = c.applications?.[0]
      const positionTitle = c.inProcessPosition?.title || fallbackApp?.position?.title || null
      const employerName =
        c.inProcessPosition?.employer?.name || fallbackApp?.position?.employer?.name || null
      const enteredToday = Boolean(
        (c.inProcessAt && c.inProcessAt >= todayStart && c.inProcessAt <= now) ||
          sentTodayCandidateIds.has(c.id)
      )
      const daysInProcess = c.inProcessAt
        ? Math.max(0, Math.floor((now.getTime() - new Date(c.inProcessAt).getTime()) / 86_400_000))
        : 0

      return {
        candidateId: c.id,
        candidateName: c.name,
        phone: c.phone,
        positionTitle,
        employerName,
        inProcessAt: c.inProcessAt,
        interviewDate: c.interviewDate,
        daysInProcess,
        enteredToday,
      }
    })
    .sort((a, b) => {
      if (a.enteredToday !== b.enteredToday) return a.enteredToday ? -1 : 1
      const aTime = a.inProcessAt ? new Date(a.inProcessAt).getTime() : 0
      const bTime = b.inProcessAt ? new Date(b.inProcessAt).getTime() : 0
      return bTime - aTime
    })

  return { sentToday, inProcessCandidates, sentTodayCandidateIds }
}

export async function collectStatusDigestStats(now: Date = new Date()): Promise<StatusDigestStats> {
  const { todayStart, monthStart, prevMonthStart, prevMonthSamePoint } =
    getStatusDigestPeriodBounds(now)

  const [
    uploadedToday,
    uploadedThisMonth,
    uploadedPrevMonth,
    inProcessTodayCount,
    inProcessThisMonthCount,
    inProcessPrevMonthCount,
    hiredToday,
    hiredThisMonth,
    hiredPrevMonth,
    rejectedTodayCount,
    rejectedThisMonthCount,
    rejectedPrevMonthCount,
    activeInProcessTotal,
    totalCandidates,
    activeHiredTotal,
    rejectedTotal,
    endedTotalCount,
    endedThisMonthRows,
    endedPrevMonthRows,
    droppedLogsThisMonth,
    droppedLogsPrevMonth,
    allDroppedLogs,
    sentMonthRows,
    sentPrevMonthRows,
    totalEmployerEmailSends,
    distinctSentRowsAllTime,
    appliedMonthRows,
    appliedPrevMonthRows,
    totalApplicationsCount,
    distinctAppliedCandidatesAllTime,
  ] = await Promise.all([
    prisma.candidate.count({ where: { createdAt: { gte: todayStart, lte: now } } }),
    prisma.candidate.count({ where: { createdAt: { gte: monthStart, lte: now } } }),
    prisma.candidate.count({ where: { createdAt: { gte: prevMonthStart, lte: prevMonthSamePoint } } }),

    prisma.candidate.count({ where: { inProcessAt: { gte: todayStart, lte: now, not: null } } }),
    prisma.candidate.count({ where: { inProcessAt: { gte: monthStart, lte: now, not: null } } }),
    prisma.candidate.count({
      where: { inProcessAt: { gte: prevMonthStart, lte: prevMonthSamePoint, not: null } },
    }),

    prisma.candidate.count({
      where: { ...CANDIDATE_HIRED_WHERE, hiredAt: { gte: todayStart, lte: now, not: null } },
    }),
    prisma.candidate.count({
      where: { ...CANDIDATE_HIRED_WHERE, hiredAt: { gte: monthStart, lte: now, not: null } },
    }),
    prisma.candidate.count({
      where: {
        ...CANDIDATE_HIRED_WHERE,
        hiredAt: { gte: prevMonthStart, lte: prevMonthSamePoint, not: null },
      },
    }),

    prisma.candidate.count({
      where: { ...CANDIDATE_REJECTED_WHERE, updatedAt: { gte: todayStart, lte: now } },
    }),
    prisma.candidate.count({
      where: { ...CANDIDATE_REJECTED_WHERE, updatedAt: { gte: monthStart, lte: now } },
    }),
    prisma.candidate.count({
      where: {
        ...CANDIDATE_REJECTED_WHERE,
        updatedAt: { gte: prevMonthStart, lte: prevMonthSamePoint },
      },
    }),

    prisma.candidate.count({ where: CANDIDATE_IN_PROCESS_WHERE }),
    prisma.candidate.count(),
    prisma.candidate.count({ where: CANDIDATE_HIRED_WHERE }),
    prisma.candidate.count({ where: CANDIDATE_REJECTED_WHERE }),
    prisma.candidate.count({ where: CANDIDATE_ENDED_WHERE }),

    prisma.candidate.findMany({
      where: {
        ...CANDIDATE_ENDED_WHERE,
        OR: [
          { employmentEndAt: { gte: monthStart, lte: now } },
          { employmentEndAt: null, updatedAt: { gte: monthStart, lte: now } },
        ],
      },
      select: { id: true, hiredAt: true, employmentEndAt: true, updatedAt: true },
    }),
    prisma.candidate.findMany({
      where: {
        ...CANDIDATE_ENDED_WHERE,
        OR: [
          { employmentEndAt: { gte: prevMonthStart, lte: prevMonthSamePoint } },
          { employmentEndAt: null, updatedAt: { gte: prevMonthStart, lte: prevMonthSamePoint } },
        ],
      },
      select: { id: true },
    }),
    prisma.activityLog?.findMany
      ? prisma.activityLog.findMany({
          where: {
            type: 'CANDIDATE_DROPPED_FROM_HIRED',
            createdAt: { gte: monthStart, lte: now },
          },
          select: { metadata: true, createdAt: true },
        })
      : Promise.resolve([]),
    prisma.activityLog?.findMany
      ? prisma.activityLog.findMany({
          where: {
            type: 'CANDIDATE_DROPPED_FROM_HIRED',
            createdAt: { gte: prevMonthStart, lte: prevMonthSamePoint },
          },
          select: { metadata: true },
        })
      : Promise.resolve([]),
    prisma.activityLog?.findMany
      ? prisma.activityLog.findMany({
          where: { type: 'CANDIDATE_DROPPED_FROM_HIRED' },
          select: { metadata: true },
        })
      : Promise.resolve([]),
    prisma.employerEmailHistory?.findMany
      ? prisma.employerEmailHistory.findMany({
          where: { sentAt: { gte: monthStart, lte: now } },
          select: { candidateId: true, candidateName: true, positionId: true, sentAt: true },
        })
      : Promise.resolve([]),
    prisma.employerEmailHistory?.findMany
      ? prisma.employerEmailHistory.findMany({
          where: { sentAt: { gte: prevMonthStart, lte: prevMonthSamePoint } },
          select: { candidateId: true, candidateName: true },
        })
      : Promise.resolve([]),
    prisma.employerEmailHistory?.count ? prisma.employerEmailHistory.count() : Promise.resolve(0),
    prisma.employerEmailHistory?.findMany
      ? prisma.employerEmailHistory.findMany({
          select: { candidateId: true, candidateName: true },
          distinct: ['candidateId', 'candidateName'],
        })
      : Promise.resolve([]),
    prisma.application?.findMany
      ? prisma.application.findMany({
          where: { appliedAt: { gte: monthStart, lte: now } },
          select: { candidateId: true, positionId: true, appliedAt: true },
        })
      : Promise.resolve([]),
    prisma.application?.findMany
      ? prisma.application.findMany({
          where: { appliedAt: { gte: prevMonthStart, lte: prevMonthSamePoint } },
          select: { candidateId: true },
        })
      : Promise.resolve([]),
    prisma.application?.count ? prisma.application.count() : Promise.resolve(0),
    prisma.application?.findMany
      ? prisma.application.findMany({
          select: { candidateId: true },
          distinct: ['candidateId'],
        })
      : Promise.resolve([]),
  ])

  const droppedTodayIds = new Set<string>()
  const droppedMonthIds = new Set<string>()
  const hiredAndDroppedMonthIds = new Set<string>()
  const droppedPrevMonthIds = new Set<string>()
  const droppedExtraAllTimeIds = new Set<string>()

  for (const row of endedThisMonthRows || []) {
    droppedMonthIds.add(row.id)
    const endDate = row.employmentEndAt || row.updatedAt
    if (endDate >= todayStart && endDate <= now) {
      droppedTodayIds.add(row.id)
    }
    if (row.hiredAt && row.hiredAt >= monthStart && row.hiredAt <= now) {
      hiredAndDroppedMonthIds.add(row.id)
    }
  }

  for (const row of endedPrevMonthRows || []) {
    droppedPrevMonthIds.add(row.id)
  }

  for (const log of droppedLogsThisMonth || []) {
    if (!log.metadata) continue
    try {
      const meta = JSON.parse(log.metadata) as { candidateId?: string; hiredAt?: string | null }
      if (!meta.candidateId) continue
      droppedMonthIds.add(meta.candidateId)
      if (log.createdAt >= todayStart && log.createdAt <= now) {
        droppedTodayIds.add(meta.candidateId)
      }
      if (meta.hiredAt) {
        const hiredDate = new Date(meta.hiredAt)
        if (!Number.isNaN(hiredDate.getTime()) && hiredDate >= monthStart && hiredDate <= now) {
          hiredAndDroppedMonthIds.add(meta.candidateId)
        }
      }
    } catch {
      // ignore malformed log metadata
    }
  }

  for (const log of droppedLogsPrevMonth || []) {
    if (!log.metadata) continue
    try {
      const meta = JSON.parse(log.metadata) as { candidateId?: string }
      if (meta.candidateId) droppedPrevMonthIds.add(meta.candidateId)
    } catch {
      // ignore malformed log metadata
    }
  }

  for (const log of allDroppedLogs || []) {
    if (!log.metadata) continue
    try {
      const meta = JSON.parse(log.metadata) as { candidateId?: string }
      if (meta.candidateId) droppedExtraAllTimeIds.add(meta.candidateId)
    } catch {
      // ignore malformed log metadata
    }
  }

  const sentTodayCandidateKeys = new Set<string>()
  const sentMonthCandidateKeys = new Set<string>()
  const sentTodayPairKeys = new Set<string>()
  const sentMonthPairKeys = new Set<string>()

  for (const row of (sentMonthRows || []) as Array<{
    candidateId?: string | null
    candidateName: string
    positionId?: string
    sentAt: Date
  }>) {
    const key = distinctSentKey(row)
    const pairKey = `${key}|pos:${row.positionId || key}`
    sentMonthCandidateKeys.add(key)
    sentMonthPairKeys.add(pairKey)
    if (row.sentAt >= todayStart && row.sentAt <= now) {
      sentTodayCandidateKeys.add(key)
      sentTodayPairKeys.add(pairKey)
    }
  }

  for (const app of (appliedMonthRows || []) as Array<{
    candidateId?: string
    positionId?: string
    appliedAt?: Date
  }>) {
    if (!app.candidateId || !app.appliedAt) continue
    const key = `id:${app.candidateId}`
    const pairKey = `${key}|pos:${app.positionId || ''}`
    sentMonthCandidateKeys.add(key)
    sentMonthPairKeys.add(pairKey)
    if (app.appliedAt >= todayStart && app.appliedAt <= now) {
      sentTodayCandidateKeys.add(key)
      sentTodayPairKeys.add(pairKey)
    }
  }

  const sentTodaySends = Math.max(
    sentTodayPairKeys.size,
    (sentMonthRows || []).filter((r) => r.sentAt >= todayStart && r.sentAt <= now).length
  )
  const sentMonthSends = Math.max(sentMonthPairKeys.size, (sentMonthRows || []).length)

  const sentPrevMonthCandidateKeys = new Set<string>()
  for (const row of sentPrevMonthRows || []) {
    sentPrevMonthCandidateKeys.add(distinctSentKey(row))
  }
  for (const app of (appliedPrevMonthRows || []) as Array<{ candidateId?: string }>) {
    if (app.candidateId) sentPrevMonthCandidateKeys.add(`id:${app.candidateId}`)
  }

  const allTimeSentKeys = new Set<string>()
  for (const row of distinctSentRowsAllTime || []) {
    allTimeSentKeys.add(distinctSentKey(row))
  }
  for (const app of (distinctAppliedCandidatesAllTime || []) as Array<{ candidateId?: string }>) {
    if (app.candidateId) allTimeSentKeys.add(`id:${app.candidateId}`)
  }
  const totalReferralSends = Math.max(totalEmployerEmailSends || 0, totalApplicationsCount || 0)

  const droppedFromHiredTotal = Math.max(
    endedTotalCount || 0,
    droppedMonthIds.size,
    droppedExtraAllTimeIds.size
  )

  return {
    uploaded: computeDigestMetric(
      'הועלו למערכת',
      uploadedToday,
      uploadedThisMonth,
      uploadedPrevMonth
    ),
    sentToEmployers: computeDigestMetric(
      'נשלחו למעסיקים',
      sentTodayCandidateKeys.size,
      sentMonthCandidateKeys.size,
      sentPrevMonthCandidateKeys.size
    ),
    inProcess: computeDigestMetric(
      'נכנסו לתהליך',
      Math.max(inProcessTodayCount, sentTodayCandidateKeys.size),
      Math.max(inProcessThisMonthCount, sentMonthCandidateKeys.size),
      inProcessPrevMonthCount
    ),
    hired: computeDigestMetric('גוייסו (התקבלו לעבודה)', hiredToday, hiredThisMonth, hiredPrevMonth),
    droppedFromHired: computeDigestMetric(
      'גוייסו וירדו מגיוס',
      droppedTodayIds.size,
      droppedMonthIds.size,
      droppedPrevMonthIds.size
    ),
    rejected: computeDigestMetric(
      'לא התקבלו',
      rejectedTodayCount,
      rejectedThisMonthCount,
      rejectedPrevMonthCount
    ),
    hiredAndDroppedThisMonth: hiredAndDroppedMonthIds.size,
    activeInProcessTotal,
    totals: {
      totalCandidates: totalCandidates || 0,
      totalSentCandidates: allTimeSentKeys.size,
      totalEmployerEmailSends: totalReferralSends,
      sentTodaySends,
      sentMonthSends,
      activeHiredTotal: activeHiredTotal || 0,
      droppedFromHiredTotal,
      rejectedTotal: rejectedTotal || 0,
    },
  }
}

export async function collectUploadedToday(
  now: Date = new Date(),
  recentSince?: Date
): Promise<StatusDigestUploadedEntry[]> {
  if (!prisma.candidate?.findMany) return []
  const { todayStart } = getStatusDigestPeriodBounds(now)
  const windowStart = recentSince ?? todayStart

  const rows = await prisma.candidate.findMany({
    where: {
      createdAt: { gte: todayStart, lte: now },
    },
    select: {
      id: true,
      name: true,
      phone: true,
      city: true,
      currentTitle: true,
      createdAt: true,
      uploadedBy: {
        select: { name: true, email: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  })

  return (rows || []).map((c) => ({
    candidateId: c.id,
    candidateName: c.name,
    phone: c.phone ?? null,
    city: c.city ?? null,
    currentTitle: c.currentTitle ?? null,
    uploadedByName: c.uploadedBy?.name || c.uploadedBy?.email || null,
    createdAt: c.createdAt,
    isRecentWindow: c.createdAt >= windowStart,
  }))
}

function israelDayKey(date: Date): string {
  const p = getIsraelDateParts(date)
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`
}

export async function collectPendingInterviews(now: Date = new Date()): Promise<{
  pendingInterviews: StatusDigestInterviewEntry[]
  metric: DigestMetricComparison
  pendingInterviewsTotal: number
  interviewsAwaitingResult: number
}> {
  const { todayStart, monthStart, prevMonthStart, prevMonthSamePoint } =
    getStatusDigestPeriodBounds(now)
  const ilNow = getIsraelDateParts(now)
  const nextDayUtc = new Date(Date.UTC(ilNow.year, ilNow.month - 1, ilNow.day) + 86_400_000)
  const tomorrowStart = israelWallTimeToUtc(
    nextDayUtc.getUTCFullYear(),
    nextDayUtc.getUTCMonth() + 1,
    nextDayUtc.getUTCDate(),
    0,
    0
  )
  const nextMonth = ilNow.month === 12 ? 1 : ilNow.month + 1
  const nextMonthYear = ilNow.month === 12 ? ilNow.year + 1 : ilNow.year
  const nextMonthStart = israelWallTimeToUtc(nextMonthYear, nextMonth, 1, 0, 0)
  const lookbackStart = new Date(todayStart.getTime() - 30 * 86_400_000)
  const prevMonthCompareEnd = new Date(
    Math.min(monthStart.getTime(), prevMonthSamePoint.getTime() + 86_400_000)
  )

  const [
    scheduledInterviewRows,
    candidateInterviewRows,
    monthInterviewRows,
    prevMonthInterviewRows,
    monthCandidateInterviewRows,
    prevMonthCandidateInterviewRows,
  ] = await Promise.all([
    prisma.interview?.findMany
      ? prisma.interview.findMany({
          where: {
            status: 'SCHEDULED',
            scheduledAt: { gte: lookbackStart },
          },
          include: {
            candidate: {
              select: {
                id: true,
                name: true,
                phone: true,
                hiredAt: true,
                employmentStatus: true,
                inProcessPositionId: true,
                applications: { select: { status: true } },
              },
            },
            position: {
              select: {
                id: true,
                title: true,
                employer: { select: { name: true } },
              },
            },
          },
          orderBy: { scheduledAt: 'asc' },
        })
      : Promise.resolve([]),
    prisma.candidate?.findMany
      ? prisma.candidate.findMany({
          where: {
            interviewDate: { gte: lookbackStart, not: null },
            hiredAt: null,
            OR: [
              { employmentStatus: null },
              { employmentStatus: { notIn: ['EMPLOYED', 'REJECTED', 'ENDED'] } },
            ],
          },
          select: {
            id: true,
            name: true,
            phone: true,
            hiredAt: true,
            employmentStatus: true,
            inProcessPositionId: true,
            interviewDate: true,
            inProcessPosition: {
              select: {
                title: true,
                employer: { select: { name: true } },
              },
            },
            applications: {
              orderBy: { updatedAt: 'desc' },
              take: 3,
              select: {
                status: true,
                position: {
                  select: {
                    title: true,
                    employer: { select: { name: true } },
                  },
                },
              },
            },
          },
          orderBy: { interviewDate: 'asc' },
        })
      : Promise.resolve([]),
    prisma.interview?.findMany
      ? prisma.interview.findMany({
          where: {
            status: { not: 'CANCELLED' },
            scheduledAt: { gte: monthStart, lt: nextMonthStart },
          },
          select: { candidateId: true, scheduledAt: true },
        })
      : Promise.resolve([]),
    prisma.interview?.findMany
      ? prisma.interview.findMany({
          where: {
            status: { not: 'CANCELLED' },
            OR: [
              { scheduledAt: { gte: prevMonthStart, lt: prevMonthCompareEnd } },
              {
                scheduledAt: { gte: prevMonthStart, lt: monthStart },
                createdAt: { lte: prevMonthSamePoint },
              },
            ],
          },
          select: { candidateId: true, scheduledAt: true },
        })
      : Promise.resolve([]),
    prisma.candidate?.findMany
      ? prisma.candidate.findMany({
          where: {
            interviewDate: { gte: monthStart, lt: nextMonthStart, not: null },
          },
          select: { id: true, interviewDate: true },
        })
      : Promise.resolve([]),
    prisma.candidate?.findMany
      ? prisma.candidate.findMany({
          where: {
            interviewDate: { gte: prevMonthStart, lt: prevMonthCompareEnd, not: null },
          },
          select: { id: true, interviewDate: true },
        })
      : Promise.resolve([]),
  ])

  const entriesMap = new Map<string, StatusDigestInterviewEntry>()
  const seenCandidateDays = new Set<string>()

  const classifyState = (scheduledAt: Date): StatusDigestInterviewEntry['interviewState'] => {
    if (scheduledAt >= todayStart && scheduledAt < tomorrowStart) return 'today'
    if (scheduledAt >= tomorrowStart) return 'upcoming'
    return 'awaiting_result'
  }

  for (const iv of scheduledInterviewRows || []) {
    if (!iv.candidate) continue
    const canonical = getCandidateCanonicalStatus(iv.candidate)
    if (canonical === 'hired' || canonical === 'rejected' || canonical === 'ended') continue

    const dayKey = `${iv.candidate.id}:${israelDayKey(iv.scheduledAt)}`
    const uniqueKey = `${dayKey}:${iv.position?.id || iv.id}`
    seenCandidateDays.add(dayKey)

    entriesMap.set(uniqueKey, {
      candidateId: iv.candidate.id,
      candidateName: iv.candidate.name,
      phone: iv.candidate.phone ?? null,
      positionTitle: iv.position?.title ?? null,
      employerName: iv.position?.employer?.name ?? null,
      interviewType: iv.type ?? null,
      location: iv.location ?? null,
      scheduledAt: iv.scheduledAt,
      interviewState: classifyState(iv.scheduledAt),
    })
  }

  for (const c of candidateInterviewRows || []) {
    if (!c.interviewDate) continue
    const canonical = getCandidateCanonicalStatus(c)
    if (canonical === 'hired' || canonical === 'rejected' || canonical === 'ended') continue

    const dayKey = `${c.id}:${israelDayKey(c.interviewDate)}`
    if (seenCandidateDays.has(dayKey)) continue
    seenCandidateDays.add(dayKey)

    const fallbackApp = c.applications?.find(
      (a) => a.status !== 'REJECTED' && a.status !== 'WITHDRAWN'
    )
    const positionTitle = c.inProcessPosition?.title || fallbackApp?.position?.title || null
    const employerName =
      c.inProcessPosition?.employer?.name || fallbackApp?.position?.employer?.name || null

    entriesMap.set(dayKey, {
      candidateId: c.id,
      candidateName: c.name,
      phone: c.phone ?? null,
      positionTitle,
      employerName,
      interviewType: null,
      location: null,
      scheduledAt: c.interviewDate,
      interviewState: classifyState(c.interviewDate),
    })
  }

  const stateRank: Record<StatusDigestInterviewEntry['interviewState'], number> = {
    today: 0,
    upcoming: 1,
    awaiting_result: 2,
  }

  const pendingInterviews = [...entriesMap.values()].sort((a, b) => {
    if (stateRank[a.interviewState] !== stateRank[b.interviewState]) {
      return stateRank[a.interviewState] - stateRank[b.interviewState]
    }
    if (a.interviewState === 'awaiting_result') {
      return b.scheduledAt.getTime() - a.scheduledAt.getTime()
    }
    return a.scheduledAt.getTime() - b.scheduledAt.getTime()
  })

  const todayKeys = new Set<string>()
  const monthKeys = new Set<string>()
  const prevMonthKeys = new Set<string>()

  for (const entry of pendingInterviews) {
    const key = `${entry.candidateId}:${israelDayKey(entry.scheduledAt)}`
    if (entry.interviewState === 'today') {
      todayKeys.add(key)
    }
    if (entry.scheduledAt >= monthStart && entry.scheduledAt < nextMonthStart) {
      monthKeys.add(key)
    }
  }

  for (const row of monthInterviewRows || []) {
    if (!row.candidateId || !row.scheduledAt) continue
    const key = `${row.candidateId}:${israelDayKey(row.scheduledAt)}`
    monthKeys.add(key)
    if (row.scheduledAt >= todayStart && row.scheduledAt < tomorrowStart) {
      todayKeys.add(key)
    }
  }

  for (const row of monthCandidateInterviewRows || []) {
    if (!row.id || !row.interviewDate) continue
    const key = `${row.id}:${israelDayKey(row.interviewDate)}`
    monthKeys.add(key)
    if (row.interviewDate >= todayStart && row.interviewDate < tomorrowStart) {
      todayKeys.add(key)
    }
  }

  for (const row of prevMonthInterviewRows || []) {
    if (!row.candidateId || !row.scheduledAt) continue
    prevMonthKeys.add(`${row.candidateId}:${israelDayKey(row.scheduledAt)}`)
  }

  for (const row of prevMonthCandidateInterviewRows || []) {
    if (!row.id || !row.interviewDate) continue
    prevMonthKeys.add(`${row.id}:${israelDayKey(row.interviewDate)}`)
  }

  const interviewsAwaitingResult = pendingInterviews.filter(
    (iv) => iv.interviewState === 'awaiting_result'
  ).length

  return {
    pendingInterviews,
    metric: computeDigestMetric(
      'ראיונות עבודה שממתינים',
      todayKeys.size,
      monthKeys.size,
      prevMonthKeys.size
    ),
    pendingInterviewsTotal: pendingInterviews.length,
    interviewsAwaitingResult,
  }
}

export async function runCandidateStatusDigest(
  now: Date = new Date(),
  options?: { forceSend?: boolean }
) {
  const { since, until, windowLabel, reportTimeLabel } = getStatusDigestWindow(now)
  const { todayStart } = getStatusDigestPeriodBounds(now)
  const entriesSince = since < todayStart ? since : todayStart
  const forceSend = Boolean(options?.forceSend)
  const markerKey = !forceSend && prisma.clientOutreachSetting?.create
    ? getStatusDigestMarkerKey(now, reportTimeLabel)
    : null

  if (markerKey) {
    try {
      await prisma.clientOutreachSetting.create({
        data: { key: markerKey, value: now.toISOString() },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return {
          since: since.toISOString(),
          until: until.toISOString(),
          windowLabel,
          reportTimeLabel,
          sent: false,
          reason: 'already_sent' as const,
        }
      }
      throw error
    }
  }

  let sendResult: Awaited<ReturnType<typeof sendCandidateStatusDigestEmail>>
  let hired: StatusDigestEntry[] = []
  let rejected: StatusDigestEntry[] = []
  let droppedFromHired: StatusDigestEntry[] = []
  let uploadedToday: StatusDigestUploadedEntry[] = []
  let sentToday: StatusDigestEntry[] = []
  let inProcessCandidates: StatusDigestInProcessEntry[] = []
  let pendingInterviews: StatusDigestInterviewEntry[] = []
  let stats: StatusDigestStats

  try {
    const [entriesResult, dailyResult, computedStats, uploadedRows] = await Promise.all([
      collectStatusDigestEntries(entriesSince, until, { recentWindowSince: since }),
      collectDailySentAndInProcess(now, since),
      collectStatusDigestStats(now),
      collectUploadedToday(now, since),
    ])
    const interviewsResult = await collectPendingInterviews(now)
    hired = entriesResult.hired
    rejected = entriesResult.rejected
    droppedFromHired = entriesResult.droppedFromHired
    uploadedToday = uploadedRows
    sentToday = dailyResult.sentToday
    inProcessCandidates = dailyResult.inProcessCandidates
    pendingInterviews = interviewsResult.pendingInterviews
    stats = computedStats
    stats.pendingInterviews = interviewsResult.metric
    if (stats.totals) {
      stats.totals.pendingInterviewsTotal = interviewsResult.pendingInterviewsTotal
      stats.totals.interviewsAwaitingResult = interviewsResult.interviewsAwaitingResult
    }

    if (uploadedToday.length > stats.uploaded.today) {
      stats.uploaded = computeDigestMetric(
        stats.uploaded.label,
        uploadedToday.length,
        Math.max(stats.uploaded.thisMonth, uploadedToday.length),
        stats.uploaded.prevMonthToDate
      )
    }

    if (sentToday.length > (stats.sentToEmployers?.today ?? 0) && stats.sentToEmployers) {
      stats.sentToEmployers = computeDigestMetric(
        stats.sentToEmployers.label,
        sentToday.length,
        Math.max(stats.sentToEmployers.thisMonth, sentToday.length),
        stats.sentToEmployers.prevMonthToDate
      )
      if (stats.totals && stats.totals.sentTodaySends < sentToday.length) {
        stats.totals.sentTodaySends = sentToday.length
      }
    }
    if (hired.length > stats.hired.today && entriesSince >= todayStart) {
      stats.hired = computeDigestMetric(
        stats.hired.label,
        hired.length,
        Math.max(stats.hired.thisMonth, hired.length),
        stats.hired.prevMonthToDate
      )
    }
    if (rejected.length > stats.rejected.today && entriesSince >= todayStart) {
      stats.rejected = computeDigestMetric(
        stats.rejected.label,
        rejected.length,
        Math.max(stats.rejected.thisMonth, rejected.length),
        stats.rejected.prevMonthToDate
      )
    }

    sendResult = await sendCandidateStatusDigestEmail({
      hired,
      rejected,
      droppedFromHired,
      uploadedToday,
      sentToday,
      inProcessCandidates,
      pendingInterviews,
      windowLabel,
      reportTimeLabel,
      stats,
      now,
      forceSend,
    })

    if (!sendResult.sent && sendResult.reason === 'error' && markerKey) {
      await prisma.clientOutreachSetting.delete({ where: { key: markerKey } }).catch(() => {})
    }
  } catch (error) {
    if (markerKey) {
      await prisma.clientOutreachSetting.delete({ where: { key: markerKey } }).catch(() => {})
    }
    throw error
  }

  return {
    since: since.toISOString(),
    until: until.toISOString(),
    windowLabel,
    reportTimeLabel,
    uploadedTodayCount: uploadedToday.length,
    hiredCount: hired.length,
    rejectedCount: rejected.length,
    droppedFromHiredCount: droppedFromHired.length,
    sentTodayCount: sentToday.length,
    inProcessCount: inProcessCandidates.length,
    pendingInterviewsCount: pendingInterviews.length,
    stats,
    ...sendResult,
  }
}
