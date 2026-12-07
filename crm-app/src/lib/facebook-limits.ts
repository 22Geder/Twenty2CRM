// מגבלות קשיחות של מודול הפרסום בקבוצות פייסבוק - תקרות מוחלטות שאי אפשר לחרוג מהן גם דרך מסך ההגדרות.
// הוגדרו ע"י הלקוח (עודכן 06.12.2026): כל פוסט יוצא ל-10 הקבוצות הגדולות ביותר (לפי מספר חברים) של העיר + התחום.
// תקרה יומית (עודכן 07.12.2026 אחרי שפייסבוק הגביל את החשבון ביום של 250): עד 120 ביום, ובפועל כל יום נסגר על מספר אחר ולא עגול (dailyLimitForDate).
// קצב "אנושי" (הוגדר ע"י הלקוח 02.12.2026): 25-35 ש' אקראי בין קבוצה לקבוצה, ואחרי 15 דק' פרסום רצוף - הפסקה של 5 דק'.
// 10 קבוצות × (~30 ש' השהיה + ~30 ש' פרסום) ≈ 10 דק' → באצ' + הפסקה ≈ 20 דק' = BATCH_STAGGER_MINUTES.
// שעות לא עגולות (06.12.2026): כל באצ' מקבל היסט אקראי של דקות+שניות, והקרון ממתין השהיה אקראית לפני הפוסט הראשון.
import { getIsraelParts, israelWallTimeToDate } from "./israel-time"

export const MAX_GROUPS_PER_POST = 10
export const MAX_POSTS_PER_DAY = 120
export const BATCH_STAGGER_MINUTES = 20
export const DEFAULT_DELAY_MIN_SECONDS = 25
export const DEFAULT_DELAY_MAX_SECONDS = 35
export const CONTINUOUS_PUBLISH_MINUTES = 15 // כמה דקות פרסום רצוף לפני הפסקה
export const REST_BREAK_MINUTES = 5 // אורך ההפסקה (גם בתוך ריצה וגם מינימום מנוחה בין ריצות)
// חלון פרסום יומי (שעון ישראל, הוגדר ע"י הלקוח 03.12.2026): מפרסמים רק בין 06:00 ל-22:00. מחוץ לחלון הקרון/הטייס לא נוגעים בפייסבוק.
export const PUBLISH_WINDOW_START_HOUR = 6
export const PUBLISH_WINDOW_END_HOUR = 22
export const DEFAULT_PUBLISH_WINDOW_START_HOUR = PUBLISH_WINDOW_START_HOUR // שעת תחילת חלון פרסום יומי לבאצ'ים שנדחים ליום הבא
export const BATCHES_PER_DAY = Math.floor(MAX_POSTS_PER_DAY / MAX_GROUPS_PER_POST) // 12
// היסט אקראי לזמני הבאצ'ים - שלא ייצאו ב-:00/:20/:40 בדיוק (נראה כמו מכונה)
export const BATCH_JITTER_MAX_MINUTES = 9
// השהיה אקראית בתחילת כל ריצת קרון לפני הפוסט הראשון (הקרון מתקתק בדקות עגולות)
export const START_JITTER_MIN_SECONDS = 20
export const START_JITTER_MAX_SECONDS = 210

export type BatchJitter = (batchIndex: number) => number

/** היסט אקראי (מילישניות) לבאצ': הראשון יוצא בזמן שנקבע, השאר זזים 0-9 דקות (כולל שניות) כדי שהשעות לא יהיו עגולות. */
export const randomBatchJitterMs: BatchJitter = (batchIndex) => (batchIndex === 0 ? 0 : Math.floor(Math.random() * BATCH_JITTER_MAX_MINUTES * 60 * 1000))
export const noBatchJitter: BatchJitter = () => 0

/** האם הרגע הנתון נמצא בתוך חלון הפרסום היומי (06:00-22:00 שעון ישראל). טהור - קל לבדיקה. */
export function isWithinPublishWindow(now: Date = new Date()): boolean {
  const { hour } = getIsraelParts(now)
  return hour >= PUBLISH_WINDOW_START_HOUR && hour < PUBLISH_WINDOW_END_HOUR
}

/** הרגע הבא שבו חלון הפרסום נפתח (06:00 שעון ישראל היום או מחר). אם כבר בתוך החלון - מחזיר את now. */
export function nextPublishWindowStart(now: Date = new Date()): Date {
  if (isWithinPublishWindow(now)) return now
  const p = getIsraelParts(now)
  const dayOffset = p.hour < PUBLISH_WINDOW_START_HOUR ? 0 : 1
  return israelWallTimeToDate(p.year, p.month, p.day + dayOffset, PUBLISH_WINDOW_START_HOUR)
}

/** מהדק ערך מכסה יומית שהוזן בהגדרות לתקרה הקשיחה. */
export function clampDailyLimit(value: number | null | undefined): number {
  const n = Number(value ?? MAX_POSTS_PER_DAY)
  if (!Number.isFinite(n) || n < 1) return MAX_POSTS_PER_DAY
  return Math.min(Math.floor(n), MAX_POSTS_PER_DAY)
}

// כמה מתחת לתקרה היעד היומי יכול לרדת (120 -> 103..119)
export const DAILY_LIMIT_SPREAD = 17

/**
 * היעד היומי בפועל: מספר שונה בכל יום (שעון ישראל), לפעמים זוגי ולפעמים אי-זוגי, ואף פעם לא עגול (לא מתחלק ב-10) -
 * כדי שהחשבון לא "ייסגר" כל יום על אותו מספר בדיוק (דפוס של מכונה). דטרמיניסטי לפי התאריך, כך שהקרון והתכנון מסכימים.
 * לעולם לא מעל `cap` (התקרה הקשיחה / הערך שהוזן בהגדרות).
 */
export function dailyLimitForDate(date: Date = new Date(), cap: number = MAX_POSTS_PER_DAY): number {
  const limit = clampDailyLimit(cap)
  if (limit <= 3) return limit
  const { year, month, day } = getIsraelParts(date)
  let h = (year * 372 + month * 31 + day) >>> 0
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0
  h = (h ^ (h >>> 16)) >>> 0
  let target = limit - (h % (Math.min(DAILY_LIMIT_SPREAD, limit - 1) + 1))
  if (target % 10 === 0) target -= 1
  return Math.max(1, target)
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
  const batchesAllowedToday = Math.max(0, Math.floor(Math.min(remainingToday, MAX_POSTS_PER_DAY) / MAX_GROUPS_PER_POST))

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

  const batchesAllowedToday = Math.max(0, Math.floor(Math.min(remainingToday, MAX_POSTS_PER_DAY) / MAX_GROUPS_PER_POST))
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
  if (batches.length === 1) return `פוסט אחד ל-${totalGroups} קבוצות - יתחיל בריצת הקרון הקרובה (עד 10 דקות)`
  return `${totalGroups} קבוצות פוצלו אוטומטית ל-${batches.length} פוסטים (עד ${MAX_GROUPS_PER_POST} קבוצות בכל אחד), במרווחי ${BATCH_STAGGER_MINUTES} דק'${days > 1 ? ` על פני ${days} ימים (תקרה: ${MAX_POSTS_PER_DAY} פרסומים ביום)` : ""}`
}

// חשבון פייסבוק נוסף (לא הראשי) עולה בהדרגה (הוגדר ע"י הלקוח 07.12.2026): 60 ביום בשבועיים הראשונים,
// 90 עד סוף החודש הראשון, ואחר כך 120. נמדד מיום יצירת החשבון במערכת.
export const SECONDARY_ACCOUNT_RAMP = [
  { untilDay: 14, limit: 60 },
  { untilDay: 30, limit: 90 },
] as const

/** התקרה היומית של חשבון נוסף לפי הוותק שלו במערכת. טהור. */
export function secondaryAccountDailyCeiling(createdAt: Date | null | undefined, now: Date = new Date()): number {
  if (!createdAt) return SECONDARY_ACCOUNT_RAMP[0].limit
  const ageDays = (now.getTime() - new Date(createdAt).getTime()) / (24 * 60 * 60 * 1000)
  for (const step of SECONDARY_ACCOUNT_RAMP) if (ageDays < step.untilDay) return step.limit
  return MAX_POSTS_PER_DAY
}
