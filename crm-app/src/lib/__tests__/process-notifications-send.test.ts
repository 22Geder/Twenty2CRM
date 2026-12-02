import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sendCrmEmail = vi.fn().mockResolvedValue({ method: 'resend' })

vi.mock('../email-sender', () => ({
  sendCrmEmail: (...args: unknown[]) => sendCrmEmail(...args),
}))

import {
  sendCandidateStatusChangeEmail,
  sendCandidateUploadEmail,
  sendProcessEntryEmail,
  shouldSendImmediateStatusEmail,
} from '../process-notifications'

const ORIGINAL_NOTIFY = process.env.CRM_NOTIFY_EMAIL

describe('notification email recipients', () => {
  beforeEach(() => {
    sendCrmEmail.mockClear()
    process.env.CRM_NOTIFY_EMAIL = '22geder@gmail.com, liel@twenty.com'
  })

  afterEach(() => {
    if (ORIGINAL_NOTIFY === undefined) {
      delete process.env.CRM_NOTIFY_EMAIL
    } else {
      process.env.CRM_NOTIFY_EMAIL = ORIGINAL_NOTIFY
    }
  })

  it('שולח מייל העלאה לכתובות הצוות גם כשמעלה Liel', async () => {
    await sendCandidateUploadEmail({
      candidateName: 'מועמד בדיקה',
      createdCandidate: true,
      uploadedByName: 'Liel',
      candidateId: 'candidate-1',
    })

    expect(sendCrmEmail).toHaveBeenCalledTimes(1)
    expect(sendCrmEmail.mock.calls[0][0].to).toEqual([
      'office@hr22group.com',
      '22geder@gmail.com',
      'liel@twenty.com',
    ])
  })

  it('שולח מייל העלאה לכתובות הצוות גם כשמעלה 22geder', async () => {
    await sendCandidateUploadEmail({
      candidateName: 'מועמד בדיקה',
      createdCandidate: true,
      uploadedByName: '22geder',
      candidateId: 'candidate-2',
    })

    expect(sendCrmEmail).toHaveBeenCalledTimes(1)
    expect(sendCrmEmail.mock.calls[0][0].to).toEqual([
      'office@hr22group.com',
      '22geder@gmail.com',
      'liel@twenty.com',
    ])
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
})
