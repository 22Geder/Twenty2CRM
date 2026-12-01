import { describe, it, expect } from "vitest"
import { buildHoursReport } from "../attendance"

describe("buildHoursReport", () => {
  it("בונה דוח עם ימים, שעות נטו וספירות נכונות", () => {
    const report = buildHoursReport([
      { date: "2026-11-01T00:00:00.000Z", clockIn: "2026-11-01T06:00:00.000Z", clockOut: "2026-11-01T14:30:00.000Z", breakMinutes: 30, status: "PRESENT" },
      { date: "2026-11-02T00:00:00.000Z", clockIn: "2026-11-02T06:00:00.000Z", clockOut: null, breakMinutes: 30, status: "PRESENT" },
      { date: "2026-11-03T00:00:00.000Z", clockIn: null, clockOut: null, breakMinutes: 0, status: "VACATION" },
    ])

    expect(report.days).toHaveLength(3)
    expect(report.days[0].date).toBe("2026-11-01")
    expect(report.days[0].netHours).toBe("8:00")
    expect(report.days[0].isOpen).toBe(false)
    expect(report.days[1].isOpen).toBe(true)
    expect(report.days[2].clockIn).toBeNull()

    expect(report.daysWorked).toBe(1)
    expect(report.openShifts).toBe(1)
    expect(report.totalNetHours).toBe("8:00")
  })

  it("מחזיר דוח ריק עבור חודש ללא רישומים", () => {
    const report = buildHoursReport([])
    expect(report.days).toEqual([])
    expect(report.daysWorked).toBe(0)
    expect(report.openShifts).toBe(0)
    expect(report.totalNetHours).toBe("0:00")
  })
})
