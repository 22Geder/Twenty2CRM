import { prisma } from './prisma'
import {
  CANDIDATE_ENDED_WHERE,
  CANDIDATE_HIRED_WHERE,
  CANDIDATE_IN_PROCESS_WHERE,
  CANDIDATE_REJECTED_WHERE,
} from './candidate-status'
import {
  computeDigestMetric,
  getStatusDigestPeriodBounds,
  getStatusDigestWindow,
  sendCandidateStatusDigestEmail,
  type StatusDigestEntry,
  type StatusDigestInProcessEntry,
  type StatusDigestStats,
} from './process-notifications'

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

  const [sentRowsToday, activeInProcessRows] = await Promise.all([
    prisma.employerEmailHistory?.findMany
      ? prisma.employerEmailHistory.findMany({
          where: { sentAt: { gte: todayStart, lte: now } },
          orderBy: { sentAt: 'desc' },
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
    ...new Set(sentRowsToday.map((r) => r.candidateId).filter((id): id is string => Boolean(id))),
  ]
  const phoneByCandidateId = new Map<string, string | null>()
  if (sentCandidateIds.length > 0 && prisma.candidate?.findMany) {
    const phoneRows = await prisma.candidate.findMany({
      where: { id: { in: sentCandidateIds } },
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
          select: { candidateId: true, candidateName: true, sentAt: true },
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
  let sentTodaySends = 0
  const sentMonthSends = (sentMonthRows || []).length

  for (const row of sentMonthRows || []) {
    const key = distinctSentKey(row)
    sentMonthCandidateKeys.add(key)
    if (row.sentAt >= todayStart && row.sentAt <= now) {
      sentTodayCandidateKeys.add(key)
      sentTodaySends++
    }
  }

  const sentPrevMonthCandidateKeys = new Set<string>()
  for (const row of sentPrevMonthRows || []) {
    sentPrevMonthCandidateKeys.add(distinctSentKey(row))
  }

  const allTimeSentKeys = new Set<string>()
  for (const row of distinctSentRowsAllTime || []) {
    allTimeSentKeys.add(distinctSentKey(row))
  }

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
      totalEmployerEmailSends: totalEmployerEmailSends || 0,
      sentTodaySends,
      sentMonthSends,
      activeHiredTotal: activeHiredTotal || 0,
      droppedFromHiredTotal,
      rejectedTotal: rejectedTotal || 0,
    },
  }
}

export async function runCandidateStatusDigest(
  now: Date = new Date(),
  options?: { forceSend?: boolean }
) {
  const { since, until, windowLabel, reportTimeLabel } = getStatusDigestWindow(now)
  const { todayStart } = getStatusDigestPeriodBounds(now)
  const entriesSince = since < todayStart ? since : todayStart

  const [{ hired, rejected, droppedFromHired }, { sentToday, inProcessCandidates }, stats] =
    await Promise.all([
      collectStatusDigestEntries(entriesSince, until, { recentWindowSince: since }),
      collectDailySentAndInProcess(now, since),
      collectStatusDigestStats(now),
    ])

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

  const sendResult = await sendCandidateStatusDigestEmail({
    hired,
    rejected,
    droppedFromHired,
    sentToday,
    inProcessCandidates,
    windowLabel,
    reportTimeLabel,
    stats,
    now,
    forceSend: options?.forceSend,
  })

  return {
    since: since.toISOString(),
    until: until.toISOString(),
    windowLabel,
    reportTimeLabel,
    hiredCount: hired.length,
    rejectedCount: rejected.length,
    droppedFromHiredCount: droppedFromHired.length,
    sentTodayCount: sentToday.length,
    inProcessCount: inProcessCandidates.length,
    stats,
    ...sendResult,
  }
}
