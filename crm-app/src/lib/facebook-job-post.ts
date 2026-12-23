// יצירת תוכן פוסט לקבוצות פייסבוק מתוך משרה קיימת (Position) - פונקציה טהורה, מבוססת אך ורק על שדות
// שסופקו בפועל (ללא המצאת פרטים) - תואם לעקרון ה-grounding של enhanceFacebookPostWithGemini ב-gemini-ai.ts.
// שימוש: מסך "פוסט חדש" ממלא את התוכן אוטומטית מתוך משרה שנבחרה, ועדיין ניתן לעריכה חופשית לפני פרסום.
//
// כללי פרטיות (דרישת המשתמש 03.12.2026): שם/מייל של המגייסים הם פרטים אישיים ואסור שיופיעו בפוסט.
// פרטי הקשר היחידים בפוסט = טלפון/וואטסאפ המגייס הקבוע. כתובות מייל וטלפונים אחרים שמופיעים בתיאור המשרה מנוקים.
// הפוסט קצר: כותרת + פרטי משרה תמציתיים + עד MAX_DESCRIPTION_LINES שורות דרישות + קריאה לפעולה בוואטסאפ.

import { detectIsraeliCityInText } from "./facebook-city-match"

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
/** @deprecated לינקים בפוסטים (במיוחד wa.me) מזוהים כספאם ע"י פייסבוק (09.12.2026) - לא מופיעים יותר בפוסט. */
export const RECRUITER_WHATSAPP_URL = `https://wa.me/972${RECRUITER_PHONE.slice(1)}`
// טלפון המכירות למעסיקים (פוסט גיוס לקוחות - facebook-client-post.ts). שני המספרים האלה הם היחידים שמותר שיופיעו בפוסט.
export const CLIENT_SALES_PHONE = "0505229520"
const ALLOWED_PHONE_SUFFIXES = [RECRUITER_PHONE.slice(1), CLIENT_SALES_PHONE.slice(1)]

// שורת הקשר הקבועה שמתווספת לכל פוסט. בלי לינק (לינקים = טריגר ספאם בפייסבוק) - רק מספר טלפון כטקסט.
export const RECRUITER_CONTACT_LINE = `👇 מעוניינים? שלחו "מעוניין/ת" בוואטסאפ ונחזור אליכם תוך זמן קצר\n📲 ${RECRUITER_PHONE}`

export const MAX_DESCRIPTION_LINES = 5
export const MAX_DESCRIPTION_CHARS = 320
const MAX_FIELD_CHARS = 80

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const PHONE_RE = /(?:\+?972[-\s]?|0)(?:[23489]|5\d|7\d)[-\s]?\d{3}[-\s]?\d{4}/g
// לינקים בפוסטים (wa.me / טפסים / כל URL) מזוהים כספאם ע"י פייסבוק (הגדרת הלקוח 09.12.2026) - מסוננים תמיד.
const URL_RE = /(?:https?:\/\/|www\.|wa\.me\/)[^\s)\]]+/gi

/** מנקה מטקסט חופשי כתובות מייל, לינקים, וטלפונים שאינם מספרי החברה הקבועים (מגייס / מכירות) - מניעת חשיפת פרטים וספאם. */
export function stripPersonalContacts(text: string): string {
  return (text || "")
    .replace(URL_RE, "")
    .replace(EMAIL_RE, "")
    .replace(PHONE_RE, (m) => (ALLOWED_PHONE_SUFFIXES.some((suffix) => m.replace(/[\s-]/g, "").endsWith(suffix)) ? m : ""))
    .replace(/(?:^|\n)[^\n]*(?:מייל|אימייל|דוא"ל|email|e-mail)[^\n]*(?=\n|$)/gi, (line) => (line.trim() ? "" : line))
    .replace(/[ \t]*·[ \t]*(?=\n|$)/gm, "") // שארית מפריד "·" אחרי שהלינק הוסר
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function clampField(value: string | null | undefined, max: number = MAX_FIELD_CHARS): string | null {
  const v = stripPersonalContacts(value ?? "").replace(/\s+/g, " ").trim()
  if (!v) return null
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v
}

// שורות בתיאור שמשכפלות מידע שכבר מופיע בכותרת הפוסט (מיקום/שכר/שעות/כתובת/איש קשר) - מסוננות מהבולטים.
const DUPLICATE_INFO_LINE_RE = /^(?:[\p{Extended_Pictographic}\uFE0F\s]*)(?:מיקום|כתובת|שכר|שעות(?: עבודה)?|היקף(?: משרה)?|טלפון|איש קשר|ליצירת קשר|קו["״']?ח|הסעה|הסעות)\s*[:：]/u

/** שורות הדרישות מתיאור המשרה: בלי אנשי קשר, כותרות סעיף ושורות שמשכפלות את פרטי המשרה. */
export function descriptionLines(description: string | null | undefined): string[] {
  return stripPersonalContacts(description ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !DUPLICATE_INFO_LINE_RE.test(l))
    .map((l) => l.replace(/^[-•*·▪◦✔✓✅➤►▶\p{Extended_Pictographic}\uFE0F]+\s*/u, "").trim())
    .filter((l) => l && !/[:：]$/.test(l)) // מדלגים על כותרות סעיף ("דרישות:") - בפוסט קצר הן רק רעש
}

/** מקצר תיאור משרה: עד MAX_DESCRIPTION_LINES שורות לא-ריקות ועד MAX_DESCRIPTION_CHARS תווים, בלי לחתוך באמצע מילה. */
export function summarizeDescription(description: string | null | undefined): string {
  const lines = descriptionLines(description).slice(0, MAX_DESCRIPTION_LINES)
  if (lines.length === 0) return ""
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

function cityHashtag(city: string | null): string | null {
  if (!city) return null
  const tag = city.trim().replace(/\s+/g, "_")
  return tag.length <= 25 ? `#עבודה_ב${tag}` : null
}

// מוודא שהטלפון של המגייס מופיע בתוכן - אם לא (למשל Gemini השמיט אותו בשדרוג), מוסיף את שורת הקשר הקבועה בסוף.
// בנוסף מנקה כל מייל/טלפון אחר - שכבת הגנה אחרונה לפני הפרסום בפועל (גם לפוסטים ידניים/משודרגי AI).
export function withoutEmployer(text: string, name?: string | null): string {
  const clean = text.replace(/^[ \t]*🏢[^\n]*(?:\n|$)/gm, "")
  const full = name?.trim()
  if (!full) return clean
  const brand = full.replace(/(?:\s+)(?:בע["״']?מ|ltd\.?|inc\.?|llc)$/iu, "").trim()
  const pattern = [...new Set([full, brand])].filter(Boolean).map(s =>
    s.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s_]+")
  ).join("|")
  return clean.replace(new RegExp(pattern, "giu"), "חברה מגייסת")
}

export function ensureRecruiterPhoneInPost(content: string, employerName?: string | null): string {
  const trimmed = stripPersonalContacts(withoutEmployer(content || "", employerName))
  if (!trimmed) return RECRUITER_CONTACT_LINE
  const digitsOnly = trimmed.replace(/[\s-]/g, "")
  if (digitsOnly.includes(RECRUITER_PHONE) || digitsOnly.includes(`972${RECRUITER_PHONE.slice(1)}`)) return trimmed
  return `${trimmed}\n\n${RECRUITER_CONTACT_LINE}`
}

export function generateJobPostContent(position: JobPostSourceFields): string {
  const anonymous = (value?: string | null) => withoutEmployer(value ?? "", position.employerName)
  const title = clampField(anonymous(position.title)) ?? "משרה"
  const location = clampField(anonymous(position.location))
  // עיר נקייה לכותרת ולהאשטג (המיקום המלא עשוי להכיל רחוב/אזור תעשייה - נשאר רק בשורת 📍)
  const city = detectIsraeliCityInText(location) ?? (location && location.length <= 20 ? location : null)
  const employment = humanizeEmployment(clampField(anonymous(position.employmentType)))
  const hours = clampField(anonymous(position.workHours), 60)
  const salary = clampField(anonymous(position.salaryRange))
  const transport = clampField(anonymous(position.transportation))
  const benefits = clampField(anonymous(position.benefits), 120)

  // כותרת: העיר בהתחלה (זה מה שמועמד בקבוצה עירונית מחפש), אחר כך התפקיד והמעסיק
  const cleanTitle = city ? title.replace(new RegExp(`\\s*[-–·|]\\s*${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`), "") : title
  const hook = city ? `🚨 דרושים/ות ב${city} – ${cleanTitle}` : `🚨 דרושים/ות – ${cleanTitle}`
  const headerLines: string[] = [hook]

  const facts: string[] = []
  if (location) facts.push(`📍 ${location}`)
  if (employment || hours) facts.push(`🕐 ${[employment, hours].filter(Boolean).join(", ")}`)
  if (salary) facts.push(`💰 ${salary}`)
  if (transport) facts.push(`🚌 הסעה: ${transport}`)
  if (facts.length) headerLines.push(...facts)

  const sections = [headerLines.join("\n")]

  const summary = summarizeDescription(anonymous(position.description))
  if (summary) sections.push(summary)
  if (benefits) sections.push(`🎁 ${benefits}`)

  sections.push(RECRUITER_CONTACT_LINE)

  const tags = ["#דרושים", cityHashtag(city), "#22JOBS"].filter(Boolean).join(" ")
  sections.push(tags)

  return sections.join("\n\n").trim()
}
