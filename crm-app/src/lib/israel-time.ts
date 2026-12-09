/**
 * עזרי שעון ישראל (Asia/Jerusalem, כולל שעון קיץ/חורף) לתזמון תורים אוטומטיים.
 * שרת הפרודקשן רץ ב-UTC - בלי חישוב מפורש "09:00" היה יוצא 11:00/12:00 בפועל.
 */
const SCHEDULE_TIME_ZONE = 'Asia/Jerusalem'

const zonedFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SCHEDULE_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
})

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export interface IsraelZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  /** 0=ראשון ... 6=שבת (לפי התאריך בישראל) */
  weekday: number
}

/** רכיבי התאריך/שעה של רגע נתון, כפי שהם נראים בשעון ישראל. */
export function getIsraelParts(date: Date): IsraelZonedParts {
  const map: Record<string, number> = {}
  let weekday = 0
  for (const part of zonedFormatter.formatToParts(date)) {
    if (part.type === 'weekday') weekday = WEEKDAY_INDEX[part.value] ?? 0
    else if (part.type !== 'literal') map[part.type] = Number(part.value)
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour,
    minute: map.minute,
    second: map.second,
    weekday,
  }
}

/** הרגע (UTC) שבו השעון בישראל מראה את התאריך והשעה הנתונים. day יכול לחרוג מסוף החודש. */
export function israelWallTimeToDate(year: number, month: number, day: number, hour: number, minute: number = 0): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  const p = getIsraelParts(new Date(guess))
  const offsetMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - guess
  return new Date(guess - offsetMs)
}

/** חצות (שעון ישראל) של היום שבו נמצא הרגע הנתון. */
export function startOfIsraelDay(date: Date = new Date()): Date {
  const p = getIsraelParts(date)
  return israelWallTimeToDate(p.year, p.month, p.day, 0)
}
