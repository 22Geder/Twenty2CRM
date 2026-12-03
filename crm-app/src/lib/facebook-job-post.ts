// יצירת תוכן פוסט לקבוצות פייסבוק מתוך משרה קיימת (Position) - פונקציה טהורה, מבוססת אך ורק על שדות
// שסופקו בפועל (ללא המצאת פרטים) - תואם לעקרון ה-grounding של enhanceFacebookPostWithGemini ב-gemini-ai.ts.
// שימוש: מסך "פוסט חדש" ממלא את התוכן אוטומטית מתוך משרה שנבחרה, ועדיין ניתן לעריכה חופשית לפני פרסום.
//
// כללי פרטיות (דרישת המשתמש 03.12.2026): שם/מייל של המגייסים הם פרטים אישיים ואסור שיופיעו בפוסט.
// פרטי הקשר היחידים בפוסט = טלפון/וואטסאפ המגייס הקבוע. כתובות מייל וטלפונים אחרים שמופיעים בתיאור המשרה מנוקים.
// הפוסט קצר: כותרת + פרטי משרה תמציתיים + עד MAX_DESCRIPTION_LINES שורות דרישות + קריאה לפעולה בוואטסאפ.

export type JobPostSourceFields = {
  title: string
  description?: string | null
  location?: string | null
  salaryRange?: string | null
  employmentType?: string | null
  workHours?: string | null
  benefits?: string | null
  transportation?: string | null
  /** @deprecated לא מופיע בפוסט - פרט אישי של המגייס. נשמר בטיפוס לתאימות לאחור בלבד. */
  contactName?: string | null
  /** @deprecated לא מופיע בפוסט - פרט אישי של המגייס. נשמר בטיפוס לתאימות לאחור בלבד. */
  contactEmail?: string | null
  employerName?: string | null
}

// מספר הטלפון הקבוע של המגייס/ת - חובה להופיע בכל פוסט שמתפרסם בקבוצות פייסבוק (דרישת המשתמש, 2026-12-01).
// מופיע תמיד, גם אם למשרה אין איש קשר/מייל משלה, וגם אחרי שדרוג AI (ראה ensureRecruiterPhoneInPost).
export const RECRUITER_PHONE = "0507358667"
export const RECRUITER_WHATSAPP_URL = `https://wa.me/972${RECRUITER_PHONE.slice(1)}`

// שורת הקשר הקבועה שמתווספת לכל פוסט. נשמרת כקבוע נפרד כדי שבדיקת "האם הטלפון כבר בפוסט" תהיה אחידה.
export const RECRUITER_CONTACT_LINE = `👇 מעוניינים? שלחו "מעוניין/ת" בוואטסאפ ונחזור אליכם תוך זמן קצר\n📲 ${RECRUITER_PHONE} · ${RECRUITER_WHATSAPP_URL}`

export const MAX_DESCRIPTION_LINES = 5
export const MAX_DESCRIPTION_CHARS = 320
const MAX_FIELD_CHARS = 80

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const PHONE_RE = /(?:\+?972[-\s]?|0)(?:[23489]|5\d|7\d)[-\s]?\d{3}[-\s]?\d{4}/g

/** מנקה מטקסט חופשי כתובות מייל וטלפונים שאינם טלפון המגייס הקבוע - מניעת חשיפת פרטים אישיים. */
export function stripPersonalContacts(text: string): string {
  return (text || "")
    .replace(EMAIL_RE, "")
    .replace(PHONE_RE, (m) => (m.replace(/[\s-]/g, "").endsWith(RECRUITER_PHONE.slice(1)) ? m : ""))
    .replace(/(?:^|\n)[^\n]*(?:מייל|אימייל|דוא"ל|email|e-mail)[^\n]*(?=\n|$)/gi, (line) => (line.trim() ? "" : line))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function clampField(value: string | null | undefined): string | null {
  const v = stripPersonalContacts(value ?? "").replace(/\s+/g, " ").trim()
  if (!v) return null
  return v.length > MAX_FIELD_CHARS ? `${v.slice(0, MAX_FIELD_CHARS - 1).trimEnd()}…` : v
}

/** מקצר תיאור משרה: עד MAX_DESCRIPTION_LINES שורות לא-ריקות ועד MAX_DESCRIPTION_CHARS תווים, בלי לחתוך באמצע מילה. */
export function summarizeDescription(description: string | null | undefined): string {
  const clean = stripPersonalContacts(description ?? "")
  if (!clean) return ""
  const lines = clean
    .split("\n")
    .map((l) => l.trim().replace(/^[-•*·▪◦✔✓✅➤►▶]+\s*/, ""))
    .filter((l) => l && !/[:：]$/.test(l)) // מדלגים על כותרות סעיף ("דרישות:") - בפוסט קצר הן רק רעש
    .slice(0, MAX_DESCRIPTION_LINES)
  let out = lines.map((l) => `✅ ${l}`).join("\n")
  if (out.length > MAX_DESCRIPTION_CHARS) {
    const cut = out.slice(0, MAX_DESCRIPTION_CHARS)
    const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "))
    out = `${cut.slice(0, lastBreak > MAX_DESCRIPTION_CHARS * 0.6 ? lastBreak : MAX_DESCRIPTION_CHARS).trimEnd()}…`
  }
  return out
}

const EMPLOYMENT_LABELS: Record<string, string> = {
  "full-time": "משרה מלאה", "full_time": "משרה מלאה", fulltime: "משרה מלאה",
  "part-time": "משרה חלקית", "part_time": "משרה חלקית", parttime: "משרה חלקית",
  shifts: "משמרות", temporary: "זמני", contract: "חוזה", freelance: "פרילנס",
}

/** ערכי enum באנגלית (Full-time וכו') מתורגמים לעברית; טקסט חופשי נשאר כמו שהוא. */
function humanizeEmployment(value: string | null): string | null {
  if (!value) return null
  return EMPLOYMENT_LABELS[value.toLowerCase().trim()] ?? value
}

function cityHashtag(location: string | null): string | null {
  if (!location) return null
  const city = location.split(/[,/|·\-–]/)[0].trim().replace(/\s+/g, "_")
  return city && city.length <= 25 ? `#עבודה_ב${city}` : null
}

// מוודא שהטלפון של המגייס מופיע בתוכן - אם לא (למשל Gemini השמיט אותו בשדרוג), מוסיף את שורת הקשר הקבועה בסוף.
// בנוסף מנקה כל מייל/טלפון אחר - שכבת הגנה אחרונה לפני הפרסום בפועל (גם לפוסטים ידניים/משודרגי AI).
export function ensureRecruiterPhoneInPost(content: string): string {
  const trimmed = stripPersonalContacts(content || "")
  if (!trimmed) return RECRUITER_CONTACT_LINE
  const digitsOnly = trimmed.replace(/[\s-]/g, "")
  if (digitsOnly.includes(RECRUITER_PHONE) || digitsOnly.includes(`972${RECRUITER_PHONE.slice(1)}`)) return trimmed
  return `${trimmed}\n\n${RECRUITER_CONTACT_LINE}`
}

export function generateJobPostContent(position: JobPostSourceFields): string {
  const title = clampField(position.title) ?? "משרה"
  const employer = clampField(position.employerName)
  const location = clampField(position.location)
  const employment = humanizeEmployment(clampField(position.employmentType))
  const hours = clampField(position.workHours)
  const salary = clampField(position.salaryRange)
  const transport = clampField(position.transportation)
  const benefits = clampField(position.benefits)

  // כותרת: העיר בהתחלה (זה מה שמועמד בקבוצה עירונית מחפש), אחר כך התפקיד והמעסיק
  const hook = location ? `🚨 דרושים/ות ב${location} – ${title}` : `🚨 דרושים/ות – ${title}`
  const headerLines: string[] = [hook]
  if (employer && !title.includes(employer)) headerLines.push(`🏢 ${employer}`)

  const facts: string[] = []
  if (location) facts.push(`📍 ${location}`)
  if (employment || hours) facts.push(`🕐 ${[employment, hours].filter(Boolean).join(", ")}`)
  if (salary) facts.push(`💰 ${salary}`)
  if (transport) facts.push(`🚌 הסעה: ${transport}`)
  if (facts.length) headerLines.push(...facts)

  const sections = [headerLines.join("\n")]

  const summary = summarizeDescription(position.description)
  if (summary) sections.push(summary)
  if (benefits) sections.push(`🎁 ${benefits}`)

  sections.push(RECRUITER_CONTACT_LINE)

  const tags = ["#דרושים", cityHashtag(location), "#22JOBS"].filter(Boolean).join(" ")
  sections.push(tags)

  return sections.join("\n\n").trim()
}
