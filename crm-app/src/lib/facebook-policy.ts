// כללי הפרסום בקבוצות (הגדרת הלקוח 23.12.2026, אחרי חסימות חוזרות). טהור (ללא Prisma) - המצב נגזר מיומן הפרסום.

import { getIsraelParts, israelWallTimeToDate } from "./israel-time"
import { isWithinPublishWindow, nextPublishWindowStart, PUBLISH_WINDOW_START_HOUR } from "./facebook-limits"

export const GAP_MIN_MINUTES = 45
export const GAP_MAX_MINUTES = 120
export const JOB_GROUP_COOLDOWN_HOURS = 72
export const BLOCK_STOP_HOURS = 48
export const RAMP_START = 5
export const RAMP_STEP = 2
export const GROUP_PENALTY_DAYS = 14
export const SIMILARITY_THRESHOLD = 0.85
// סימון ידני ביומן: פוסט שנמחק / קבוצה שחסמה (14 יום), קבוצה שאוסרת פרסום (לתמיד)
export const GROUP_MARKS = ["GROUP_REMOVED", "GROUP_BLOCKED", "GROUP_BANNED"] as const
export type GroupMark = (typeof GROUP_MARKS)[number]
// חלון של יום ראשון אחרי שבת/חג: שעות לא עגולות
const MORNING_MAX_OFFSET_MINUTES = 45
const HOUR_MS = 60 * 60 * 1000

export type PolicyLog = {
  status: string
  errorMessage: string | null
  createdAt: Date
  groupId: string
  /** מזהה המשרה (positionId) או הפוסט - לכלל 72 השעות */
  jobKey?: string | null
}

export function isAccountBlockError(errorMessage: string | null | undefined): boolean {
  return Boolean(errorMessage && /^(ACCOUNT_RESTRICTED|BLOCKED_INDICATOR|FACEBOOK_WARNING)/.test(errorMessage))
}

export function israelDayKey(date: Date): string {
  const p = getIsraelParts(date)
  return `${p.year}-${p.month}-${p.day}`
}

/** עצירה מלאה 48 שעות אחרי חסימה, ואז 5 ביום + 2 על כל יום עם פרסום בלי חסימה, עד התקרה. */
export function blockState(logs: PolicyLog[], now: Date, cap: number): { stoppedUntil: Date | null; dailyLimit: number } {
  let lastBlock = 0
  for (const l of logs) if (isAccountBlockError(l.errorMessage)) lastBlock = Math.max(lastBlock, l.createdAt.getTime())
  if (!lastBlock) return { stoppedUntil: null, dailyLimit: cap }
  const resume = new Date(lastBlock + BLOCK_STOP_HOURS * HOUR_MS)
  if (now < resume) return { stoppedUntil: resume, dailyLimit: 0 }
  const today = israelDayKey(now)
  const cleanDays = new Set(
    logs.filter((l) => l.status === "SUCCESS" && l.createdAt >= resume && l.createdAt <= now).map((l) => israelDayKey(l.createdAt)).filter((d) => d !== today)
  )
  return { stoppedUntil: null, dailyLimit: Math.min(cap, RAMP_START + RAMP_STEP * cleanDays.size) }
}

function hash(seed: number): number {
  let h = seed >>> 0
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

function morningSlot(dayStart: Date): Date {
  const p = getIsraelParts(dayStart)
  const offset = hash(p.year * 372 + p.month * 31 + p.day) % MORNING_MAX_OFFSET_MINUTES
  return israelWallTimeToDate(p.year, p.month, p.day, PUBLISH_WINDOW_START_HOUR, offset)
}

/**
 * הרגע הבא שמותר לפרסם: מרווח אקראי 45-120 דקות מהניסיון האחרון, בתוך 07:00-21:00.
 * אקראי אבל נגזר מזמן הניסיון - כך שתקתוקי קרון עוקבים לא "מגלגלים קובייה" מחדש.
 */
export function nextAllowedAt(now: Date, lastAttemptAt: Date | null | undefined): Date {
  let candidate: Date
  if (lastAttemptAt && israelDayKey(lastAttemptAt) === israelDayKey(now)) {
    const gap = GAP_MIN_MINUTES + (hash(Math.floor(lastAttemptAt.getTime() / 1000)) % (GAP_MAX_MINUTES - GAP_MIN_MINUTES + 1))
    candidate = new Date(lastAttemptAt.getTime() + gap * 60_000)
  } else {
    candidate = morningSlot(now)
  }
  if (candidate < now) candidate = now
  if (isWithinPublishWindow(candidate)) return candidate
  return morningSlot(nextPublishWindowStart(candidate))
}

const hebrewDate = new Intl.DateTimeFormat("en-u-ca-hebrew", { timeZone: "Asia/Jerusalem", day: "numeric", month: "long" })

function hebrewParts(date: Date): { day: number; month: string } {
  const parts = hebrewDate.formatToParts(date)
  return { day: Number(parts.find((p) => p.type === "day")?.value), month: parts.find((p) => p.type === "month")?.value ?? "" }
}

const YOM_TOV: Record<string, number[]> = { Tishri: [1, 2, 10, 15, 22], Nisan: [15, 21], Sivan: [6] }

/** noon = צהרי היום בישראל */
function isHoliday(noon: Date): boolean {
  const { day, month } = hebrewParts(noon)
  if (YOM_TOV[month]?.includes(day)) return true
  if (month !== "Iyar") return false
  // יום העצמאות נדחה/מוקדם כשה' באייר חל בשישי, שבת או שני
  const fifthWeekday = (getIsraelParts(noon).weekday - (day - 5) + 7 * 5) % 7
  const observed = fifthWeekday === 5 ? 4 : fifthWeekday === 6 ? 3 : fifthWeekday === 1 ? 6 : 5
  return day === observed
}

/** שבת / חג / ערב חג (מ-15:00) - לא מפרסמים. מחזיר את הסיבה או null. */
export function restrictedDayReason(now: Date): "שבת" | "חג" | "ערב חג" | null {
  const p = getIsraelParts(now)
  if (p.weekday === 6 || (p.weekday === 5 && p.hour >= 15)) return "שבת"
  const noon = israelWallTimeToDate(p.year, p.month, p.day, 12)
  if (isHoliday(noon)) return "חג"
  if (p.hour >= 15 && isHoliday(israelWallTimeToDate(p.year, p.month, p.day + 1, 12))) return "ערב חג"
  return null
}

export type IneligibleReason = "GROUP_BANNED" | "GROUP_PENALTY" | "GROUP_DAILY" | "JOB_72H"

export function groupIneligibleReason(groupId: string, jobKey: string, logs: PolicyLog[], now: Date): IneligibleReason | null {
  const mine = logs.filter((l) => l.groupId === groupId)
  if (mine.some((l) => l.errorMessage === "GROUP_BANNED")) return "GROUP_BANNED"
  const penaltyStart = now.getTime() - GROUP_PENALTY_DAYS * 24 * HOUR_MS
  if (mine.some((l) => (l.errorMessage === "GROUP_REMOVED" || l.errorMessage === "GROUP_BLOCKED") && l.createdAt.getTime() >= penaltyStart)) return "GROUP_PENALTY"
  const attempts = mine.filter((l) => l.status !== "SKIPPED")
  const today = israelDayKey(now)
  if (attempts.some((l) => israelDayKey(l.createdAt) === today)) return "GROUP_DAILY"
  const cooldownStart = now.getTime() - JOB_GROUP_COOLDOWN_HOURS * HOUR_MS
  if (attempts.some((l) => l.status !== "FAILED" && l.jobKey === jobKey && l.createdAt.getTime() > cooldownStart)) return "JOB_72H"
  return null
}

// שורות קשר (טלפון/וואטסאפ/לינק) לא נספרות - אחרת החלפת טלפון "מסווה" טקסט זהה
function comparableWords(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => !/0\d[\d-]{7,}|wa\.me|וואטסאפ|📲|#/i.test(line))
    .join(" ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
}

function bigrams(words: string[]): string[] {
  return words.length < 2 ? words : words.slice(1).map((w, i) => `${words[i]} ${w}`)
}

/** מקדם Dice על צמדי מילים: 1 = זהה. */
export function textSimilarity(a: string, b: string): number {
  const x = bigrams(comparableWords(a))
  const y = bigrams(comparableWords(b))
  if (x.length === 0 || y.length === 0) return x.length === y.length ? 1 : 0
  const counts = new Map<string, number>()
  for (const g of x) counts.set(g, (counts.get(g) ?? 0) + 1)
  let common = 0
  for (const g of y) {
    const n = counts.get(g) ?? 0
    if (n > 0) {
      common++
      counts.set(g, n - 1)
    }
  }
  return (2 * common) / (x.length + y.length)
}

export function isTooSimilar(content: string, todaysContents: string[]): boolean {
  return todaysContents.some((other) => textSimilarity(content, other) > SIMILARITY_THRESHOLD)
}

/** ניקוד קבוצה: גודל, פחות כשלים ומחיקות/חסימות בעבר. רלוונטיות (עיר+תחום) נקבעת לפני כן בלוח. */
export function scoreGroup(group: { id: string; memberCount?: number | null }, logs: PolicyLog[]): number {
  let score = Math.log10((group.memberCount || 0) + 10)
  for (const l of logs) {
    if (l.groupId !== group.id) continue
    if (l.errorMessage && (GROUP_MARKS as readonly string[]).includes(l.errorMessage)) score -= 2
    else if (l.status === "FAILED" && !isAccountBlockError(l.errorMessage)) score -= 0.5
  }
  return score
}
