// מגבלות קשיחות של פרסום בקבוצות (הגדרת הלקוח 23.12.2026 אחרי חסימות חוזרות). הכללים המלאים ב-facebook-policy.ts:
// עד 12 פוסטים ביום לחשבון, חלון 07:00-21:00 שעון ישראל, פוסט אחד בכל ריצה ומרווח אקראי 45-120 דקות.
import { getIsraelParts, israelWallTimeToDate } from "./israel-time"

export const MAX_GROUPS_PER_POST = 5
export const MAX_POSTS_PER_DAY = 12
export const BATCH_STAGGER_MINUTES = 105
// חלון פרסום יומי (שעון ישראל): 07:00-21:00. מחוץ לחלון לא נוגעים בפייסבוק.
export const PUBLISH_WINDOW_START_HOUR = 7
export const PUBLISH_WINDOW_START_MINUTE = 0
export const PUBLISH_WINDOW_END_HOUR = 21
export const PUBLISH_WINDOW_END_MINUTE = 0
export const PUBLISH_WINDOW_LABEL = `${String(PUBLISH_WINDOW_START_HOUR).padStart(2, "0")}:${String(PUBLISH_WINDOW_START_MINUTE).padStart(2, "0")}-${PUBLISH_WINDOW_END_HOUR}:${String(PUBLISH_WINDOW_END_MINUTE).padStart(2, "0")}`
export const DEFAULT_PUBLISH_WINDOW_START_HOUR = PUBLISH_WINDOW_START_HOUR // שעת תחילת חלון פרסום יומי לבאצ'ים שנדחים ליום הבא
export const BATCHES_PER_DAY = Math.floor(MAX_POSTS_PER_DAY / MAX_GROUPS_PER_POST)
// היסט אקראי גדול לזמני הבאצ'ים - שהפרסומים ייצאו בשעות אקראיות ולא בדפוס קבוע (נראה כמו מכונה)
export const BATCH_JITTER_MAX_MINUTES = 40
// השהיה אקראית בתחילת כל ריצת קרון לפני הפוסט הראשון (הקרון מתקתק בדקות עגולות)
export const START_JITTER_MIN_SECONDS = 20
export const START_JITTER_MAX_SECONDS = 210

export type BatchJitter = (batchIndex: number) => number

/** היסט אקראי (מילישניות) לבאצ': הראשון יוצא בזמן שנקבע, השאר זזים 0-9 דקות (כולל שניות) כדי שהשעות לא יהיו עגולות. */
export const randomBatchJitterMs: BatchJitter = (batchIndex) => (batchIndex === 0 ? 0 : Math.floor(Math.random() * BATCH_JITTER_MAX_MINUTES * 60 * 1000))
export const noBatchJitter: BatchJitter = () => 0

const WINDOW_START_MINUTES = PUBLISH_WINDOW_START_HOUR * 60 + PUBLISH_WINDOW_START_MINUTE
const WINDOW_END_MINUTES = PUBLISH_WINDOW_END_HOUR * 60 + PUBLISH_WINDOW_END_MINUTE

/** האם הרגע הנתון נמצא בתוך חלון הפרסום היומי (07:00-21:00 שעון ישראל). טהור - קל לבדיקה. */
export function isWithinPublishWindow(now: Date = new Date()): boolean {
  const { hour, minute } = getIsraelParts(now)
  const minutes = hour * 60 + minute
  return minutes >= WINDOW_START_MINUTES && minutes < WINDOW_END_MINUTES
}

/** הרגע הבא שבו חלון הפרסום נפתח (07:00 שעון ישראל היום או מחר). אם כבר בתוך החלון - מחזיר את now. */
export function nextPublishWindowStart(now: Date = new Date()): Date {
  if (isWithinPublishWindow(now)) return now
  const p = getIsraelParts(now)
  const dayOffset = p.hour * 60 + p.minute < WINDOW_START_MINUTES ? 0 : 1
  return israelWallTimeToDate(p.year, p.month, p.day + dayOffset, PUBLISH_WINDOW_START_HOUR, PUBLISH_WINDOW_START_MINUTE)
}

/** מהדק ערך מכסה יומית שהוזן בהגדרות לתקרה הקשיחה. */
export function clampDailyLimit(value: number | null | undefined): number {
  const n = Number(value ?? MAX_POSTS_PER_DAY)
  if (!Number.isFinite(n) || n < 1) return MAX_POSTS_PER_DAY
  return Math.min(Math.floor(n), MAX_POSTS_PER_DAY)
}

/** היעד היומי: התקרה (12), או ערך נמוך יותר מההגדרות. המגוון בשעות מגיע מהמרווח האקראי. */
export function dailyLimitForDate(_date: Date = new Date(), cap: number = MAX_POSTS_PER_DAY): number {
  return clampDailyLimit(cap)
}

/** מהדק ערך "קבוצות בריצה" שהוזן בהגדרות לתקרה הקשיחה. */
export function clampGroupsPerRun(value: number | null | undefined): number {
  const n = Number(value ?? MAX_GROUPS_PER_POST)
  if (!Number.isFinite(n) || n < 1) return MAX_GROUPS_PER_POST
  return Math.min(Math.floor(n), MAX_GROUPS_PER_POST)
}

export type PlannedBatch = { groupIds: string[]; nextRunAt: Date; batchIndex: number; dayIndex: number }

/**
 * מפצל רשימת קבוצות לבאצ'ים של עד MAX_GROUPS_PER_POST ומפזר אותם אוטומטית על ציר הזמן:
 * באצ' כל BATCH_STAGGER_MINUTES דקות, ולא יותר מ-BATCHES_PER_DAY באצ'ים ביום (= תקרת 120 פרסומים/יום).
 * באצ'ים שחורגים מהיום הנוכחי נדחים ליום/ים הבא/ים, באותה שעת התחלה.
 * טהור ודטרמיניסטי - קל לבדיקה.
 */
export function planBatchSchedules(groupIds: string[], startAt: Date, remainingToday: number = MAX_POSTS_PER_DAY, jitter: BatchJitter = randomBatchJitterMs): PlannedBatch[] {
  const unique = [...new Set(groupIds)]
  if (unique.length === 0) return []

  const batches: PlannedBatch[] = []
  const cappedRemaining = Math.max(0, Math.min(remainingToday, MAX_POSTS_PER_DAY))
  // כשנותרו 1-4 פרסומים במכסה היומית (פחות מ-MAX_GROUPS_PER_POST), עדיין מתירים באצ' אחד היום - הקרון חותך ל-remainingToday
  const batchesAllowedToday = cappedRemaining === 0 ? 0 : Math.max(1, Math.floor(cappedRemaining / MAX_GROUPS_PER_POST))

  let index = 0
  for (let offset = 0; offset < unique.length; offset += MAX_GROUPS_PER_POST) {
    const chunk = unique.slice(offset, offset + MAX_GROUPS_PER_POST)
    let dayIndex: number
    let slotInDay: number
    if (index < batchesAllowedToday) {
      dayIndex = 0
      slotInDay = index
    } else {
      const overflow = index - batchesAllowedToday
      dayIndex = 1 + Math.floor(overflow / BATCHES_PER_DAY)
      slotInDay = overflow % BATCHES_PER_DAY
    }
    const nextRunAt = new Date(startAt.getTime() + dayIndex * 24 * 60 * 60 * 1000 + slotInDay * BATCH_STAGGER_MINUTES * 60 * 1000 + jitter(index))
    batches.push({ groupIds: chunk, nextRunAt, batchIndex: index, dayIndex })
    index++
  }
  return batches
}

export type MultiPostInput = { postId: string; groupIds: string[] }
export type PlannedMultiBatch = PlannedBatch & { postId: string }

/**
 * תכנון גלובלי לכמה פוסטים יחד (לוח הפרסום): כל הבאצ'ים של כל הפוסטים נכנסים לרצף אחד,
 * כך שהתקרה של BATCHES_PER_DAY ביום נשמרת על פני כל הפוסטים ולא לכל פוסט בנפרד.
 * סדר הפוסטים נשמר - הפוסט הראשון ברשימה יוצא ראשון.
 */
export function planMultiPostBatches(posts: MultiPostInput[], startAt: Date, remainingToday: number = MAX_POSTS_PER_DAY, jitter: BatchJitter = randomBatchJitterMs): PlannedMultiBatch[] {
  const chunks: { postId: string; groupIds: string[] }[] = []
  for (const post of posts) {
    const unique = [...new Set(post.groupIds)]
    for (let offset = 0; offset < unique.length; offset += MAX_GROUPS_PER_POST) {
      chunks.push({ postId: post.postId, groupIds: unique.slice(offset, offset + MAX_GROUPS_PER_POST) })
    }
  }
  if (chunks.length === 0) return []

  const cappedRemaining = Math.max(0, Math.min(remainingToday, MAX_POSTS_PER_DAY))
  const batchesAllowedToday = cappedRemaining === 0 ? 0 : Math.max(1, Math.floor(cappedRemaining / MAX_GROUPS_PER_POST))
  return chunks.map((chunk, index) => {
    let dayIndex: number
    let slotInDay: number
    if (index < batchesAllowedToday) {
      dayIndex = 0
      slotInDay = index
    } else {
      const overflow = index - batchesAllowedToday
      dayIndex = 1 + Math.floor(overflow / BATCHES_PER_DAY)
      slotInDay = overflow % BATCHES_PER_DAY
    }
    const nextRunAt = new Date(startAt.getTime() + dayIndex * 24 * 60 * 60 * 1000 + slotInDay * BATCH_STAGGER_MINUTES * 60 * 1000 + jitter(index))
    return { postId: chunk.postId, groupIds: chunk.groupIds, nextRunAt, batchIndex: index, dayIndex }
  })
}

/** תיאור קריא בעברית של תוכנית הפיזור - להצגה למשתמש אחרי יצירת התזמון. */
export function describeBatchPlan(batches: PlannedBatch[]): string {
  if (batches.length === 0) return "אין קבוצות לפרסום"
  const totalGroups = batches.reduce((sum, b) => sum + b.groupIds.length, 0)
  const days = new Set(batches.map((b) => b.dayIndex)).size
  if (batches.length === 1) return `פוסט אחד ל-${totalGroups} קבוצות - הפרסומים יוצאים אחד-אחד לפי כללי הקצב (מרווח 45-120 דק')`
  return `${totalGroups} קבוצות פוצלו אוטומטית ל-${batches.length} פוסטים (עד ${MAX_GROUPS_PER_POST} קבוצות בכל אחד), במרווחי ${BATCH_STAGGER_MINUTES} דק'${days > 1 ? ` על פני ${days} ימים (תקרה: ${MAX_POSTS_PER_DAY} פרסומים ביום)` : ""}`
}

// חשבון פייסבוק נוסף (לא הראשי) עולה בהדרגה: 5 ביום בשבועיים הראשונים, 8 עד סוף החודש, ואז התקרה (12).
export const SECONDARY_ACCOUNT_RAMP = [
  { untilDay: 14, limit: 5 },
  { untilDay: 30, limit: 8 },
] as const

/** התקרה היומית של חשבון נוסף לפי הוותק שלו במערכת. טהור. */
export function secondaryAccountDailyCeiling(createdAt: Date | null | undefined, now: Date = new Date()): number {
  if (!createdAt) return SECONDARY_ACCOUNT_RAMP[0].limit
  const ageDays = (now.getTime() - new Date(createdAt).getTime()) / (24 * 60 * 60 * 1000)
  for (const step of SECONDARY_ACCOUNT_RAMP) if (ageDays < step.untilDay) return step.limit
  return MAX_POSTS_PER_DAY
}
