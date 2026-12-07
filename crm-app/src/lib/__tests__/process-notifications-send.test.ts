import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sendCrmEmail = vi.fn().mockResolvedValue({ method: 'resend' })
const sendViaGmailApi = vi.fn().mockResolvedValue({ sentFrom: 'office@hr22group.com' })

vi.mock('../email-sender', () => ({
  sendCrmEmail: (...args: unknown[]) => sendCrmEmail(...args),
}))

vi.mock('../gmail-send', () => ({
  sendViaGmailApi: (...args: unknown[]) => sendViaGmailApi(...args),
}))

import {
  computeDigestMetric,
  getStatusDigestPeriodBounds,
  getStatusDigestWindow,
  sendCandidateStatusChangeEmail,
  sendCandidateStatusDigestEmail,
  sendCandidateUploadEmail,
  sendProcessEntryEmail,
  shouldSendImmediateStatusEmail,
} from '../process-notifications'

const ORIGINAL_NOTIFY = process.env.CRM_NOTIFY_EMAIL

describe('notification email recipients', () => {
  beforeEach(() => {
    sendCrmEmail.mockClear()
    sendViaGmailApi.mockClear()
    process.env.CRM_NOTIFY_EMAIL = '22geder@gmail.com, liel@twenty.com'
  })

  afterEach(() => {
    if (ORIGINAL_NOTIFY === undefined) {
      delete process.env.CRM_NOTIFY_EMAIL
    } else {
      process.env.CRM_NOTIFY_EMAIL = ORIGINAL_NOTIFY
    }
  })

  it('אינו שולח מייל מיידי בהעלאת מועמד (מוחלף בסיכומי 09:00 / 12:00 / 15:00)', async () => {
    await sendCandidateUploadEmail({
      candidateName: 'מועמד בדיקה',
      createdCandidate: true,
      uploadedByName: 'Liel',
      candidateId: 'candidate-1',
    })
    await sendCandidateUploadEmail({
      candidateName: 'מועמד בדיקה 2',
      createdCandidate: false,
      uploadedByName: '22geder',
      candidateId: 'candidate-2',
    })

    expect(sendCrmEmail).not.toHaveBeenCalled()
    expect(sendViaGmailApi).not.toHaveBeenCalled()
  })

  it('אינו שולח מייל מיידי כשמועמד נכנס לתהליך (מוחלף בסיכומי 09:00 / 12:00 / 15:00)', async () => {
    await sendProcessEntryEmail({
      candidateName: 'מועמד בדיקה',
      recruiterName: 'Liel',
    })

    expect(sendCrmEmail).not.toHaveBeenCalled()
  })

  it('אינו שולח מייל מיידי על שלבי ביניים או דחייה (IN_PROCESS / SCREENING / REJECTED)', async () => {
    expect(shouldSendImmediateStatusEmail('IN_PROCESS')).toBe(false)
    expect(shouldSendImmediateStatusEmail('SCREENING')).toBe(false)
    expect(shouldSendImmediateStatusEmail('REJECTED')).toBe(false)

    await sendCandidateStatusChangeEmail({
      candidateName: 'מועמד בדיקה',
      newStatus: 'IN_PROCESS',
      oldStatus: 'NEW',
      candidateId: 'candidate-3',
    })
    await sendCandidateStatusChangeEmail({
      candidateName: 'מועמד בדיקה',
      newStatus: 'REJECTED',
      oldStatus: 'IN_PROCESS',
      candidateId: 'candidate-3',
    })

    expect(sendCrmEmail).not.toHaveBeenCalled()
  })

  it('שולח מייל מיידי לכתובות הצוות רק כשמועמד התקבל (EMPLOYED / HIRED / ACCEPTED)', async () => {
    expect(shouldSendImmediateStatusEmail('EMPLOYED')).toBe(true)
    expect(shouldSendImmediateStatusEmail('HIRED')).toBe(true)
    expect(shouldSendImmediateStatusEmail('ACCEPTED')).toBe(true)

    await sendCandidateStatusChangeEmail({
      candidateName: 'מועמד בדיקה',
      newStatus: 'EMPLOYED',
      oldStatus: 'IN_PROCESS',
      candidateId: 'candidate-3',
    })

    expect(sendCrmEmail).toHaveBeenCalledTimes(1)
    expect(sendCrmEmail.mock.calls[0][0].to).toEqual([
      'office@hr22group.com',
      '22geder@gmail.com',
      'liel@twenty.com',
    ])
  })

  it('שולח סיכום מועמדים מסונכרן לכל כתובות הצוות וכולל טבלה מלאה', async () => {
    const res = await sendCandidateStatusDigestEmail({
      hired: [],
      rejected: [],
      uploadedToday: [
        {
          candidateId: 'cand-up-1',
          candidateName: 'דניאל אברהם',
          phone: '0521234567',
          city: 'אשדוד',
          currentTitle: 'מלגזן היגש',
          uploadedByName: 'Liel',
          createdAt: new Date('2026-12-02T09:05:00Z'),
          isRecentWindow: true,
        },
      ],
      sentToday: [
        {
          candidateId: 'cand-sent-1',
          candidateName: 'שירן אלמוג',
          phone: '0507778899',
          positionTitle: 'מנהל מחסן (סלע לוגיסטיקה)',
          updatedAt: new Date('2026-12-02T09:10:00Z'),
          isRecentWindow: true,
        },
      ],
      windowLabel: '09:00 – 12:00',
      reportTimeLabel: '12:00',
      stats: {
        uploaded: computeDigestMetric('הועלו למערכת', 4, 40, 25),
        sentToEmployers: computeDigestMetric('נשלחו למעסיקים', 3, 18, 12),
        inProcess: computeDigestMetric('נכנסו לתהליך', 3, 18, 20),
        hired: computeDigestMetric('גוייסו (התקבלו לעבודה)', 1, 5, 5),
        droppedFromHired: computeDigestMetric('גוייסו וירדו מגיוס', 1, 2, 1),
        rejected: computeDigestMetric('לא התקבלו', 2, 3, 6),
        hiredAndDroppedThisMonth: 1,
        activeInProcessTotal: 14,
        totals: {
          totalCandidates: 1850,
          totalSentCandidates: 420,
          totalEmployerEmailSends: 610,
          sentTodaySends: 5,
          sentMonthSends: 27,
          activeHiredTotal: 92,
          droppedFromHiredTotal: 11,
          rejectedTotal: 140,
        },
      },
    })

    expect(res).toMatchObject({
      sent: true,
      recipients: ['office@hr22group.com', '22geder@gmail.com', 'liel@twenty.com'],
    })
    expect(sendCrmEmail).toHaveBeenCalledTimes(1)
    const html = sendCrmEmail.mock.calls[0][0].html as string
    expect(html).toContain('טבלת ריכוז מועמדים מסונכרנת')
    expect(html).toContain('עלו היום למערכת (1)')
    expect(html).toContain('דניאל אברהם')
    expect(html).toContain('מלגזן היגש • אשדוד')
    expect(html).toContain('נשלחו למעסיקים')
    expect(html).toContain('(5 שליחות)')
    expect(html).toContain('בתהליך (היום ובכללי)')
    expect(html).toContain('14 פעילים')
    expect(html).toContain('גוייסו וירדו מגיוס')
  })

  it('מחשב חלונות זמן וגבולות תקופה לפי שעון ישראל', () => {
    const at9 = getStatusDigestWindow(new Date('2026-12-02T07:00:00Z'))
    expect(at9.reportTimeLabel).toBe('09:00')
    expect(at9.since.toISOString()).toBe('2026-12-01T13:00:00.000Z')

    const bounds = getStatusDigestPeriodBounds(new Date('2026-12-02T10:00:00Z'))
    expect(bounds.todayStart.toISOString()).toBe('2026-12-01T22:00:00.000Z')
    expect(bounds.monthStart.toISOString()).toBe('2026-11-30T22:00:00.000Z')
  })

  it('בפרודקשן שולח פעם אחת בלבד דרך Gmail API ולא כופל דרך Resend/SMTP', async () => {
    const prevVitest = process.env.VITEST
    delete process.env.VITEST
    try {
      await sendCandidateStatusDigestEmail({
        hired: [],
        rejected: [],
        windowLabel: '12:00 – 15:00',
        reportTimeLabel: '15:00',
        forceSend: true,
      })

      expect(sendViaGmailApi).toHaveBeenCalledTimes(1)
      expect(sendCrmEmail).not.toHaveBeenCalled()
    } finally {
      if (prevVitest !== undefined) process.env.VITEST = prevVitest
    }
  })

  it('בפרודקשן עובר ל-Resend/SMTP כגיבוי אם Gmail API נכשל', async () => {
    const prevVitest = process.env.VITEST
    delete process.env.VITEST
    sendViaGmailApi.mockRejectedValueOnce(new Error('Gmail not connected'))
    try {
      await sendCandidateStatusDigestEmail({
        hired: [],
        rejected: [],
        windowLabel: '12:00 – 15:00',
        reportTimeLabel: '15:00',
        forceSend: true,
      })

      expect(sendViaGmailApi).toHaveBeenCalledTimes(1)
      expect(sendCrmEmail).toHaveBeenCalledTimes(1)
    } finally {
      if (prevVitest !== undefined) process.env.VITEST = prevVitest
    }
  })
})
