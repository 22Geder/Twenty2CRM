// מענה ישיר לאביגדור לשאלת תפקיד+עיר פשוטה, בלי תלות במודל AI.
// "מחסנאי באשדוד" לא צריך לחכות למודל: מזהים תפקיד ועיר, והנתיב שולף מהמאגר.
// כאן רק פענוח וניסוח טהורים, בלי DB ובלי מפתחות, כדי שאפשר לבדוק ביחידה.

export type AvigdorRoleCityQuery = {
  roleLabel: string
  roleTerms: string[]
  city: string | null
  /** תפקיד שדורש רישיון מלגזה מוכח, לא רק מילה בקורות החיים. */
  needsForkliftLicense: boolean
}

const ROLE_TERMS: Array<{ label: string; terms: string[]; forklift?: boolean }> = [
  { label: "מלגזן", terms: ["מלגזן", "מלגזה", "forklift"], forklift: true },
  { label: "מחסנאי", terms: ["מחסנאי", "מחסן", "ליקוט", "מלקט", "אריזה", "אורז", "warehouse", "picker"] },
  { label: "נהג", terms: ["נהג", "נהיגה", "חלוקה", "הפצה", "שינוע", "driver"] },
  { label: "פינר", terms: ["פינר", "לאשינג", "סוור", "אתת", "נמל"] },
  { label: "קופאי", terms: ["קופאי", "קופה", "cashier"] },
  { label: "חשמלאי", terms: ["חשמלאי", "חשמל", "electrician"] },
  { label: "טכנאי", terms: ["טכנאי", "טכנאות", "technician"] },
  { label: "איש מכירות", terms: ["מכירות", "מכירה", "sales"] },
  { label: "גבייה", terms: ["גבייה", "גביה", "collections"] },
  { label: "מוקדן אבטחה", terms: ["מוקדן", "אבטחה", "שומר", "security"] },
  { label: "נציג שירות", terms: ["נציג שירות", "שירות לקוחות", "מוקד שירות"] },
  { label: "עובד ניקיון", terms: ["ניקיון", "מנקה", "cleaning"] },
  { label: "עובד ייצור", terms: ["ייצור", "מפעיל מכונה", "production"] },
  { label: "צמיגאי", terms: ["צמיגאי", "צמיגים"] },
  { label: "ראש צוות", terms: ["ראש צוות", "אחראי משמרת", "מנהל מחלקה"] },
]

const CITIES = [
  "אשדוד", "אשקלון", "קריית מלאכי", "קרית מלאכי", "קריית גת", "קרית גת", "באר שבע",
  "לוד", "רמלה", "מודיעין", "בית שמש", "ירושלים", "תל אביב", "ראשון לציון", "חולון",
  "בת ים", "פתח תקווה", "רמת גן", "בני ברק", "הרצליה", "נתניה", "חדרה", "חיפה",
  "קריות", "קריית אתא", "נהריה", "עכו", "נצרת", "טבריה", "צפת", "אילת", "יבנה",
  "רחובות", "נס ציונה", "אבן יהודה", "מבוא כרמל", "באר טוביה", "חפץ חיים", "שדרות",
  "נתיבות", "אופקים", "דימונה", "ערד", "כפר סבא", "רעננה", "הוד השרון", "גבעתיים",
]

// שאלות שדורשות שיקול דעת או נתון אחר לא נחטפות למענה הישיר.
const COMPLEX_MARKERS = [
  "איך", "למה", "כמה", "סטטוס", "ראיון", "ראיונות", "הסבר", "מה המצב",
  "סיכום", "קמפיין", "מטא", "מעסיק", "התקבל", "נפל", "היסטוריה",
]

function normalize(text: string): string {
  // אותיות סופיות מנורמלות כדי ש"מלגזנים" יתאים ל"מלגזן" ו"מחסנאים" ל"מחסנאי".
  return text
    .replace(/[״"׳'.,!?()]/g, " ")
    .replace(/ן/g, "נ").replace(/ם/g, "מ").replace(/ץ/g, "צ").replace(/ף/g, "פ").replace(/ך/g, "כ")
    .replace(/\s+/g, " ").trim().toLowerCase()
}

/**
 * מזהה שאלת תפקיד+עיר קצרה. מחזיר null לשאלה מורכבת או בלי תפקיד מוכר,
 * כדי שהמודל יטפל בה כרגיל.
 */
export function parseRoleCityQuery(message: string): AvigdorRoleCityQuery | null {
  const text = normalize(message)
  if (!text || text.length > 80) return null
  if (COMPLEX_MARKERS.some((marker) => text.includes(normalize(marker)))) return null
  const words = text.split(" ")
  if (words.length > 8) return null

  const role = ROLE_TERMS.find((entry) =>
    entry.terms.some((term) => text.includes(normalize(term))),
  )
  if (!role) return null

  const city = CITIES.find((name) => text.includes(normalize(name))) ?? null
  // תפקיד בלי עיר עדיין שאלה פשוטה, אבל רק כשהיא קצרה מאוד.
  if (!city && words.length > 4) return null

  return {
    roleLabel: role.label,
    roleTerms: role.terms,
    city: city === "קרית מלאכי" ? "קריית מלאכי" : city === "קרית גת" ? "קריית גת" : city,
    needsForkliftLicense: Boolean(role.forklift),
  }
}

export type DirectCandidate = {
  name: string
  city: string | null
  currentTitle: string | null
  yearsOfExperience: number | null
  createdAt: Date | string
  story: {
    mainRole: string | null
    domains: Array<{ name: string; years: number | null }>
    physicalWork: "yes" | "no" | "unknown"
    licenses: string[]
    shifts: string | null
    summaryHe: string
    needsReview: string[]
  } | null
  inActiveProcess: boolean
}

export type DirectPosition = {
  title: string
  location: string | null
  salaryRange: string | null
  openings: number | null
}

function daysAgo(value: Date | string): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value)
  if (Number.isNaN(time)) return 9999
  return Math.max(0, Math.floor((Date.now() - time) / 86_400_000))
}

export function formatDirectAnswer(input: {
  query: AvigdorRoleCityQuery
  candidates: DirectCandidate[]
  positions: DirectPosition[]
  scanned: number
  fallbackReasonHe?: string | null
}): string {
  const { query, candidates, positions, scanned } = input
  const where = query.city ? ` ב${query.city}` : ""
  const lines: string[] = []
  if (input.fallbackReasonHe) lines.push(input.fallbackReasonHe)
  lines.push(
    candidates.length
      ? `מצאתי ${candidates.length} מועמדים ל${query.roleLabel}${where} מהמאגר (נסרקו ${scanned} מועמדים${query.city ? ` מ${query.city}` : ""}, בלי מודל AI):`
      : `לא מצאתי כרגע מועמד ל${query.roleLabel}${where} במאגר (נסרקו ${scanned}). נסה עיר קרובה או תפקיד קרוב, למשל מלקט או מלגזן.`,
  )

  candidates.forEach((candidate, index) => {
    const story = candidate.story
    const why: string[] = []
    if (story?.mainRole) why.push(`תפקיד עיקרי מהסיפור: ${story.mainRole}`)
    else if (candidate.currentTitle) why.push(`תפקיד נוכחי: ${candidate.currentTitle}`)
    const domain = story?.domains.find((d) => d.years)
    if (domain) why.push(`${domain.name} ${domain.years} שנים`)
    else if (candidate.yearsOfExperience) why.push(`ניסיון ${candidate.yearsOfExperience} שנים`)
    if (story?.physicalWork === "yes") why.push("עבודה פיזית מאומתת מהסיפור")
    if (story?.licenses.length) why.push(`רישיון עם הוכחה: ${story.licenses.join(", ")}`)
    if (candidate.city) why.push(candidate.city)
    const entered = daysAgo(candidate.createdAt)
    why.push(entered === 0 ? "נכנס היום" : entered === 1 ? "נכנס אתמול" : `נכנס לפני ${entered} ימים`)

    const verify: string[] = []
    if (query.needsForkliftLicense && !story?.licenses.some((l) => l.includes("מלגז"))) {
      verify.push("רישיון מלגזה לא אומת - לבדוק")
    }
    if (!story) verify.push("אין עדיין הבנת סיפור - לאמת ניסיון בשיחה")
    if (story && story.physicalWork !== "yes") verify.push("עבודה פיזית לא אומתה")
    if (!story?.shifts) verify.push("משמרות והגעה עצמאית")
    for (const flag of story?.needsReview ?? []) verify.push(flag)
    if (candidate.inActiveProcess) verify.push("כבר בתהליך פעיל - לבדוק לפני הצעה נוספת")

    lines.push(
      `${index + 1}. ${candidate.name} - ${why.join(", ")}.` +
        (verify.length ? ` לאמת: ${[...new Set(verify)].join(", ")}.` : ""),
    )
  })

  if (positions.length) {
    lines.push("")
    lines.push(`משרות פתוחות מתאימות${where}:`)
    positions.forEach((position, index) => {
      const bits = [position.title]
      if (position.location) bits.push(position.location)
      if (position.salaryRange) bits.push(position.salaryRange)
      if (position.openings && position.openings > 1) bits.push(`${position.openings} תקנים`)
      lines.push(`${index + 1}. ${bits.join(" - ")}`)
    })
  }

  lines.push("")
  lines.push("רוצה שארחיב לעיר קרובה או שאראה עוד מועמדים?")
  return lines.join("\n")
}

/** סיבת שגיאה אמיתית בעברית לפאנל, בלי לחשוף פרטי שרת. */
export function avigdorErrorReasonHe(error: unknown): string {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "")
  if (/timeout|timed out|abort/i.test(text)) {
    return "המודל לא ענה בזמן, לכן עניתי ישירות מהמאגר."
  }
  if (/429|quota|rate.?limit|resource.?exhausted/i.test(text)) {
    return "מכסת המודל נגמרה כרגע, לכן עניתי ישירות מהמאגר."
  }
  if (/401|403|api.?key|unauthorized|forbidden/i.test(text)) {
    return "אין כרגע גישה למודל, לכן עניתי ישירות מהמאגר."
  }
  return "המודל נכשל כרגע, לכן עניתי ישירות מהמאגר."
}
