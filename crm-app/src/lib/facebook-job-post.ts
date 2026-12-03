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
export const RECRUITER_CONTACT_LINE = `💬 שלחו "מעוניין/ת" בוואטסאפ למספר ${RECRUITER_PHONE} ונחזור אליכם מהר:\n${RECRUITER_WHATSAPP_URL}`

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
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, MAX_DESCRIPTION_LINES)
  // כותרת סעיף ("דרישות:") שנשארה אחרונה בלי תוכן מתחתיה - מיותרת
  while (lines.length > 0 && /[:：]$/.test(lines[lines.length - 1])) lines.pop()
  let out = lines.join("\n")
  if (out.length > MAX_DESCRIPTION_CHARS) {
    const cut = out.slice(0, MAX_DESCRIPTION_CHARS)
    const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "))
    out = `${cut.slice(0, lastBreak > MAX_DESCRIPTION_CHARS * 0.6 ? lastBreak : MAX_DESCRIPTION_CHARS).trimEnd()}…`
  }
  return out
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
  const headerLines: string[] = [`🔹 דרושים: ${title}`]

  const employer = clampField(position.employerName)
  const location = clampField(position.location)
  const employment = clampField(position.employmentType)
  const hours = clampField(position.workHours)
  const salary = clampField(position.salaryRange)
  const transport = clampField(position.transportation)
  const benefits = clampField(position.benefits)

  if (employer) headerLines.push(`🏢 ${employer}`)
  if (location) headerLines.push(`📍 ${location}`)
  if (employment || hours) headerLines.push(`🕐 ${[employment, hours].filter(Boolean).join(" · ")}`)
  if (salary) headerLines.push(`💰 ${salary}`)
  if (transport) headerLines.push(`🚌 הסעה: ${transport}`)
  if (benefits) headerLines.push(`🎁 ${benefits}`)

  const sections = [headerLines.join("\n")]

  const summary = summarizeDescription(position.description)
  if (summary) sections.push(summary)

  sections.push(RECRUITER_CONTACT_LINE)

  return sections.join("\n\n").trim()
}
