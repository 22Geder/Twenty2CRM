/**
 * פירוק רשימות לידים (חברות פוטנציאליות) מטקסט מודבק, CSV, או קובץ אקסל.
 * אם יש שורת כותרות (טלפון / אימייל / חברה / איש קשר / תחום) - כל עמודה הולכת למקום שלה.
 * אם אין - מזהה אימייל/טלפון/שם בכל תא, ללא תלות במבנה עמודות קבוע.
 */
import { isValidEmail } from './client-outreach'

export const MAX_IMPORT_LEADS = 2000

export interface ParsedLeadRow {
  name: string | null
  email: string | null
  phone: string | null
  /** תחום מתוך עמודת "תחום" בקובץ, אם קיימת */
  jobType?: string | null
}

type ColumnRole = 'phone' | 'email' | 'company' | 'contact' | 'first' | 'last' | 'jobType' | 'ignore'

/**
 * מחזיר מספר ישראלי בצורה אחידה (972 ואחריו המספר בלי 0), או null.
 * מספר חשוף בלי קידומת (כמו ח.פ), מספר מחו"ל ומספרי 1-700/1-800 לא נחשבים טלפון -
 * אחרת המערכת הייתה מחייגת למספר לא קשור.
 */
export function normalizeIsraeliPhone(raw: string, allowMissingZero = false): string | null {
  const compact = raw.replace(/[\s\-().]/g, '')
  const match = compact.match(/^(?:\+?972|0)0?([2-9]\d{7,8})$/)
  if (match) return `972${match[1]}`
  // באקסל ה-0 בתחילת המספר נמחק לפעמים. מקבלים זאת רק בעמודה שכותרתה "טלפון".
  if (allowMissingZero && /^(5\d{8}|7\d{8}|[23489]\d{7})$/.test(compact)) return `972${compact}`
  return null
}

const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/
const PHONE_IN_TEXT = /(?:\+?972|0)[\d\-\s().]{7,14}\d/g

function cleanText(value: string): string | null {
  const cleaned = value.replace(/\s+/g, ' ').replace(/^[\s,;:|/\-–]+|[\s,;:|/\-–]+$/g, '')
  // תא שאין בו אותיות (מספר סידורי, תאריך) אינו שם
  if (!cleaned || !/[A-Za-z\u0590-\u05FF]/.test(cleaned)) return null
  if (/^(https?:\/\/|www\.)/i.test(cleaned)) return null
  return cleaned
}

/** מזהה מה יש בתא בודד: מייל, טלפון, טקסט - גם כשהטלפון או המייל מעורבבים עם מילים. */
function classifyCell(raw: string): { email?: string; phone?: string; text?: string } {
  let value = raw.trim()
  if (!value) return {}
  if (isValidEmail(value)) return { email: value.toLowerCase() }
  const wholePhone = normalizeIsraeliPhone(value)
  if (wholePhone) return { phone: wholePhone }

  const result: { email?: string; phone?: string; text?: string } = {}
  const emailMatch = value.match(EMAIL_IN_TEXT)
  if (emailMatch && isValidEmail(emailMatch[0])) {
    result.email = emailMatch[0].toLowerCase()
    value = value.replace(emailMatch[0], ' ')
  }
  for (const candidate of value.match(PHONE_IN_TEXT) || []) {
    const phone = normalizeIsraeliPhone(candidate)
    if (phone) {
      result.phone = phone
      value = value.replace(candidate, ' ')
      break
    }
  }
  const text = cleanText(value)
  if (text) result.text = text
  return result
}

function headerRole(cell: string): ColumnRole | null {
  const header = cell.trim().toLowerCase()
  if (!header || header.length > 40) return null
  if (/לינקדאין|linkedin|אתר|website|קישור|url|סטטוס|status|הערות|notes|מקור/.test(header)) return 'ignore'
  if (/טלפון|נייד|פלאפון|phone|mobile/.test(header)) return 'phone'
  if (/אימייל|מייל|דוא"ל|דואל|e-?mail/.test(header)) return 'email'
  if (/תחום|ענף|industry|סוג עבודה|sector/.test(header)) return 'jobType'
  if (/שם פרטי|first name/.test(header)) return 'first'
  if (/שם משפחה|last name/.test(header)) return 'last'
  if (/חברה|company|ארגון|עסק/.test(header)) return 'company'
  if (/איש קשר|שם המגייס|שם מלא|full name|contact|^שם$|^name$/.test(header)) return 'contact'
  return null
}

/** שורת כותרות: לפחות שתי עמודות מזוהות, ואף תא בה אינו מייל או טלפון אמיתי. */
function detectHeader(cells: string[]): Array<ColumnRole | null> | null {
  const roles = cells.map(headerRole)
  const meaningful = new Set(roles.filter((role) => role && role !== 'ignore'))
  if (meaningful.size < 2 || !(meaningful.has('phone') || meaningful.has('email'))) return null
  if (cells.some((cell) => isValidEmail(cell.trim()) || normalizeIsraeliPhone(cell))) return null
  return roles
}

function rowFromHeader(cells: string[], roles: Array<ColumnRole | null>): ParsedLeadRow {
  let email: string | null = null
  let phone: string | null = null
  const texts: Partial<Record<ColumnRole, string>> = {}

  cells.forEach((raw, index) => {
    const role = roles[index]
    const value = raw.trim()
    if (!role || role === 'ignore' || !value) return
    if (role === 'email') {
      const found = classifyCell(value).email
      if (found && !email) email = found
    } else if (role === 'phone') {
      const found = normalizeIsraeliPhone(value, true) || classifyCell(value).phone
      if (found && !phone) phone = found
    } else if (!texts[role]) {
      const text = cleanText(value)
      if (text) texts[role] = text
    }
  })

  const contact = texts.contact || [texts.first, texts.last].filter(Boolean).join(' ') || null
  const company = texts.company || null
  const name = company && contact && company !== contact ? `${company} – ${contact}` : company || contact
  return { name: name ? name.slice(0, 200) : null, email, phone, jobType: texts.jobType?.slice(0, 100) || null }
}

function rowFromCells(cells: string[]): ParsedLeadRow {
  let email: string | null = null
  let phone: string | null = null
  let name: string | null = null
  for (const cell of cells) {
    const classified = classifyCell(cell)
    if (classified.email && !email) email = classified.email
    if (classified.phone && !phone) phone = classified.phone
    if (classified.text && !name) name = classified.text
  }
  return { name, email, phone }
}

function rowsFromGrid(grid: string[][]): ParsedLeadRow[] {
  const rows: ParsedLeadRow[] = []
  let roles: Array<ColumnRole | null> | null = null
  for (const cells of grid) {
    const header = detectHeader(cells)
    if (header) {
      roles = header
      continue
    }
    const row = roles ? rowFromHeader(cells, roles) : rowFromCells(cells)
    if (row.email || row.phone) rows.push(row)
  }
  return rows
}

/** מאחד שורות עם אותו מייל או אותו טלפון (גם בין גיליונות), ומשלים פרטים חסרים. */
function dedupeRows(rows: ParsedLeadRow[]): ParsedLeadRow[] {
  const byEmail = new Map<string, ParsedLeadRow>()
  const byPhone = new Map<string, ParsedLeadRow>()
  const result: ParsedLeadRow[] = []
  for (const source of rows) {
    let row = source
    const sameEmail = (row.email && byEmail.get(row.email)) || null
    const samePhone = (row.phone && byPhone.get(row.phone)) || null
    // כמה אנשי קשר עם אותו טלפון (מרכזייה של חברה) אבל מיילים שונים: כל אחד נשאר ליד נפרד
    // למייל, והטלפון נשאר רק אצל הראשון כדי שלא נחייג לאותו מספר פעמיים.
    if (!sameEmail && samePhone && row.email && samePhone.email && samePhone.email !== row.email) {
      row = { ...row, phone: null }
    }
    const existing = sameEmail || (row.phone ? samePhone : null)
    const target = existing || { ...row }
    if (existing) {
      existing.name = existing.name || row.name
      existing.email = existing.email || (row.email && !byEmail.has(row.email) ? row.email : null)
      existing.phone = existing.phone || (row.phone && !byPhone.has(row.phone) ? row.phone : null)
      if (!existing.jobType && row.jobType) existing.jobType = row.jobType
    } else {
      result.push(target)
    }
    if (target.email && !byEmail.has(target.email)) byEmail.set(target.email, target)
    if (target.phone && !byPhone.has(target.phone)) byPhone.set(target.phone, target)
  }
  return result.slice(0, MAX_IMPORT_LEADS).map((row) => {
    if (row.jobType) return row
    const { name, email, phone } = row
    return { name, email, phone }
  })
}

export function formatEnrichedLeadNotes(
  row: {
    hiringSignal?: boolean
    sectorHint?: string
    website?: string
    domain?: string
    secondaryPhone?: string
    notes?: string
  },
  existingNotes?: string | null
): string | null {
  const parts: string[] = []
  if (row.hiringSignal) parts.push('[גיוס פעיל]')
  if (row.sectorHint) parts.push(`תחום: ${row.sectorHint.slice(0, 80)}`)
  if (row.website) parts.push(`אתר: ${row.website}`)
  else if (row.domain) parts.push(`אתר: https://${row.domain}`)
  if (row.secondaryPhone) parts.push(`טלפון נוסף: ${row.secondaryPhone}`)
  if (row.notes) parts.push(row.notes)

  if (parts.length === 0) return existingNotes?.trim() || null

  const summary = parts.join(' | ')
  const prev = existingNotes?.trim() || ''
  if (!prev) return summary
  if (prev.includes(summary)) return prev
  return `${prev}\n${summary}`
}

/**
 * מפרסר רשימה מודבקת: שורה לכל יעד, בפורמט "שם, מייל/טלפון" או רק "מייל/טלפון".
 * תומך גם בפסיק וגם בטאב כמפריד (נוח להדבקה מ-Excel/CSV).
 */
export function extractLeadsFromText(raw: string): ParsedLeadRow[] {
  const grid = raw
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\t|,/).map((cell) => cell.trim()))
  return dedupeRows(rowsFromGrid(grid))
}

/** מפרסר קובץ אקסל (xlsx/xls): כל הגיליונות, עם או בלי שורת כותרות. */
export function extractLeadsFromWorkbookBuffer(buffer: Buffer): ParsedLeadRow[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const XLSX = require('xlsx')
  const workbook = XLSX.read(buffer, { type: 'buffer' })

  const rows: ParsedLeadRow[] = []
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    const sheetRows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false })
    const grid = sheetRows.map((sheetRow) =>
      sheetRow.map((cell) => (cell === null || cell === undefined ? '' : String(cell)))
    )
    rows.push(...rowsFromGrid(grid))
  }

  return dedupeRows(rows)
}