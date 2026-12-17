// תאריכי העלאה/קבלה של מועמד — מקור אמת לסטטוס חודשי ולדף מועמד.
// אין שינוי schema: createdAt = מתי עלה, hiredAt = מתי התקבל.

const ISRAEL_TZ = 'Asia/Jerusalem'
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/
const PERIOD_RE = /^(\d{4})(?:-(\d{2}))?$/

export function getIsraelDateParts(date: Date, timeZone = ISRAEL_TZ) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)

  const map: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value)
    }
  }

  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  }
}

export function israelWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  const parts = getIsraelDateParts(new Date(utcGuess))
  const asIfUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0
  )
  const offsetMs = asIfUtc - utcGuess
  return new Date(utcGuess - offsetMs)
}

export function getIsraelPeriodRange(period: string | null | undefined): { gte: Date; lt: Date } | null {
  const match = period?.trim().match(PERIOD_RE)
  if (!match) return null
  const year = Number(match[1])
  const month = match[2] ? Number(match[2]) : null
  if (!Number.isInteger(year) || (month !== null && (month < 1 || month > 12))) return null

  if (month !== null) {
    const nextYear = month === 12 ? year + 1 : year
    const nextMonth = month === 12 ? 1 : month + 1
    return {
      gte: israelWallTimeToUtc(year, month, 1, 0, 0),
      lt: israelWallTimeToUtc(nextYear, nextMonth, 1, 0, 0),
    }
  }

  return {
    gte: israelWallTimeToUtc(year, 1, 1, 0, 0),
    lt: israelWallTimeToUtc(year + 1, 1, 1, 0, 0),
  }
}

export function isDateOnlyString(value: unknown): boolean {
  return typeof value === 'string' && DATE_ONLY_RE.test(value.trim())
}

export function parseHiredAtInput(value: Date | string | null | undefined): Date | null {
  if (value == null || value === '') return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }

  const trimmed = value.trim()
  if (!trimmed) return null

  if (isDateOnlyString(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number)
    const parsed = israelWallTimeToUtc(y, m, d, 12, 0)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }

  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function asValidDate(value: Date | string | null | undefined): Date | null {
  if (value == null || value === '') return null
  const parsed = value instanceof Date ? value : new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function toYearMonth(
  value: Date | string | null | undefined,
  timeZone = ISRAEL_TZ
): string | null {
  const date = asValidDate(value)
  if (!date) return null

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date)

  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  if (!year || !month) return null
  return `${year}-${month}`
}

export function isInYearMonth(
  value: Date | string | null | undefined,
  yearMonth: string
): boolean {
  return Boolean(yearMonth) && toYearMonth(value) === yearMonth
}

export function toYear(
  value: Date | string | null | undefined,
  timeZone = ISRAEL_TZ
): string | null {
  const date = asValidDate(value)
  if (!date) return null

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
  }).formatToParts(date)

  return parts.find((part) => part.type === 'year')?.value || null
}

export function isInYear(
  value: Date | string | null | undefined,
  year: string
): boolean {
  return Boolean(year) && toYear(value) === year
}

type StatusPeriodCandidate = {
  createdAt?: Date | string | null
  hiredAt?: Date | string | null
  inProcessAt?: Date | string | null
  employmentEndAt?: Date | string | null
  interviewDate?: Date | string | null
  interviews?: Array<{ scheduledAt?: Date | string | null; status?: string | null }> | null
}

export function isMonthlyStatusCandidate(
  candidate: StatusPeriodCandidate,
  yearMonth: string
): boolean {
  const hasInterviewInMonth = Boolean(
    candidate.interviews?.some((iv) => isInYearMonth(iv.scheduledAt, yearMonth))
  )
  return (
    isInYearMonth(candidate.createdAt, yearMonth) ||
    isInYearMonth(candidate.hiredAt, yearMonth) ||
    isInYearMonth(candidate.inProcessAt, yearMonth) ||
    isInYearMonth(candidate.employmentEndAt, yearMonth) ||
    isInYearMonth(candidate.interviewDate, yearMonth) ||
    hasInterviewInMonth
  )
}

const YEAR_MONTH_PERIOD_RE = /^\d{4}-\d{2}$/
const YEAR_PERIOD_RE = /^\d{4}$/

export function isStatusPeriodCandidate(
  candidate: StatusPeriodCandidate,
  period: string
): boolean {
  if (!period || typeof period !== 'string') return false
  const trimmed = period.trim()
  if (YEAR_MONTH_PERIOD_RE.test(trimmed)) {
    return isMonthlyStatusCandidate(candidate, trimmed)
  }
  if (YEAR_PERIOD_RE.test(trimmed)) {
    const hasInterviewInYear = Boolean(
      candidate.interviews?.some((iv) => isInYear(iv.scheduledAt, trimmed))
    )
    return (
      isInYear(candidate.createdAt, trimmed) ||
      isInYear(candidate.hiredAt, trimmed) ||
      isInYear(candidate.inProcessAt, trimmed) ||
      isInYear(candidate.employmentEndAt, trimmed) ||
      isInYear(candidate.interviewDate, trimmed) ||
      hasInterviewInYear
    )
  }
  return false
}

export function formatDateHe(value: Date | string | null | undefined): string {
  const date = asValidDate(value)
  if (!date) return ''
  return date.toLocaleDateString('he-IL', { timeZone: ISRAEL_TZ })
}

/**
 * קובע את hiredAt בעדכון מועמד:
 * - מעבר ראשון ל-EMPLOYED -> שומר עכשיו (או תאריך מפורש)
 * - לחיצה חוזרת על "התקבל" לא דורסת תאריך קיים
 * - עריכה ידנית מסוג YYYY-MM-DD מעדכנת את התאריך
 * - undefined = לא לגעת בעמודה
 */
export function resolveHiredAtForUpdate(params: {
  existingHiredAt: Date | string | null | undefined
  requestedHiredAt?: Date | string | null
  hiredAtProvided: boolean
  employmentStatus?: string | null
  employmentStatusProvided: boolean
}): Date | null | undefined {
  const {
    existingHiredAt,
    requestedHiredAt,
    hiredAtProvided,
    employmentStatus,
    employmentStatusProvided,
  } = params

  const existing = asValidDate(existingHiredAt)
  const becomingEmployed = employmentStatusProvided && employmentStatus === 'EMPLOYED'

  if (becomingEmployed) {
    if (existing) {
      if (hiredAtProvided && isDateOnlyString(requestedHiredAt)) {
        return parseHiredAtInput(requestedHiredAt)
      }
      return undefined
    }

    if (hiredAtProvided) {
      return parseHiredAtInput(requestedHiredAt) ?? new Date()
    }

    return new Date()
  }

  if (hiredAtProvided) {
    return parseHiredAtInput(requestedHiredAt)
  }

  return undefined
}
