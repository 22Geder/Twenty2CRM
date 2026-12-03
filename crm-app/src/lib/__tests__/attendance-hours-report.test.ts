import { describe, it, expect } from 'vitest'
import { buildHoursReport, calcWorkedMinutes, formatMinutes } from '../attendance'

describe('buildHoursReport', () => {
  it('מסכם שעות נטו לפי כניסה, יציאה והפסקה', () => {
    const report = buildHoursReport([
      {
        date: '2026-08-02T00:00:00.000Z',
        clockIn: '2026-08-02T06:05:00.000Z', // 09:05 ישראל (קיץ)
        clockOut: '2026-08-02T13:45:00.000Z', // 16:45 ישראל
        breakMinutes: 30,
        status: 'PRESENT',
      },
      {
        date: '2026-08-04T00:00:00.000Z',
        clockIn: '2026-08-04T06:13:00.000Z',
        clockOut: '2026-08-04T12:40:00.000Z',
        breakMinutes: 30,
        status: 'PRESENT',
      },
    ])

    expect(report.daysWorked).toBe(2)
    expect(report.openShifts).toBe(0)
    expect(report.days[0].clockIn).toBe('09:05')
    expect(report.days[0].clockOut).toBe('16:45')
    expect(report.days[0].netHours).toBe('7:10')
    expect(report.days[1].netHours).toBe('5:57')
    expect(report.totalNetHours).toBe(formatMinutes(7 * 60 + 10 + 5 * 60 + 57))
    expect(report.totalNetMinutes).toBe(calcWorkedMinutes('2026-08-02T06:05:00.000Z', '2026-08-02T13:45:00.000Z', 30)
      + calcWorkedMinutes('2026-08-04T06:13:00.000Z', '2026-08-04T12:40:00.000Z', 30))
  })

  it('סופר משמרת פתוחה בלי לכלול אותה בשעות נטו', () => {
    const report = buildHoursReport([
      {
        date: '2026-08-09T00:00:00.000Z',
        clockIn: '2026-08-09T06:10:00.000Z',
        clockOut: null,
        breakMinutes: 30,
        status: 'PRESENT',
      },
    ])
    expect(report.daysWorked).toBe(0)
    expect(report.openShifts).toBe(1)
    expect(report.totalNetMinutes).toBe(0)
    expect(report.days[0].isOpen).toBe(true)
  })
})
