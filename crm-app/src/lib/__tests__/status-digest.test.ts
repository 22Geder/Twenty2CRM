import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  candidateFindMany: vi.fn(),
  candidateCount: vi.fn(),
  applicationFindMany: vi.fn(),
  activityLogFindMany: vi.fn(),
  employerEmailFindMany: vi.fn(),
  employerEmailCount: vi.fn(),
  interviewFindMany: vi.fn(),
  settingCreate: vi.fn(),
  settingDelete: vi.fn(),
  sendCrmEmail: vi.fn(),
}))

vi.mock('../prisma', () => ({
  prisma: {
    candidate: {
      findMany: mocks.candidateFindMany,
      count: mocks.candidateCount,
    },
    application: { findMany: mocks.applicationFindMany },
    activityLog: { findMany: mocks.activityLogFindMany },
    employerEmailHistory: {
      findMany: mocks.employerEmailFindMany,
      count: mocks.employerEmailCount,
    },
    interview: {
      findMany: mocks.interviewFindMany,
    },
    clientOutreachSetting: {
      create: mocks.settingCreate,
      delete: mocks.settingDelete,
    },
  },
}))

vi.mock('../email-sender', () => ({
  sendCrmEmail: (...args: unknown[]) => mocks.sendCrmEmail(...args),
}))

import { collectStatusDigestEntries, runCandidateStatusDigest } from '../status-digest'
import { getCandidateCanonicalStatus } from '../candidate-status'

describe('status-digest', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.sendCrmEmail.mockResolvedValue({ method: 'resend' })
    mocks.candidateFindMany.mockResolvedValue([])
    mocks.candidateCount.mockResolvedValue(0)
    mocks.applicationFindMany.mockResolvedValue([])
    mocks.activityLogFindMany.mockResolvedValue([])
    mocks.employerEmailFindMany.mockResolvedValue([])
    mocks.employerEmailCount.mockResolvedValue(0)
    mocks.interviewFindMany.mockResolvedValue([])
    mocks.settingCreate.mockResolvedValue({ key: 'status-digest:2026-12-03:15:00', value: '' })
    mocks.settingDelete.mockResolvedValue({})
  })

  it('מאחד מועמדים ומועמדויות ללא כפילויות ומסנן גיוסים ישנים שנצפו היום', async () => {
    const hiredTime = new Date('2026-12-02T08:15:00Z')
    const oldHiredTime = new Date('2026-10-10T08:15:00Z')
    const rejectedTime = new Date('2026-12-02T08:45:00Z')

    mocks.candidateFindMany
      .mockResolvedValueOnce([
        {
          id: 'cand-1',
          name: 'רועי כהן',
          phone: '0501112233',
          employmentStatus: 'EMPLOYED',
          hiredAt: hiredTime,
          updatedAt: hiredTime,
          hiredToEmployer: { name: 'סלע לוגיסטיקה' },
          inProcessPosition: null,
          applications: [
            {
              status: 'HIRED',
              rejectedAt: null,
              rejectionReason: null,
              updatedAt: hiredTime,
              position: { title: 'מחסנאי', employer: { name: 'סלע לוגיסטיקה' } },
            },
          ],
        },
        {
          id: 'cand-old-hire',
          name: 'ותיק ישן',
          phone: '0500000000',
          employmentStatus: 'EMPLOYED',
          hiredAt: oldHiredTime,
          updatedAt: hiredTime,
          hiredToEmployer: { name: 'מעסיק ישן' },
          inProcessPosition: null,
          applications: [],
        },
      ])
      .mockResolvedValueOnce([])

    mocks.applicationFindMany.mockResolvedValue([
      {
        status: 'HIRED',
        rejectedAt: null,
        rejectionReason: null,
        updatedAt: hiredTime,
        candidate: {
          id: 'cand-1',
          name: 'רועי כהן',
          phone: '0501112233',
          employmentStatus: 'EMPLOYED',
          hiredAt: hiredTime,
        },
        position: { title: 'מחסנאי', employer: { name: 'סלע לוגיסטיקה' } },
      },
      {
        status: 'REJECTED',
        rejectedAt: rejectedTime,
        rejectionReason: 'מרחק רב מדי',
        updatedAt: rejectedTime,
        candidate: {
          id: 'cand-2',
          name: 'נועה לוי',
          phone: '0549998877',
          employmentStatus: 'REJECTED',
          hiredAt: null,
        },
        position: { title: 'מזכירה', employer: { name: 'חברה ב' } },
      },
    ])

    const result = await collectStatusDigestEntries(
      new Date('2026-12-02T07:00:00Z'),
      new Date('2026-12-02T10:00:00Z')
    )

    expect(result.hired).toHaveLength(1)
    expect(result.hired[0]).toMatchObject({
      candidateId: 'cand-1',
      candidateName: 'רועי כהן',
      positionTitle: 'מחסנאי',
      employerName: 'סלע לוגיסטיקה',
    })

    expect(result.rejected).toHaveLength(1)
    expect(result.rejected[0]).toMatchObject({
      candidateId: 'cand-2',
      candidateName: 'נועה לוי',
      positionTitle: 'מזכירה',
      employerName: 'חברה ב',
      rejectionReason: 'מרחק רב מדי',
    })
  })

  it('לא שולח מייל כשאין עדכונים בחלון הזמן ואין פעילות היום', async () => {
    const res = await runCandidateStatusDigest(new Date('2026-12-02T10:00:00Z'))
    expect(res.sent).toBe(false)
    expect(res.reason).toBe('empty')
    expect(mocks.sendCrmEmail).not.toHaveBeenCalled()
  })

  it('מחשב טבלה מסונכרנת מלאה: הועלו, נשלחו היום, בתהליך (היום ובכללי), גוייסו, ירדו ולא התקבלו', async () => {
    mocks.candidateCount
      .mockResolvedValueOnce(6)    // uploadedToday
      .mockResolvedValueOnce(50)   // uploadedThisMonth
      .mockResolvedValueOnce(40)   // uploadedPrevMonth (+25%)
      .mockResolvedValueOnce(2)    // inProcessTodayCount
      .mockResolvedValueOnce(12)   // inProcessThisMonthCount
      .mockResolvedValueOnce(16)   // inProcessPrevMonthCount
      .mockResolvedValueOnce(1)    // hiredToday
      .mockResolvedValueOnce(8)    // hiredThisMonth
      .mockResolvedValueOnce(4)    // hiredPrevMonth (+100%)
      .mockResolvedValueOnce(1)    // rejectedTodayCount
      .mockResolvedValueOnce(2)    // rejectedThisMonthCount
      .mockResolvedValueOnce(2)    // rejectedPrevMonthCount (0%)
      .mockResolvedValueOnce(11)   // activeInProcessTotal
      .mockResolvedValueOnce(1500) // totalCandidates
      .mockResolvedValueOnce(85)   // activeHiredTotal
      .mockResolvedValueOnce(120)  // rejectedTotal
      .mockResolvedValueOnce(7)    // endedTotalCount

    const sentTodayRows = [
      {
        candidateId: 'cand-s1',
        candidateName: 'איתי שלום',
        positionId: 'p1',
        positionTitle: 'מלגזן',
        employerName: 'סלע',
        sentAt: new Date('2026-12-02T09:20:00Z'),
      },
      {
        candidateId: 'cand-s1',
        candidateName: 'איתי שלום',
        positionId: 'p2',
        positionTitle: 'מחסנאי',
        employerName: 'לוגיסטיקר',
        sentAt: new Date('2026-12-02T09:25:00Z'),
      },
      {
        candidateId: 'cand-s2',
        candidateName: 'מיכל ברק',
        positionId: 'p3',
        positionTitle: 'פקידת קבלה',
        employerName: 'אוויס',
        sentAt: new Date('2026-12-02T08:10:00Z'),
      },
    ]

    mocks.employerEmailFindMany
      .mockResolvedValueOnce(sentTodayRows)
      .mockResolvedValueOnce(sentTodayRows)
      .mockResolvedValueOnce([{ candidateId: 'cand-prev', candidateName: 'קודם' }])
      .mockResolvedValueOnce([
        { candidateId: 'cand-s1', candidateName: 'איתי שלום' },
        { candidateId: 'cand-s2', candidateName: 'מיכל ברק' },
      ])
    mocks.employerEmailCount.mockResolvedValue(320)

    const res = await runCandidateStatusDigest(new Date('2026-12-02T10:00:00Z'))
    expect(res.sent).toBe(true)
    expect(res.sentTodayCount).toBe(2)
    expect(res.stats.uploaded).toMatchObject({ today: 6, thisMonth: 50, prevMonthToDate: 40, changePercent: 25, trend: 'up' })
    expect(res.stats.sentToEmployers).toMatchObject({ today: 2, thisMonth: 2, prevMonthToDate: 1, changePercent: 100, trend: 'up' })
    expect(res.stats.inProcess).toMatchObject({ today: 2, thisMonth: 12, prevMonthToDate: 16, changePercent: -25, trend: 'down' })
    expect(res.stats.hired).toMatchObject({ today: 1, thisMonth: 8, prevMonthToDate: 4, changePercent: 100, trend: 'up' })
    expect(res.stats.droppedFromHired).toMatchObject({ today: 0, thisMonth: 0, prevMonthToDate: 0, changePercent: 0, trend: 'flat' })
    expect(res.stats.rejected).toMatchObject({ today: 1, thisMonth: 2, prevMonthToDate: 2, changePercent: 0, trend: 'flat' })
    expect(res.stats.activeInProcessTotal).toBe(11)
    expect(res.stats.totals).toMatchObject({
      totalCandidates: 1500,
      totalSentCandidates: 2,
      totalEmployerEmailSends: 320,
      sentTodaySends: 3,
      sentMonthSends: 3,
      activeHiredTotal: 85,
      droppedFromHiredTotal: 7,
      rejectedTotal: 120,
    })
    expect(mocks.sendCrmEmail).toHaveBeenCalledTimes(1)
  })

  it('סופר מועמדים שגוייסו החודש וירדו מגיוס ללא כפילויות', async () => {
    mocks.candidateFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'cand-drop-1',
          name: 'אבי מזרחי',
          phone: '0502223344',
          employmentEndAt: new Date('2026-12-02T09:00:00Z'),
          updatedAt: new Date('2026-12-02T09:00:00Z'),
          hiredToEmployer: { name: 'מעסיק א' },
          applications: [],
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'cand-drop-1',
          hiredAt: new Date('2026-12-01T08:00:00Z'),
          employmentEndAt: new Date('2026-12-02T09:00:00Z'),
          updatedAt: new Date('2026-12-02T09:00:00Z'),
        },
      ])
      .mockResolvedValueOnce([])

    mocks.activityLogFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          createdAt: new Date('2026-12-02T09:00:00Z'),
          metadata: JSON.stringify({
            candidateId: 'cand-drop-1',
            hiredAt: '2026-12-01T08:00:00.000Z',
          }),
        },
        {
          createdAt: new Date('2026-12-02T09:30:00Z'),
          metadata: JSON.stringify({
            candidateId: 'cand-drop-2',
            hiredAt: '2026-12-01T10:00:00.000Z',
          }),
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])

    const res = await runCandidateStatusDigest(new Date('2026-12-02T10:00:00Z'))
    expect(res.sent).toBe(true)
    expect(res.droppedFromHiredCount).toBe(1)
    expect(res.stats.droppedFromHired).toMatchObject({ today: 2, thisMonth: 2, prevMonthToDate: 0, trend: 'up' })
    expect(res.stats.hiredAndDroppedThisMonth).toBe(2)
  })

  it('מסווג סטטוס קנוני בתיאום מלא עם מסך סטטוס חודשי (כולל ENDED לפני EMPLOYED/hiredAt)', () => {
    expect(
      getCandidateCanonicalStatus({
        employmentStatus: 'ENDED',
        hiredAt: new Date('2026-11-10T10:00:00Z'),
      })
    ).toBe('ended')

    expect(
      getCandidateCanonicalStatus({
        employmentStatus: null,
        hiredAt: new Date('2026-12-03T08:00:00Z'),
      })
    ).toBe('hired')

    expect(
      getCandidateCanonicalStatus({
        employmentStatus: null,
        hiredAt: null,
        inProcessPositionId: 'pos-123',
      })
    ).toBe('in-process')

    expect(
      getCandidateCanonicalStatus({
        employmentStatus: 'REJECTED',
        hiredAt: null,
      })
    ).toBe('rejected')
  })

  it('מונע שליחה כפולה של אותו דוח באותו חלון שעה (idempotency)', async () => {
    const { Prisma } = await import('@prisma/client')
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '5.22.0',
    })

    mocks.candidateCount.mockResolvedValue(5)
    mocks.settingCreate
      .mockResolvedValueOnce({ key: 'status-digest:2026-12-03:15:00', value: '' })
      .mockRejectedValueOnce(p2002)

    const now = new Date('2026-12-03T13:00:05Z') // 15:00 IL
    const first = await runCandidateStatusDigest(now)
    const second = await runCandidateStatusDigest(now)

    expect(first.sent).toBe(true)
    expect(second.sent).toBe(false)
    expect(second.reason).toBe('already_sent')
    expect(mocks.sendCrmEmail).toHaveBeenCalledTimes(1)
    expect(mocks.settingCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ key: 'status-digest:2026-12-03:15:00' }),
    })
  })

  it('כולל בסיכום הקבוע את רשימת המועמדים שעלו היום למערכת', async () => {
    const uploadedTime = new Date('2026-12-02T09:15:00Z')
    mocks.candidateFindMany
      .mockResolvedValueOnce([]) // collectStatusDigestEntries: candidates
      .mockResolvedValueOnce([]) // collectStatusDigestEntries: droppedCandidates
      .mockResolvedValueOnce([]) // collectDailySentAndInProcess: activeInProcessRows
      .mockResolvedValueOnce([]) // collectStatusDigestStats: endedMonthRows
      .mockResolvedValueOnce([]) // collectStatusDigestStats: endedPrevMonthRows
      .mockResolvedValueOnce([   // collectUploadedToday
        {
          id: 'cand-up-1',
          name: 'יוסי לוי',
          phone: '0541112233',
          city: 'לוד',
          currentTitle: 'נהג ג׳',
          createdAt: uploadedTime,
          uploadedBy: { name: 'Liel', email: 'liel@twenty.com' },
        },
      ])

    const res = await runCandidateStatusDigest(new Date('2026-12-02T10:00:00Z'))
    expect(res.sent).toBe(true)
    expect(res.uploadedTodayCount).toBe(1)
    expect(res.stats.uploaded.today).toBe(1)
    expect(mocks.sendCrmEmail).toHaveBeenCalledTimes(1)
    const html = mocks.sendCrmEmail.mock.calls[0][0].html as string
    expect(html).toContain('עלו היום למערכת (1)')
    expect(html).toContain('יוסי לוי')
    expect(html).toContain('נהג ג׳ • לוד')
  })

  it('מאחד ראיונות עבודה שממתינים (היום, קרובים וממתינים לתוצאה) ללא כפילויות ומסנן מועמדים שנסגרו', async () => {
    const now = new Date('2026-12-14T10:00:00Z') // 12:00 IL (Monday)
    const todayAfternoon = new Date('2026-12-14T13:30:00Z') // 15:30 IL today
    const tomorrowMorning = new Date('2026-12-15T07:30:00Z') // 09:30 IL tomorrow
    const yesterdayPast = new Date('2026-12-13T09:00:00Z')   // yesterday awaiting result

    mocks.interviewFindMany
      .mockResolvedValueOnce([
        // 1. ראיון היום מטבלת Interview
        {
          id: 'iv-today',
          type: 'ONSITE',
          location: 'אשדוד',
          scheduledAt: todayAfternoon,
          candidate: {
            id: 'cand-iv-1',
            name: 'דנה שפירא',
            phone: '0521112233',
            hiredAt: null,
            employmentStatus: 'IN_PROCESS',
            inProcessPositionId: 'pos-1',
            applications: [],
          },
          position: { id: 'pos-1', title: 'מנהלת חשבונות', employer: { name: 'סלע לוגיסטיקה' } },
        },
        // 2. מועמד שכבר התקבל - חייב להיות מסונן החוצה
        {
          id: 'iv-closed',
          type: 'PHONE',
          location: null,
          scheduledAt: tomorrowMorning,
          candidate: {
            id: 'cand-hired',
            name: 'כבר התקבל',
            phone: '0500000001',
            hiredAt: new Date('2026-12-14T08:00:00Z'),
            employmentStatus: 'EMPLOYED',
            inProcessPositionId: null,
            applications: [],
          },
          position: { id: 'pos-2', title: 'מחסנאי', employer: { name: 'חברה ב' } },
        },
      ])
      .mockResolvedValueOnce([]) // monthInterviewRows
      .mockResolvedValueOnce([]) // prevMonthInterviewRows

    mocks.candidateFindMany
      .mockResolvedValueOnce([]) // collectStatusDigestEntries: candidates
      .mockResolvedValueOnce([]) // collectStatusDigestEntries: droppedCandidates
      .mockResolvedValueOnce([]) // collectDailySentAndInProcess: activeInProcessRows
      .mockResolvedValueOnce([]) // collectStatusDigestStats: endedMonthRows
      .mockResolvedValueOnce([]) // collectStatusDigestStats: endedPrevMonthRows
      .mockResolvedValueOnce([]) // collectUploadedToday
      .mockResolvedValueOnce([   // collectPendingInterviews: candidateInterviewRows
        // כפילות באותו יום ל-cand-iv-1 -> לא ייספר פעמיים
        {
          id: 'cand-iv-1',
          name: 'דנה שפירא',
          phone: '0521112233',
          hiredAt: null,
          employmentStatus: 'IN_PROCESS',
          inProcessPositionId: 'pos-1',
          interviewDate: todayAfternoon,
          inProcessPosition: { title: 'מנהלת חשבונות', employer: { name: 'סלע לוגיסטיקה' } },
          applications: [],
        },
        // ראיון קרוב למחר משדה interviewDate בכרטיס המועמד
        {
          id: 'cand-iv-2',
          name: 'עומר כץ',
          phone: '0543334455',
          hiredAt: null,
          employmentStatus: 'IN_PROCESS',
          inProcessPositionId: 'pos-3',
          interviewDate: tomorrowMorning,
          inProcessPosition: { title: 'מלגזן', employer: { name: 'לוגיסטיקר' } },
          applications: [],
        },
        // ראיון מאתמול שעדיין בתהליך וממתין לתוצאה
        {
          id: 'cand-iv-3',
          name: 'שני פרץ',
          phone: '0536667788',
          hiredAt: null,
          employmentStatus: 'IN_PROCESS',
          inProcessPositionId: 'pos-4',
          interviewDate: yesterdayPast,
          inProcessPosition: { title: 'פקידת תפעול', employer: { name: 'אוויס' } },
          applications: [],
        },
      ])
      .mockResolvedValueOnce([]) // monthCandidateInterviewRows
      .mockResolvedValueOnce([]) // prevMonthCandidateInterviewRows

    const res = await runCandidateStatusDigest(now)

    expect(res.sent).toBe(true)
    expect(res.pendingInterviewsCount).toBe(3)
    expect(res.stats.pendingInterviews).toMatchObject({
      label: 'ראיונות עבודה שממתינים',
      today: 1,
      thisMonth: 3,
      prevMonthToDate: 0,
      trend: 'up',
    })
    expect(res.stats.totals).toMatchObject({
      pendingInterviewsTotal: 3,
      interviewsAwaitingResult: 1,
    })

    const subject = mocks.sendCrmEmail.mock.calls[0][0].subject as string
    const html = mocks.sendCrmEmail.mock.calls[0][0].html as string
    expect(subject).toContain('ראיונות: 3')
    expect(html).toContain('ראיונות עבודה שממתינים (3 בכללי | 1 היום | 1 ממתינים לתוצאה)')
    expect(html).toContain('דנה שפירא')
    expect(html).toContain('ראיון פרונטלי · אשדוד')
    expect(html).toContain('עומר כץ')
    expect(html).toContain('שני פרץ')
    expect(html).not.toContain('כבר התקבל')
  })
})
