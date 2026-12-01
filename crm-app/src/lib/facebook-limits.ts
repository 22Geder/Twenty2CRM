// מגבלות קשיחות של מודול הפרסום בקבוצות פייסבוק - תקרות מוחלטות שאי אפשר לחרוג מהן גם דרך מסך ההגדרות.
// הוגדרו ע"י הלקוח: כל פוסט יוצא לעד 15 קבוצות בבת אחת, ועד 120 פרסומים ביום בלבד.
// מרווחי הבאצ'ים נגזרים מההשהיה האנושית בין קבוצות (45-180 ש' → ~2 דק' ממוצע × 15 קבוצות ≈ 30 דק').

export const MAX_GROUPS_PER_POST = 15
export const MAX_POSTS_PER_DAY = 120
export const BATCH_STAGGER_MINUTES = 40
export const DEFAULT_PUBLISH_WINDOW_START_HOUR = 8 // שעת תחילת חלון פרסום יומי (שעון ישראל) לבאצ'ים שנדחים ליום הבא
export const BATCHES_PER_DAY = Math.floor(MAX_POSTS_PER_DAY / MAX_GROUPS_PER_POST) // 8

/** מהדק ערך מכסה יומית שהוזן בהגדרות לתקרה הקשיחה. */
export function clampDailyLimit(value: number | null | undefined): number {
  const n = Number(value ?? MAX_POSTS_PER_DAY)
  if (!Number.isFinite(n) || n < 1) return MAX_POSTS_PER_DAY
  return Math.min(Math.floor(n), MAX_POSTS_PER_DAY)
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
export function planBatchSchedules(groupIds: string[], startAt: Date, remainingToday: number = MAX_POSTS_PER_DAY): PlannedBatch[] {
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
    const nextRunAt = new Date(startAt.getTime() + dayIndex * 24 * 60 * 60 * 1000 + slotInDay * BATCH_STAGGER_MINUTES * 60 * 1000)
    batches.push({ groupIds: chunk, nextRunAt, batchIndex: index, dayIndex })
    index++
  }
  return batches
}

/** תיאור קריא בעברית של תוכנית הפיזור - להצגה למשתמש אחרי יצירת התזמון. */
export function describeBatchPlan(batches: PlannedBatch[]): string {
  if (batches.length === 0) return "אין קבוצות לפרסום"
  const totalGroups = batches.reduce((sum, b) => sum + b.groupIds.length, 0)
  const days = new Set(batches.map((b) => b.dayIndex)).size
  if (batches.length === 1) return `פוסט אחד ל-${totalGroups} קבוצות - יתחיל בריצת הקרון הקרובה (עד 10 דקות)`
  return `${totalGroups} קבוצות פוצלו אוטומטית ל-${batches.length} פוסטים (עד ${MAX_GROUPS_PER_POST} קבוצות בכל אחד), במרווחי ${BATCH_STAGGER_MINUTES} דק'${days > 1 ? ` על פני ${days} ימים (תקרה: ${MAX_POSTS_PER_DAY} פרסומים ביום)` : ""}`
}
