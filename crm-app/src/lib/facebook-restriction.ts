// הגבלת פרסום זמנית של פייסבוק (07.12.2026): אחרי יום של 250 פרסומים פייסבוק חסם את החשבון לפרסום בקבוצות -
// הפוסט נכתב, לוחצים "פרסם", והדיאלוג נשאר פתוח (DIALOG_STILL_OPEN) בכל הקבוצות. המערכת המשיכה לנסות כל 10 דקות.
// הכלל מעכשיו (הוגדר ע"י הלקוח): כשמזוהה הגבלה - עוצרים לגמרי, ומנסים פוסט בודד אחד ("ניסיון בדיקה") רק בשעות
// 14:00, 20:00 ו-02:00 (שעון ישראל). ניסיון שמצליח משחרר את ההגבלה והפרסום הרגיל חוזר לבד.
// טהור (ללא Prisma) וחסר-מצב: המצב נגזר מיומן הפרסום עצמו, בלי שדה חדש במסד הנתונים.

import { getIsraelParts, israelWallTimeToDate } from "./israel-time"

export const RESTRICTION_PROBE_HOURS = [2, 14, 20] as const
// כמה כישלונות "הדיאלוג נשאר פתוח" ברצף (בלי הצלחה ביניהם) נחשבים הגבלה של החשבון ולא תקלה של קבוצה בודדת
export const RESTRICTION_FAILURE_STREAK = 3
// קידומת לשגיאה ביומן: כישלון ברמת החשבון - לא נספר כניסיון כושל של הקבוצה (שלא "תישרף" בתזמון)
export const ACCOUNT_RESTRICTED_PREFIX = "ACCOUNT_RESTRICTED"

// ניסיון בדיקה "לא מכריע" (07.12.2026): הקבוצה שנבחרה לבדיקה נכשלה מסיבה שלה (החשבון לא חבר בה / אין תיבת פוסט) -
// זה לא אומר שההגבלה הוסרה ולא שהיא בתוקף. כישלון כזה מסומן בקידומת, לא משחרר את ההגבלה, והבדיקה ממשיכה לקבוצה הבאה.
export const PROBE_INCONCLUSIVE_PREFIX = "PROBE_INCONCLUSIVE"
export const PROBE_MAX_GROUPS = 3 // כמה קבוצות לנסות בניסיון בדיקה אחד עד שמתקבלת תשובה ברורה
export const PROBE_MAX_INCONCLUSIVE_PER_SLOT = 6 // אחרי כך וכך ניסיונות לא-מכריעים מחכים לשעת הבדיקה הבאה

export function isInconclusiveProbe(errorMessage: string | null | undefined): boolean {
  return Boolean(errorMessage && errorMessage.startsWith(PROBE_INCONCLUSIVE_PREFIX))
}

export type RestrictionLog = { status: string; errorMessage: string | null }

export function isRestrictionError(errorMessage: string | null | undefined): boolean {
  return Boolean(errorMessage && errorMessage.includes("DIALOG_STILL_OPEN"))
}

/** כישלון ברמת החשבון (סומן בקידומת) - לא נספר במניין הניסיונות של הקבוצה. */
export function isAccountLevelFailure(errorMessage: string | null | undefined): boolean {
  return Boolean(errorMessage && errorMessage.startsWith(ACCOUNT_RESTRICTED_PREFIX))
}

/** `recentLogs` - ניסיונות הפרסום האחרונים שהסתיימו (SUCCESS/FAILED), **מהחדש לישן**. */
export function isRestrictedFromLogs(recentLogs: RestrictionLog[]): boolean {
  if (recentLogs.length < RESTRICTION_FAILURE_STREAK) return false
  return recentLogs.slice(0, RESTRICTION_FAILURE_STREAK).every((l) => l.status === "FAILED" && isRestrictionError(l.errorMessage))
}

/** שעת ניסיון הבדיקה האחרונה שכבר עברה (02:00 / 14:00 / 20:00 שעון ישראל). */
export function lastProbeSlotAt(now: Date = new Date()): Date {
  const p = getIsraelParts(now)
  const passed = RESTRICTION_PROBE_HOURS.filter((h) => h <= p.hour)
  if (passed.length > 0) return israelWallTimeToDate(p.year, p.month, p.day, passed[passed.length - 1])
  return israelWallTimeToDate(p.year, p.month, p.day - 1, RESTRICTION_PROBE_HOURS[RESTRICTION_PROBE_HOURS.length - 1])
}

/** שעת ניסיון הבדיקה הבאה. */
export function nextProbeSlotAt(now: Date = new Date()): Date {
  const p = getIsraelParts(now)
  const upcoming = RESTRICTION_PROBE_HOURS.find((h) => h > p.hour)
  if (upcoming !== undefined) return israelWallTimeToDate(p.year, p.month, p.day, upcoming)
  return israelWallTimeToDate(p.year, p.month, p.day + 1, RESTRICTION_PROBE_HOURS[0])
}

/** בזמן הגבלה מותר ניסיון אחד בלבד לכל שעת בדיקה: רק אם מאז שעת הבדיקה האחרונה עוד לא היה ניסיון פרסום. */
export function canProbeNow(now: Date, lastAttemptAt: Date | null): boolean {
  if (!lastAttemptAt) return true
  return lastAttemptAt.getTime() < lastProbeSlotAt(now).getTime()
}
