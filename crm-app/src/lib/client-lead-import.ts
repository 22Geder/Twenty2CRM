/**
 * פירוק רשימות לידים (חברות פוטנציאליות) מטקסט מודבק, CSV, או קובץ אקסל.
 * מזהה אימייל/טלפון/שם בכל תא, ללא תלות במבנה עמודות קבוע - נוח לרשימות
 * שהודבקו/יוצאו מ-Excel בכל פורמט.
 */
import { isValidEmail } from './client-outreach'
import { normalizeMobileForWhatsApp } from './recontact-whatsapp'

export const MAX_IMPORT_LEADS = 2000

export interface ParsedLeadRow {
  name: string | null
  email: string | null
  phone: string | null
}

function looksLikePhone(value: string): boolean {
  const digitsOnly = value.replace(/[\s\-().]/g, '')
  // רק מספר שנראה כמו טלפון ישראלי (0... / 972... / +972...). מספר חשוף בלי קידומת,
  // כמו ח.פ או מספר עוסק, לא נחשב טלפון - אחרת המערכת הייתה מחייגת למספר לא קשור.
  return /^(0\d{8,9}|\+?972\d{8,9})$/.test(digitsOnly)
}

function classifyCell(raw: string): { email?: string; phone?: string; text?: string } {
  const value = raw.trim()
  if (!value) return {}
  if (isValidEmail(value)) return { email: value.toLowerCase() }
  if (looksLikePhone(value)) {
    const normalized = normalizeMobileForWhatsApp(value)
    return { phone: normalized || value }
  }
  return { text: value }
}

/** מאחד שורות לפי המייל (אם קיים) כדי למנוע כפילויות בתוך אותו קובץ/הדבקה. */
function dedupeRows(rows: ParsedLeadRow[]): ParsedLeadRow[] {
  const seen = new Map<string, ParsedLeadRow>()
  const withoutEmail: ParsedLeadRow[] = []
  for (const row of rows) {
    if (row.email) {
      if (!seen.has(row.email)) seen.set(row.email, row)
    } else {
      withoutEmail.push(row)
    }
  }
  return [...seen.values(), ...withoutEmail].slice(0, MAX_IMPORT_LEADS)
}

/**
 * מפרסר רשימה מודבקת: שורה לכל יעד, בפורמט "שם, מייל/טלפון" או רק "מייל/טלפון".
 * תומך גם בפסיק וגם בטאב כמפריד (נוח להדבקה מ-Excel/CSV).
 */
export function extractLeadsFromText(raw: string): ParsedLeadRow[] {
  const rows = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const cells = line.split(/\t|,/).map((c) => c.trim()).filter(Boolean)
      let email: string | null = null
      let phone: string | null = null
      let name: string | null = null
      for (const cell of cells) {
        const classified = classifyCell(cell)
        if (classified.email && !email) email = classified.email
        else if (classified.phone && !phone) phone = classified.phone
        else if (classified.text && !name) name = classified.text
      }
      return { name, email, phone }
    })
    .filter((row) => row.email || row.phone)

  return dedupeRows(rows)
}

/**
 * מפרסר קובץ אקסל (xlsx/xls) ומוצא מיילים/טלפונים/שמות בכל תא בכל גיליון,
 * ללא תלות במיקום עמודה קבוע.
 */
export function extractLeadsFromWorkbookBuffer(buffer: Buffer): ParsedLeadRow[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const XLSX = require('xlsx')
  const workbook = XLSX.read(buffer, { type: 'buffer' })

  const rows: ParsedLeadRow[] = []
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    const sheetRows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false })

    for (const sheetRow of sheetRows) {
      let email: string | null = null
      let phone: string | null = null
      let name: string | null = null

      for (const cell of sheetRow) {
        if (cell === null || cell === undefined) continue
        const classified = classifyCell(String(cell))
        if (classified.email && !email) email = classified.email
        else if (classified.phone && !phone) phone = classified.phone
        else if (classified.text && !name) name = classified.text
      }

      if (email || phone) rows.push({ name, email, phone })
      if (rows.length >= MAX_IMPORT_LEADS) break
    }
    if (rows.length >= MAX_IMPORT_LEADS) break
  }

  return dedupeRows(rows)
}
