// מגבלות קשיחות של מודול הפרסום בקבוצות פייסבוק - תקרות מוחלטות שאי אפשר לחרוג מהן גם דרך מסך ההגדרות.
// מדיניות בטוחה (הוגדרה ע"י הלקוח 09.12.2026, אחרי הגבלת חשבון שנייה):
// - עד 40 פרסומים ביום (כל קבוצה = פרסום), ובפועל כל יום נסגר על מספר אחר ולא עגול (dailyLimitForDate).
// - עד 5 קבוצות לפוסט, והשהיה ארוכה (90-180 ש') בין קבוצה לקבוצה - שלעולם לא ייצאו 10 קבוצות ב-10 דקות (טריגר ספאם).
// - שעות אקראיות: באצ'ים מפוזרים על פני היום (BATCH_STAGGER + היסט אקראי גדול), חלון פרסום 07:30-22:30 שעון ישראל.
// - בלי לינקים בפוסטים (wa.me / טפסים חיצוניים = טריגר ספאם) - נאכף ב-facebook-job-post.ts.
import { getIsraelParts, israelWallTimeToDate } from "./israel-time"

export const MAX_GROUPS_PER_POST = 5
export const MAX_POSTS_PER_DAY = 40
export const BATCH_STAGGER_MINUTES = 105
export const DEFAULT_DELAY_MIN_SECONDS = 90
export const DEFAULT_DELAY_MAX_SECONDS = 180
export const CONTINUOUS_PUBLISH_MINUTES = 15 // כמה דקות פרסום רצוף לפני הפסקה
export const REST_BREAK_MINUTES = 5 // אורך ההפסקה (גם בתוך ריצה וגם מינימום מנוחה בין ריצות)
// חלון פרסום יומי (שעון ישראל, עודכן ע"י הלקוח 09.12.2026): מפרסמים רק בין 07:30 ל-22:30. מחוץ לחלון הקרון/הטייס לא נוגעים בפייסבוק.
export const PUBLISH_WINDOW_START_HOUR = 7
export const PUBLISH_WINDOW_START_MINUTE = 30
export const PUBLISH_WINDOW_END_HOUR = 22
export const PUBLISH_WINDOW_END_MINUTE = 30
export const PUBLISH_WINDOW_LABEL = `${String(PUBLISH_WINDOW_START_HOUR).padStart(2, "0")}:${String(PUBLISH_WINDOW_START_MINUTE).padStart(2, "0")}-${PUBLISH_WINDOW_END_HOUR}:${String(PUBLISH_WINDOW_END_MINUTE).padStart(2, "0")}`
export const DEFAULT_PUBLISH_WINDOW_START_HOUR = PUBLISH_WINDOW_START_HOUR // שעת תחילת חלון פרסום יומי לבאצ'ים שנדחים ליום הבא
export const BATCHES_PER_DAY = Math.floor(MAX_POSTS_PER_DAY / MAX_GROUPS_PER_POST) // 8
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

/** האם הרגע הנתון נמצא בתוך חלון הפרסום היומי (07:30-22:30 שעון ישראל). טהור - קל לבדיקה. */
export function isWithinPublishWindow(now: Date = new Date()): boolean {
  const { hour, minute } = getIsraelParts(now)
  const minutes = hour * 60 + minute
  return minutes >= WINDOW_START_MINUTES && minutes < WINDOW_END_MINUTES
}

/** הרגע הבא שבו חלון הפרסום נפתח (07:30 שעון ישראל היום או מחר). אם כבר בתוך החלון - מחזיר את now. */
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

// כמה מתחת לתקרה היעד היומי יכול לרדת (40 -> 33..39)
export const DAILY_LIMIT_SPREAD = 7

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

/**
 * רצפת השהיה בין קבוצות: ערכים מההגדרות (שאולי נשמרו לפני ההחמרה, למשל 25-35 ש')
 * לעולם לא יורדים מתחת לברירת המחדל הבטוחה - שלא ייצאו 10 קבוצות ב-10 דקות (טריגר ספאם).
 */
export function clampDelaySeconds(minValue: number | null | undefined, maxValue: number | null | undefined): { min: number; max: number } {
  const rawMin = Number(minValue ?? DEFAULT_DELAY_MIN_SECONDS)
  const rawMax = Number(maxValue ?? DEFAULT_DELAY_MAX_SECONDS)
  const min = Math.max(Number.isFinite(rawMin) ? Math.floor(rawMin) : DEFAULT_DELAY_MIN_SECONDS, DEFAULT_DELAY_MIN_SECONDS)
  // ערך מקסימום ישן שנמוך מהרצפה (למשל 35) = שריד מהמדיניות הקודמת → חוזרים לברירת המחדל הבטוחה
  const legacyMax = !Number.isFinite(rawMax) || rawMax < DEFAULT_DELAY_MIN_SECONDS
  const max = Math.max(legacyMax ? DEFAULT_DELAY_MAX_SECONDS : Math.floor(rawMax), min)
  return { min, max }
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
  if (batches.length === 1) return `פוסט אחד ל-${totalGroups} קבוצות - יתחיל בריצת הקרון הקרובה (עד 10 דקות)`
  return `${totalGroups} קבוצות פוצלו אוטומטית ל-${batches.length} פוסטים (עד ${MAX_GROUPS_PER_POST} קבוצות בכל אחד), במרווחי ${BATCH_STAGGER_MINUTES} דק'${days > 1 ? ` על פני ${days} ימים (תקרה: ${MAX_POSTS_PER_DAY} פרסומים ביום)` : ""}`
}

// חשבון פייסבוק נוסף (לא הראשי) עולה בהדרגה (עודכן 09.12.2026 להתאמה לתקרת 40/יום): 20 ביום בשבועיים הראשונים,
// 30 עד סוף החודש הראשון, ואחר כך התקרה המלאה (40). נמדד מיום יצירת החשבון במערכת.
export const SECONDARY_ACCOUNT_RAMP = [
  { untilDay: 14, limit: 20 },
  { untilDay: 30, limit: 30 },
] as const

/** התקרה היומית של חשבון נוסף לפי הוותק שלו במערכת. טהור. */
export function secondaryAccountDailyCeiling(createdAt: Date | null | undefined, now: Date = new Date()): number {
  if (!createdAt) return SECONDARY_ACCOUNT_RAMP[0].limit
  const ageDays = (now.getTime() - new Date(createdAt).getTime()) / (24 * 60 * 60 * 1000)
  for (const step of SECONDARY_ACCOUNT_RAMP) if (ageDays < step.untilDay) return step.limit
  return MAX_POSTS_PER_DAY
}

// פיזור אקראי של הטייס האוטומטי על פני כל חלון הפרסום 07:30-22:30 (שלא תישרף כל המכסה היומית תוך שעתיים בבוקר):
export const AUTOPILOT_MORNING_MAX_OFFSET_MINUTES = 40
export const AUTOPILOT_MIN_GAP_MINUTES = 25
export const AUTOPILOT_MAX_GAP_MINUTES = 150

function hashUint32(seed: number): number {
  let h = seed >>> 0
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

function isSameIsraelDay(a: Date, b: Date): boolean {
  const pa = getIsraelParts(a)
  const pb = getIsraelParts(b)
  return pa.year === pb.year && pa.month === pb.month && pa.day === pb.day
}

/**
 * מחשב את הרגע המותר הבא לסבב טייס אוטומטי כך שעד ~40 פוסטים יתפזרו בשעות אקראיות בין 07:30 ל-22:30:
 * - בתחילת היום (לפני פרסום ראשון היום): היסט פתיחה יומי אקראי 0-39 דק' אחרי 07:30.
 * - אחרי פרסום היום: מרווח אקראי סביב (דקות שנותרו בחלון / באצ'ים שנותרו היום), תחום ל-25..150 דק'.
 * דטרמיניסטי עבור אותו `lastPublishAt` כדי שתקתוקי קרון עוקבים לא "יגלגלו קובייה" מחדש כל 10 דקות.
 */
export function autopilotNextSlotAt(
  now: Date,
  remainingToday: number,
  lastPublishAt: Date | null | undefined
): Date {
  if (!isWithinPublishWindow(now)) return nextPublishWindowStart(now)
  if (remainingToday <= 0) {
    const p = getIsraelParts(now)
    return israelWallTimeToDate(p.year, p.month, p.day + 1, PUBLISH_WINDOW_START_HOUR, PUBLISH_WINDOW_START_MINUTE)
  }

  if (!lastPublishAt || !isSameIsraelDay(lastPublishAt, now)) {
    const p = getIsraelParts(now)
    const offsetMin = hashUint32((p.year * 372 + p.month * 31 + p.day) ^ 0x9e3779b9) % AUTOPILOT_MORNING_MAX_OFFSET_MINUTES
    const morningSlot = israelWallTimeToDate(
      p.year,
      p.month,
      p.day,
      PUBLISH_WINDOW_START_HOUR + Math.floor((PUBLISH_WINDOW_START_MINUTE + offsetMin) / 60),
      (PUBLISH_WINDOW_START_MINUTE + offsetMin) % 60
    )
    return morningSlot.getTime() > now.getTime() ? morningSlot : now
  }

  const batchesLeft = Math.max(1, Math.ceil(Math.min(remainingToday, MAX_POSTS_PER_DAY) / MAX_GROUPS_PER_POST))
  const lastParts = getIsraelParts(lastPublishAt)
  const lastMinOfDay = lastParts.hour * 60 + lastParts.minute
  const usableMinutes = Math.max(AUTOPILOT_MIN_GAP_MINUTES, WINDOW_END_MINUTES - 15 - lastMinOfDay)
  const idealGap = usableMinutes / batchesLeft
  const unit = (hashUint32(Math.floor(lastPublishAt.getTime() / 1000)) % 1000) / 1000
  const factor = 0.65 + unit * 0.6
  const upperCap = Math.min(AUTOPILOT_MAX_GAP_MINUTES, Math.max(AUTOPILOT_MIN_GAP_MINUTES, Math.floor(idealGap * 1.25)))
  const gapMinutes = Math.min(upperCap, Math.max(AUTOPILOT_MIN_GAP_MINUTES, Math.round(idealGap * factor)))
  const candidate = new Date(lastPublishAt.getTime() + gapMinutes * 60 * 1000)
  return candidate.getTime() > now.getTime() ? candidate : now
}

