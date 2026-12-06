// כלים דטרמיניסטיים לחילוץ משרות מטקסט חופשי - ללא AI וללא DB

export const MAX_JOB_BLOCKS = 50
const MIN_BLOCK_LENGTH = 20
const MAX_TITLE_LENGTH = 100

// ── נרמול ────────────────────────────────────────────────

export function normalizeJobText(text: string): string {
  if (!text || typeof text !== "string") return ""
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029\u000B\u000C]/g, "\n")
    .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069]/g, "")
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

// ── תוויות שדות וכותרות קטעים ─────────────────────────────

type FieldKey =
  | "title" | "location" | "salaryRange" | "workHours"
  | "contact" | "openings" | "transportation" | "employmentType"
type SectionKind = "description" | "requirements" | "benefits"
type SmallKind = "salaryRange" | "workHours" | "transportation"
export type LineKind = "drop" | "title" | SectionKind | SmallKind

const FIELD_SOURCES: Record<FieldKey, string> = {
  title: String.raw`שם\s*ה?(?:משרה|תפקיד)|משרה|תפקיד|כותרת|תואר|עיסוק|פרופיל(?:\s*משרה)?|job\s*title|title|position`,
  location: String.raw`מיקום(?:\s*ה?(?:משרה|סניף|חנות))?|מקום\s*ה?עבודה|סניף|אזור(?:\s*עבודה)?|עיר|יישוב|location|city|branch`,
  salaryRange: String.raw`טווח\s*שכר|שכר(?:\s*(?:שעתי|חודשי|ברוטו|נטו))?|תנאי\s*שכר|salary`,
  workHours: String.raw`שעות(?:\s*(?:העבודה|עבודה|פעילות))?|משמרות|משמרת|ימי\s*עבודה|hours`,
  contact: String.raw`איש(?:\/ת|\/אשת)?\s*קשר|אשת\s*קשר|ה?מגייס(?:ת|\/ת)?|contact(?:\s*person)?|recruiter`,
  openings: String.raw`מס(?:פר|['׳’.])?\s*ה?(?:משרות|תקנים)(?:\s*פנויות)?|תקנים|כמות\s*משרות|openings`,
  transportation: String.raw`אופן\s*ה?הגעה|הסעות?|הגעה|transportation`,
  employmentType: String.raw`סוג\s*ה?(?:משרה|העסקה)|היקף(?:\s*משרה)?|employment\s*type`,
}

const SECTION_SOURCES: Record<SectionKind, string> = {
  requirements: String.raw`דרישות(?:\s*ה?(?:תפקיד|משרה|סף|חובה))?|כישורים(?:\s*נדרשים)?|כישורי\s*ה?(?:תפקיד|משרה)|מה\s*(?:אנחנו|אנו)\s*מחפשים|requirements|qualifications`,
  description: String.raw`תיאור(?:\s*ה?(?:תפקיד|משרה))?|ה?תפקיד|מהות\s*התפקיד|אחריות(?:\s*התפקיד)?|תחומי\s*אחריות|על\s*התפקיד|פרטי\s*ה?(?:משרה|תפקיד)|job\s*description|description|responsibilities`,
  benefits: String.raw`תנאים(?:\s*נלווים)?|הטבות|תנאי\s*העסקה|מה\s*(?:אנחנו|אנו)\s*מציעים|אנו\s*מציעים|benefits|what\s*we\s*offer`,
}

const SMALL_SECTION: Partial<Record<FieldKey, SmallKind>> = {
  salaryRange: "salaryRange",
  workHours: "workHours",
  transportation: "transportation",
}

const FIELD_KEYS = Object.keys(FIELD_SOURCES) as FieldKey[]
const SECTION_KINDS = Object.keys(SECTION_SOURCES) as SectionKind[]

const FIELD_RES = Object.fromEntries(
  FIELD_KEYS.map((key) => [key, new RegExp(`^(?:${FIELD_SOURCES[key]})\\s*[:：]\\s*(.*)$`, "iu")]),
) as Record<FieldKey, RegExp>

const SECTION_RES = Object.fromEntries(
  SECTION_KINDS.map((kind) => [kind, new RegExp(`^(?:${SECTION_SOURCES[kind]})\\s*(?:[:：]\\s*(.*))?$`, "iu")]),
) as Record<SectionKind, RegExp>

const DECOR_RE = /^[\s\p{Extended_Pictographic}\uFE0F\u20E3•·▪●○■□◦►▶➤✓✔*\-–—#]+/u
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/
const PHONE_RE = /\+?\d[\d\s\-()]{6,}\d/g
const STANDALONE_CONTACT_RE = /^\s*(?:[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\+?\d[\d\s\-()]{6,}\d)\s*$/

function stripDecor(line: string): string {
  return line.replace(DECOR_RE, "").replace(/[*_]+$/, "").trim()
}

interface FieldMatch { key: FieldKey; value: string }

function matchSingleField(segment: string): FieldMatch | null {
  for (const key of FIELD_KEYS) {
    const match = segment.match(FIELD_RES[key])
    if (!match) continue
    const value = (match[1] || "").trim()
    if (!value && !SMALL_SECTION[key]) return null
    return { key, value }
  }
  return null
}

// partial: חלק מהשורה אינו שדה מתויג ולכן השורה נשמרת מילה במילה בתיאור
function matchFieldLine(line: string): (FieldMatch[] & { partial?: boolean }) | null {
  const text = stripDecor(line)
  if (!text) return null
  const out: FieldMatch[] & { partial?: boolean } = []
  for (const part of text.split(/\s+[|｜]\s+/)) {
    const clean = stripDecor(part)
    const match = matchSingleField(clean)
    if (match) out.push(match)
    else if (!(clean.length <= 30 && detectEmploymentType(clean))) out.partial = true
  }
  return out.length ? out : null
}

function matchHeading(line: string): { kind: SectionKind; inline: string } | null {
  const text = stripDecor(line)
  if (!text) return null
  for (const kind of SECTION_KINDS) {
    const match = text.match(SECTION_RES[kind])
    if (match) return { kind, inline: (match[1] || "").trim() }
  }
  return null
}

// ── ניתוח שורות של משרה בודדת ──────────────────────────────

export interface JobLineAnalysis {
  lines: string[]
  kinds: LineKind[]
  raw: Partial<Record<FieldKey, string>>
  title: string
}

function cleanTitle(line: string): string {
  return stripDecor(line).replace(/[:：\-–]+$/, "").replace(/\s+/g, " ").trim()
}

function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const lastSpace = cut.lastIndexOf(" ")
  return (lastSpace > max * 0.5 ? cut.slice(0, lastSpace) : cut).trim()
}

export function analyzeJobBlock(block: string): JobLineAnalysis {
  const lines = normalizeJobText(block).split("\n")
  const kinds: LineKind[] = lines.map(() => "description")
  const raw: Partial<Record<FieldKey, string>> = {}
  const hasLabeledTitle = lines.some((line) => matchFieldLine(line)?.some((f) => f.key === "title" && f.value))

  let owner: SectionKind = "description"
  let small: SmallKind | null = null
  let titleDone = false
  let title = ""

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (!line.trim()) {
      small = null
      kinds[i] = owner
      continue
    }

    const fields = matchFieldLine(line)
    if (fields) {
      for (const field of fields) {
        if (field.value && raw[field.key] === undefined) raw[field.key] = field.value
      }
      const last = fields[fields.length - 1]
      if (!last.value && !fields.partial) small = SMALL_SECTION[last.key] ?? null
      kinds[i] = fields.partial || fields.some((f) => f.key === "contact") ? "description" : "drop"
      continue
    }

    const heading = matchHeading(line)
    if (heading) {
      owner = heading.kind
      small = null
      if (heading.inline) {
        lines[i] = heading.inline
        kinds[i] = owner
      } else {
        kinds[i] = "drop"
      }
      continue
    }

    if (!titleDone && !hasLabeledTitle && owner === "description" && !small) {
      titleDone = true
      const cleaned = cleanTitle(line)
      if (cleaned.length <= MAX_TITLE_LENGTH) {
        title = cleaned
        kinds[i] = "title"
      } else {
        title = cutAtWord(cleaned, MAX_TITLE_LENGTH)
        kinds[i] = "description"
      }
      continue
    }

    kinds[i] = STANDALONE_CONTACT_RE.test(line) ? "description" : (small ?? owner)
  }

  if (hasLabeledTitle) title = cleanTitle(raw.title || "")
  return { lines, kinds, raw, title }
}

function collectKind(analysis: JobLineAnalysis, kind: LineKind): string {
  const out: string[] = []
  analysis.kinds.forEach((k, i) => {
    if (k === kind) out.push(analysis.lines[i].trim())
  })
  while (out.length && !out[0]) out.shift()
  while (out.length && !out[out.length - 1]) out.pop()
  return out.filter((line, i) => line || out[i - 1]).join("\n")
}

// שורה [from..to] (מבוסס 1) שעדיין שייכת לתיאור מוקצית מחדש לקטע אחר
export function assignLineRange(analysis: JobLineAnalysis, kind: SectionKind, from: number, to: number): void {
  for (let n = from; n <= to; n++) {
    const i = n - 1
    if (i < 0 || i >= analysis.kinds.length) continue
    if (analysis.kinds[i] === "description") analysis.kinds[i] = kind
  }
}

// ── שדות מתויגים + נגזרים ──────────────────────────────────

export interface LabeledFields {
  title?: string
  location?: string
  salaryRange?: string
  workHours?: string
  transportation?: string
  employmentType?: string
  contactName?: string
  contactEmail?: string
  openings?: number
}

export function detectEmploymentType(text: string, labeled = false): string {
  const matches: string[] = []
  const tests: Array<[string, RegExp]> = labeled
    ? [
        ["משרה מלאה", /מלאה|full/i],
        ["משרה חלקית", /חלקית|part/i],
        ["חוזה", /חוזה|contract|פרילנס|freelance/i],
        ["זמני", /זמני|עונתי|temporary/i],
      ]
    : [
        ["משרה מלאה", /משרה\s*מלאה|full[\s-]?time|היקף\s*מלא/i],
        ["משרה חלקית", /משרה\s*חלקית|part[\s-]?time|היקף\s*חלקי/i],
        ["חוזה", /משרת\s*חוזה|contractor/i],
        ["זמני", /משרה\s*(?:זמנית|עונתית)|עבודה\s*(?:זמנית|עונתית)|temporary/i],
      ]
  for (const [label, re] of tests) if (re.test(text)) matches.push(label)
  return matches.length === 1 ? matches[0] : ""
}

function deriveContactName(value: string | undefined): string {
  if (!value) return ""
  const name = value
    .replace(new RegExp(EMAIL_RE.source, "g"), " ")
    .replace(PHONE_RE, " ")
    .replace(/[\s,;:\-–|/()]+/g, " ")
    .trim()
  return name && name.split(" ").length <= 4 ? name.slice(0, 120) : ""
}

function deriveOpenings(raw: string | undefined, text: string): number | undefined {
  const fromLabel = raw?.match(/\d{1,3}/)
  const fromText = text.match(/(\d{1,3})\s*תקנים/)
  const n = Number((fromLabel || fromText)?.[fromLabel ? 0 : 1])
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : undefined
}

function deriveTransportation(analysis: JobLineAnalysis): string {
  if (analysis.raw.transportation) return analysis.raw.transportation
  const fromSection = collectKind(analysis, "transportation")
  if (fromSection) return fromSection
  for (let i = 0; i < analysis.lines.length; i++) {
    if (analysis.kinds[i] === "drop" || analysis.kinds[i] === "title") continue
    const line = stripDecor(analysis.lines[i])
    if (line && line.length <= 120 && /הסעה|הסעות/.test(line)) return line
  }
  return ""
}

export function extractLabeledFields(block: string): LabeledFields {
  return extractJobStructure(block).fields
}

export interface JobSections {
  title: string
  description: string
  requirements: string
  benefits: string
  salaryRange: string
  workHours: string
  transportation: string
  location: string
}

export function composeSections(analysis: JobLineAnalysis): JobSections {
  return {
    title: analysis.title,
    description: collectKind(analysis, "description"),
    requirements: collectKind(analysis, "requirements"),
    benefits: collectKind(analysis, "benefits"),
    salaryRange: analysis.raw.salaryRange || collectKind(analysis, "salaryRange"),
    workHours: analysis.raw.workHours || collectKind(analysis, "workHours"),
    transportation: deriveTransportation(analysis),
    location: analysis.raw.location || "",
  }
}

export function splitSections(block: string): JobSections {
  return composeSections(analyzeJobBlock(block))
}

export function extractJobStructure(block: string): {
  analysis: JobLineAnalysis
  sections: JobSections
  fields: LabeledFields
} {
  const analysis = analyzeJobBlock(block)
  const sections = composeSections(analysis)
  const text = analysis.lines.join("\n")
  const email = text.match(EMAIL_RE)?.[0]
  const employmentType = analysis.raw.employmentType
    ? detectEmploymentType(analysis.raw.employmentType, true)
    : detectEmploymentType(text)

  const fields: LabeledFields = {
    title: sections.title || undefined,
    location: sections.location || undefined,
    salaryRange: sections.salaryRange || undefined,
    workHours: sections.workHours || undefined,
    transportation: sections.transportation || undefined,
    employmentType: employmentType || undefined,
    contactName: deriveContactName(analysis.raw.contact) || undefined,
    contactEmail: email,
    openings: deriveOpenings(analysis.raw.openings, text),
  }
  return { analysis, sections, fields }
}

// ── פיצול משרות ───────────────────────────────────────────

export type SplitMethod = "separator" | "spreadsheet" | "single" | "paragraphs"

export interface SplitResult {
  blocks: string[]
  method: SplitMethod
  truncated: boolean
}

const SEPARATOR_LINE = /^\s*(?:-{3,}|={3,}|#{3,}|_{3,}|\*{3,}|~{3,})\s*(.*)$/
const JOB_MARKER_LINE = /^\s*(?:משרה|job|position)\s*(?:מספר\s*)?\d+\s*(?:[-:.)–]+\s*(.*))?$/i

function splitBySeparators(text: string): string[] | null {
  const blocks: string[][] = [[]]
  let found = false
  for (const line of text.split("\n")) {
    const hit = line.match(SEPARATOR_LINE) ?? line.match(JOB_MARKER_LINE)
    if (hit) {
      found = true
      blocks.push([])
      const rest = (hit[1] ?? "").trim()
      if (rest) blocks[blocks.length - 1].push(rest)
      continue
    }
    blocks[blocks.length - 1].push(line)
  }
  return found ? blocks.map((b) => b.join("\n").trim()) : null
}

const SIGNAL_RES: Array<[string, RegExp]> = [
  ["requirements", new RegExp(`^[^\\p{L}\\p{N}]*(?:${SECTION_SOURCES.requirements})\\s*(?:[:：]|$)`, "imu")],
  ["location", new RegExp(`^[^\\p{L}\\p{N}]*(?:מיקום|מקום\\s*ה?עבודה|עיר|location)\\s*[:：]`, "imu")],
]

function paragraphSignals(paragraph: string): Set<string> {
  const out = new Set<string>()
  for (const [name, re] of SIGNAL_RES) if (re.test(paragraph)) out.add(name)
  return out
}

function isTitleLike(paragraph: string): boolean {
  return !paragraph.includes("\n") && paragraph.length <= 80 && !/[:：.]/.test(paragraph) && paragraphSignals(paragraph).size === 0
}

// ללא מפריד: משרה אחת, אלא אם אותו סימן (מיקום / דרישות) חוזר בכמה פסקאות
function splitBySignals(text: string): string[] {
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const counts = new Map<string, number>()
  const signals = paragraphs.map(paragraphSignals)
  signals.forEach((set) => set.forEach((s) => counts.set(s, (counts.get(s) || 0) + 1)))
  const repeated = new Set([...counts.entries()].filter(([, n]) => n >= 2).map(([s]) => s))
  if (repeated.size === 0) return [text]

  const blocks: string[][] = []
  let current: string[] = []
  let seen = new Set<string>()
  paragraphs.forEach((paragraph, idx) => {
    const sig = [...signals[idx]].filter((s) => repeated.has(s))
    const clash = sig.some((s) => seen.has(s))
    if (clash && current.length) {
      let carry: string[] = []
      if (current.length > 1 && isTitleLike(current[current.length - 1])) carry = [current.pop() as string]
      blocks.push(current)
      current = carry
      seen = new Set()
    }
    current.push(paragraph)
    sig.forEach((s) => seen.add(s))
  })
  blocks.push(current)
  return blocks.map((b) => b.join("\n\n"))
}

const HEADER_TITLE_CELL = /^(?:שם\s*)?ה?(?:משרה|תפקיד|תואר|עיסוק|פרופיל(?:\s*משרה)?)$|^(?:job\s*)?(?:title|position|role)$/i

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === "") quoted = true
    else if (ch === delimiter) { row.push(cell); cell = "" }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = "" }
    else cell += ch
  }
  row.push(cell)
  rows.push(row)
  return rows.filter((r) => r.some((c) => c.trim()))
}

function splitSpreadsheet(text: string): string[] | null {
  const firstLine = text.split("\n").find((l) => l.trim()) || ""
  const delimiter = [",", ";", "\t"]
    .map((d) => ({ d, n: firstLine.split(d).length - 1 }))
    .sort((a, b) => b.n - a.n)[0]
  if (!delimiter || delimiter.n < 1) return null

  const rows = parseDelimited(text, delimiter.d)
  if (rows.length < 2) return null
  const header = rows[0].map((c) => c.trim())
  if (header.filter(Boolean).length < 2 || !header.some((c) => HEADER_TITLE_CELL.test(c))) return null

  const blocks = rows.slice(1)
    .map((row) => header
      .map((h, i) => (h && row[i]?.trim() ? `${h}: ${row[i].trim()}` : ""))
      .filter(Boolean)
      .join("\n"))
    .filter(Boolean)
  return blocks.length ? blocks : null
}

function splitPlain(text: string): { blocks: string[]; method: SplitMethod } {
  const bySeparator = splitBySeparators(text)
  if (bySeparator) return { blocks: bySeparator, method: "separator" }
  const bySignals = splitBySignals(text)
  return { blocks: bySignals, method: bySignals.length > 1 ? "paragraphs" : "single" }
}

export function splitJobBlocksDetailed(
  text: string,
  options?: { singleBlock?: boolean; maxBlocks?: number },
): SplitResult {
  const maxBlocks = options?.maxBlocks ?? MAX_JOB_BLOCKS
  const normalized = normalizeJobText(text)
  if (!normalized) return { blocks: [], method: "single", truncated: false }
  if (options?.singleBlock) return { blocks: [normalized], method: "single", truncated: false }

  let blocks: string[]
  let method: SplitMethod

  if (/^\[גיליון:[^\]\n]*\]\s*$/m.test(normalized)) {
    method = "spreadsheet"
    blocks = []
    const sheetParts = normalized.split(/(?=^\[גיליון:[^\]\n]*\]\s*$)/m).map((s) => s.trim()).filter(Boolean)
    for (const part of sheetParts) {
      if (/^\[גיליון:[^\]\n]*\]\s*(?:\n|$)/.test(part)) {
        const withoutHeader = part.replace(/^\[גיליון:[^\]\n]*\]\s*\n?/, "").trim()
        // אם אחרי הגיליון צורף קובץ נוסף (כמו Word/PDF) עם מפריד ---, מפרידים אותו כדי שלא ייבלע כשורות CSV
        const subSegments = withoutHeader.split(/\n\s*-{3,}\s*\n/).map((s) => s.trim()).filter(Boolean)
        subSegments.forEach((sub, idx) => {
          if (idx === 0) {
            blocks.push(...(splitSpreadsheet(sub) ?? splitPlain(sub).blocks))
          } else {
            blocks.push(...(splitSpreadsheet(sub) ?? splitPlain(sub).blocks))
          }
        })
      } else {
        blocks.push(...splitPlain(part).blocks)
      }
    }
  } else {
    const sheet = splitSpreadsheet(normalized)
    if (sheet) {
      blocks = sheet
      method = "spreadsheet"
    } else {
      ({ blocks, method } = splitPlain(normalized))
    }
  }

  const filtered = blocks.map((b) => b.trim()).filter((b) => b.length > MIN_BLOCK_LENGTH)
  const finalBlocks = filtered.length ? filtered : (normalized.length >= 10 ? [normalized] : [])
  return {
    blocks: finalBlocks.slice(0, maxBlocks),
    method,
    truncated: finalBlocks.length > maxBlocks,
  }
}

export function splitJobBlocks(text: string): string[] {
  return splitJobBlocksDetailed(text).blocks
}

// ── grounding מול טקסט המקור ───────────────────────────────

export function normalizeForGrounding(value: string): string {
  return (value || "")
    .normalize("NFKC")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'׳״“”‘’`´]/g, "")
    .replace(/[–—‑]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

export function isGroundedInSource(value: string, source: string): boolean {
  const normalizedValue = normalizeForGrounding(value)
  if (!normalizedValue) return false
  return normalizeForGrounding(source).includes(normalizedValue)
}

// תגית מעוגנת אם כל מילה בה (או גזע שלה) מופיעה במקור
export function isTagGrounded(tag: string, source: string): boolean {
  const normalizedSource = normalizeForGrounding(source)
  const tokens = normalizeForGrounding(tag).split(/[\s/,-]+/).filter((t) => t.length >= 2)
  if (!tokens.length) return false
  return tokens.every((token) => {
    if (normalizedSource.includes(token)) return true
    const stem = token.replace(/(?:ים|ות|ת|ה)$/, "")
    return stem.length >= 3 && stem !== token && normalizedSource.includes(stem)
  })
}

const UNREADABLE_CHARS_RE = /[\uFFFD\u0000-\u0008\u000E-\u001F\uE000-\uF8FF]/g
const READABLE_CHARS_RE = /[\p{Script=Hebrew}A-Za-z0-9\p{Extended_Pictographic}.,;:!?()[\]"'\-–—/\\@#%&*+=_₪$€|•·<>]/gu

export function looksUnreadable(text: string): boolean {
  const sample = (text || "").replace(/\s+/g, "")
  if (sample.length < 30) return false
  const bad = (sample.match(UNREADABLE_CHARS_RE) || []).length
  const readable = (sample.match(READABLE_CHARS_RE) || []).length
  return bad / sample.length > 0.05 || readable / sample.length < 0.6
}

// ── תגיות ומילות מפתח ─────────────────────────────────────

const KEYWORD_STOPWORDS = new Set([
  "של", "עם", "על", "אל", "את", "הוא", "היא", "זה", "זו", "גם", "או", "אם", "כי",
  "דרוש", "דרושה", "דרושים", "דרושות", "and", "or", "the", "for", "with",
])

export function cleanTagName(name: string): string {
  return (name || "").replace(/\s+/g, " ").trim().slice(0, 50)
}

const JUNK_TAG_RE = /^(?:[\d.,\-+/₪$%kK\s]+|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|(?:עד\s*)?\d[\d.,\-–\s]*(?:₪|ש["״]?ח)?(?:\s*(?:לשעה|שעתי|חודשי|ברוטו|נטו))?)$/i

export function isMeaningfulJobTag(tag: string): boolean {
  const clean = cleanTagName(tag)
  if (clean.length < 2) return false
  if (JUNK_TAG_RE.test(clean)) return false
  // חייבת להכיל לפחות 2 אותיות (עברית או אנגלית) כדי למנוע תגיות מספריות כמו "2026" או "000"
  const letters = clean.match(/[\p{Script=Hebrew}A-Za-z]/gu) || []
  return letters.length >= 2
}

export function buildPositionKeywords(
  input: { title: string; tags?: string[]; location?: string | null; extra?: string[] },
  max = 60,
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const add = (value: string) => {
    const clean = (value || "").replace(/\s+/g, " ").trim().slice(0, 80)
    const key = clean.toLowerCase()
    if (clean.length < 2 || seen.has(key)) return
    seen.add(key)
    out.push(clean)
  }
  input.tags?.forEach(add)
  input.extra?.forEach(add)
  add(input.title)
  if (input.location) add(input.location)
  input.title
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 3 && !KEYWORD_STOPWORDS.has(t.toLowerCase()))
    .forEach(add)
  return out.slice(0, max)
}

// תגיות אוטומטיות (מעסיק, עיר, סוג העסקה) מתווספות אחרונות ושומרות מקום בתוך המכסה
export function mergeAutoTags(input: {
  tags: string[]
  employerName?: string | null
  location?: string | null
  employmentType?: string | null
  max?: number
}): string[] {
  const max = input.max ?? 15
  const dedupe = (names: string[]) => {
    const seen = new Set<string>()
    return names.map(cleanTagName).filter((n) => {
      const key = n.toLowerCase()
      if (!n || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  const autoCandidates = [
    input.employerName || "",
    input.location || "",
    input.employmentType && input.employmentType !== "לא צוין" ? input.employmentType : "",
  ]
  const tags = dedupe(input.tags)
  const tagKeys = new Set(tags.map((t) => t.toLowerCase()))
  const autos = dedupe(autoCandidates).filter((n) => !tagKeys.has(n.toLowerCase()))
  return [...tags.slice(0, Math.max(0, max - autos.length)), ...autos].slice(0, max)
}
