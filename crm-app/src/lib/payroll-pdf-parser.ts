import {
  classifyShiftHours,
  sumShiftBreakdowns,
  type ShiftInput,
  type SplitDayNightMode,
  type WorkWeekDays,
} from '@/lib/israeli-payroll'
import type {
  ParsedEmployeeTimesheet,
  TimesheetParseResult,
} from '@/lib/payroll-timesheet-parser'

function hhmmToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

function diffMinutesMod24(fromMin: number, toMin: number): number {
  return (toMin - fromMin + 1440) % 1440
}

/**
 * מפרק טקסט שחולץ מ-PDF של דוח נוכחות (כגון דוח נמל אשדוד / מערכות נוכחות RTL).
 * תומך בזיהוי אוטומטי של כיוון הכניסה/יציאה בכל שורה לפי התאמה לסה"כ השעות בשורה.
 */
export function parseAttendancePdfText(
  text: string,
  workWeekDays: WorkWeekDays = 5,
  splitMode: SplitDayNightMode = 'split_22_06',
): TimesheetParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  // מחלץ שנת הפקה אם קיימת (ברירת מחדל השנה הנוכחית)
  let reportYear = new Date().getFullYear()
  const yearMatch = text.match(/(\d{2})\/(\d{2})\/(\d{2,4})\s+\d{2}:\d{2}/)
  if (yearMatch) {
    const y = Number(yearMatch[3])
    reportYear = y < 100 ? 2000 + y : y
  }

  // מחלקים לפי בלוקים של עובדים לפי תווית "שם עובד:"
  const blocks: string[][] = []
  let current: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line === 'שם עובד:' || line.startsWith('שם עובד:')) {
      // ב-pdf-parse השם מופיע לרוב בשורה שלפני "שם עובד:"
      const prevLine = i > 0 ? lines[i - 1] : ''
      if (current.length > 0) {
        if (prevLine && current[current.length - 1] === prevLine) {
          current.pop()
        }
        blocks.push(current)
      }
      current = prevLine ? [prevLine, line] : [line]
    } else {
      current.push(line)
    }
  }
  if (current.length > 0) blocks.push(current)

  const employees: ParsedEmployeeTimesheet[] = []
  const warnings: string[] = []
  let totalRows = 0

  for (const block of blocks) {
    const labelIdx = block.findIndex((l) => l === 'שם עובד:' || l.startsWith('שם עובד:'))
    if (labelIdx === -1) continue

    let employeeName = ''
    if (block[labelIdx].replace('שם עובד:', '').trim()) {
      employeeName = block[labelIdx].replace('שם עובד:', '').trim()
    } else if (labelIdx > 0) {
      employeeName = block[labelIdx - 1].trim()
    }
    if (!employeeName) employeeName = 'עובד ללא שם'

    let employeeIdNumber = ''
    const empNumIdx = block.findIndex((l) => l === "מס' עובד:" || l.startsWith("מס' עובד:"))
    if (empNumIdx !== -1) {
      const inline = block[empNumIdx].replace("מס' עובד:", '').trim()
      if (/^\d+$/.test(inline)) employeeIdNumber = inline
      else if (empNumIdx > 0 && /^\d+$/.test(block[empNumIdx - 1])) {
        employeeIdNumber = block[empNumIdx - 1]
      }
    }

    const rawShifts: ShiftInput[] = []

    for (let i = 0; i < block.length; i++) {
      const line = block[i]
      // שורת נוכחות מתחילה באות יום (א-ו / ש) ו-3 זמנים לפחות (כניסה, יציאה, סה"כ)
      const dayRowMatch = /^([אבגדהוש])\s*(\d{2}:\d{2})\s*(\d{2}:\d{2})\s*(\d{2}:\d{2})/.exec(line)
      if (!dayRowMatch) continue

      const dayChar = dayRowMatch[1]
      const t1 = dayRowMatch[2]
      const t2 = dayRowMatch[3]
      const tTotal = dayRowMatch[4]

      const m1 = hhmmToMinutes(t1)
      const m2 = hhmmToMinutes(t2)
      const mTotal = hhmmToMinutes(tTotal)

      // זיהוי כיוון RTL מול LTR לפי התאמה לסה"כ השעות בשורה
      let startTime = t2
      let endTime = t1
      const diff12 = diffMinutesMod24(m1, m2)
      const diff21 = diffMinutesMod24(m2, m1)
      if (Math.abs(diff12 - mTotal) < Math.abs(diff21 - mTotal)) {
        startTime = t1
        endTime = t2
      }

      // חיפוש תאריך DD/MM בשורה הנוכחית או ב-2 השורות הבאות
      const lookahead = [line, block[i + 1] || '', block[i + 2] || ''].join(' ')
      const dateMatch = /(\d{2})\/(\d{2})/.exec(lookahead)
      let dateStr = `${reportYear}-01-01`
      if (dateMatch) {
        const dd = dateMatch[1]
        const mm = dateMatch[2]
        dateStr = `${reportYear}-${mm}-${dd}`
      }

      const isShabbat = dayChar === 'ש' || lookahead.includes('יום שבת')
      const shiftTypeMatch = /(ג,\s*א,\s*ב|ג,\s*ב|א,\s*ב|[אבג])/.exec(line.slice(dayRowMatch[0].length))
      const note = shiftTypeMatch ? `משמרת ${shiftTypeMatch[1]}` : undefined

      rawShifts.push({
        date: dateStr,
        startTime,
        endTime,
        breakMinutes: 0, // בדוח הנוכחות מופיע זמן בפועל
        isShabbatOrHoliday: isShabbat,
        employeeName,
        note,
      })
      totalRows++
    }

    if (rawShifts.length > 0) {
      const classified = rawShifts.map((s) => classifyShiftHours(s, workWeekDays, splitMode))
      employees.push({
        id: `${employeeName}__${employeeIdNumber}`,
        employeeName,
        employeeIdNumber,
        shifts: classified,
        hours: sumShiftBreakdowns(classified),
        sourceMode: 'shifts',
      })
    } else {
      warnings.push(`לא נמצאו משמרות תקינות עבור ${employeeName}.`)
    }
  }

  if (employees.length === 0 && warnings.length === 0) {
    warnings.push('לא זוהו נתוני עובדים או משמרות בקובץ ה-PDF. ודאו שזהו דוח נוכחות מבוסס טקסט.')
  }

  return {
    employees,
    warnings,
    detectedMode: 'shifts',
    rowCount: totalRows,
  }
}
