import { describe, it, expect } from "vitest"
import { isRestrictedFromLogs, isRestrictionError, isAccountLevelFailure, lastProbeSlotAt, nextProbeSlotAt, canProbeNow, ACCOUNT_RESTRICTED_PREFIX } from "../facebook-restriction"
import { getIsraelParts } from "../israel-time"

const fail = (errorMessage = "DIALOG_STILL_OPEN: הדיאלוג לא נסגר") => ({ status: "FAILED", errorMessage })
const ok = { status: "SUCCESS", errorMessage: null }
// שעון חורף: ישראל = UTC+2
const il = (iso: string) => new Date(`${iso}+02:00`)
const hm = (d: Date) => { const p = getIsraelParts(d); return [p.day, p.hour, p.minute] }

describe("זיהוי הגבלת פרסום של פייסבוק", () => {
  it("3 כישלונות 'הדיאלוג נשאר פתוח' ברצף = הגבלה", () => {
    expect(isRestrictedFromLogs([fail(), fail(), fail(), ok])).toBe(true)
    expect(isRestrictedFromLogs([fail(`${ACCOUNT_RESTRICTED_PREFIX}: DIALOG_STILL_OPEN: x`), fail(), fail()])).toBe(true)
  })

  it("הצלחה אחת בין שלושת האחרונים, שגיאה מסוג אחר או מעט מדי ניסיונות = אין הגבלה", () => {
    expect(isRestrictedFromLogs([ok, fail(), fail(), fail()])).toBe(false) // ניסיון הבדיקה הצליח - ההגבלה הוסרה
    expect(isRestrictedFromLogs([fail(), fail("COMPOSER_NOT_FOUND: x"), fail()])).toBe(false)
    expect(isRestrictedFromLogs([fail(), fail()])).toBe(false)
    expect(isRestrictedFromLogs([])).toBe(false)
  })

  it("סיווג שגיאות", () => {
    expect(isRestrictionError("DIALOG_STILL_OPEN: x")).toBe(true)
    expect(isRestrictionError("NOT_MEMBER: x")).toBe(false)
    expect(isRestrictionError(null)).toBe(false)
    expect(isAccountLevelFailure(`${ACCOUNT_RESTRICTED_PREFIX}: DIALOG_STILL_OPEN`)).toBe(true)
    expect(isAccountLevelFailure("DIALOG_STILL_OPEN: x")).toBe(false)
  })
})

describe("שעות ניסיון הבדיקה: 14:00, 20:00, 02:00 (שעון ישראל)", () => {
  it("שעת הבדיקה האחרונה שעברה", () => {
    expect(hm(lastProbeSlotAt(il("2026-12-07T11:28:00")))).toEqual([7, 2, 0])
    expect(hm(lastProbeSlotAt(il("2026-12-07T14:00:30")))).toEqual([7, 14, 0])
    expect(hm(lastProbeSlotAt(il("2026-12-07T23:10:00")))).toEqual([7, 20, 0])
    expect(hm(lastProbeSlotAt(il("2026-12-08T01:30:00")))).toEqual([7, 20, 0])
  })

  it("שעת הבדיקה הבאה", () => {
    expect(hm(nextProbeSlotAt(il("2026-12-07T11:28:00")))).toEqual([7, 14, 0])
    expect(hm(nextProbeSlotAt(il("2026-12-07T14:05:00")))).toEqual([7, 20, 0])
    expect(hm(nextProbeSlotAt(il("2026-12-07T21:00:00")))).toEqual([8, 2, 0])
    expect(hm(nextProbeSlotAt(il("2026-12-08T02:10:00")))).toEqual([8, 14, 0])
  })

  it("ניסיון אחד בלבד לכל שעת בדיקה", () => {
    const lastFail = il("2026-12-07T11:20:02")
    expect(canProbeNow(il("2026-12-07T11:30:00"), lastFail)).toBe(false) // עוצרים עד 14:00
    expect(canProbeNow(il("2026-12-07T13:50:00"), lastFail)).toBe(false)
    expect(canProbeNow(il("2026-12-07T14:00:05"), lastFail)).toBe(true) // ניסיון 14:00
    const probe14 = il("2026-12-07T14:02:10")
    expect(canProbeNow(il("2026-12-07T14:10:00"), probe14)).toBe(false) // נכשל - לא מנסים שוב עד 20:00
    expect(canProbeNow(il("2026-12-07T19:50:00"), probe14)).toBe(false)
    expect(canProbeNow(il("2026-12-07T20:00:05"), probe14)).toBe(true) // ניסיון 20:00
    const probe20 = il("2026-12-07T20:01:40")
    expect(canProbeNow(il("2026-12-08T01:50:00"), probe20)).toBe(false)
    expect(canProbeNow(il("2026-12-08T02:00:05"), probe20)).toBe(true) // ניסיון 02:00
    expect(canProbeNow(il("2026-12-07T12:00:00"), null)).toBe(true)
  })
})
