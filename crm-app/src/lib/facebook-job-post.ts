// יצירת תוכן פוסט לקבוצות פייסבוק מתוך משרה קיימת (Position) - פונקציה טהורה, מבוססת אך ורק על שדות
// שסופקו בפועל (ללא המצאת פרטים) - תואם לעקרון ה-grounding של enhanceFacebookPostWithGemini ב-gemini-ai.ts.
// שימוש: מסך "פוסט חדש" ממלא את התוכן אוטומטית מתוך משרה שנבחרה, ועדיין ניתן לעריכה חופשית לפני פרסום.

export type JobPostSourceFields = {
  title: string
  description?: string | null
  location?: string | null
  salaryRange?: string | null
  employmentType?: string | null
  workHours?: string | null
  benefits?: string | null
  transportation?: string | null
  contactName?: string | null
  contactEmail?: string | null
  employerName?: string | null
}

// מספר הטלפון הקבוע של המגייס/ת - חובה להופיע בכל פוסט שמתפרסם בקבוצות פייסבוק (דרישת המשתמש, 2026-12-01).
// מופיע תמיד, גם אם למשרה אין איש קשר/מייל משלה, וגם אחרי שדרוג AI (ראה ensureRecruiterPhoneInPost).
export const RECRUITER_PHONE = "0507358667"
export const RECRUITER_WHATSAPP_URL = `https://wa.me/972${RECRUITER_PHONE.slice(1)}`

// שורת הקשר הקבועה שמתווספת לכל פוסט. נשמרת כקבוע נפרד כדי שבדיקת "האם הטלפון כבר בפוסט" תהיה אחידה.
export const RECRUITER_CONTACT_LINE = `📞 לפרטים ושליחת קו"ח - התקשרו/שלחו וואטסאפ: ${RECRUITER_PHONE}\n${RECRUITER_WHATSAPP_URL}`

// מוודא שהטלפון של המגייס מופיע בתוכן - אם לא (למשל Gemini השמיט אותו בשדרוג), מוסיף את שורת הקשר הקבועה בסוף.
export function ensureRecruiterPhoneInPost(content: string): string {
  const trimmed = (content || "").trim()
  if (!trimmed) return RECRUITER_CONTACT_LINE
  const digitsOnly = trimmed.replace(/[\s-]/g, "")
  if (digitsOnly.includes(RECRUITER_PHONE) || digitsOnly.includes(`972${RECRUITER_PHONE.slice(1)}`)) return trimmed
  return `${trimmed}\n\n${RECRUITER_CONTACT_LINE}`
}

export function generateJobPostContent(position: JobPostSourceFields): string {
  const headerLines: string[] = [`🔹 דרושים: ${position.title}`]

  if (position.employerName) headerLines.push(`🏢 חברה: ${position.employerName}`)
  if (position.location) headerLines.push(`📍 מיקום: ${position.location}`)
  if (position.employmentType) headerLines.push(`🕐 היקף משרה: ${position.employmentType}`)
  if (position.workHours) headerLines.push(`⏰ שעות עבודה: ${position.workHours}`)
  if (position.salaryRange) headerLines.push(`💰 שכר: ${position.salaryRange}`)
  if (position.transportation) headerLines.push(`🚌 הסעה: ${position.transportation}`)
  if (position.benefits) headerLines.push(`🎁 הטבות: ${position.benefits}`)

  const sections = [headerLines.join("\n")]

  if (position.description?.trim()) {
    sections.push(position.description.trim())
  }

  const contactParts = [position.contactName, position.contactEmail].filter((part): part is string => Boolean(part?.trim()))
  if (contactParts.length > 0) {
    sections.push(`📩 איש/אשת קשר: ${contactParts.join(" | ")}`)
  }

  sections.push(RECRUITER_CONTACT_LINE)

  return sections.join("\n\n").trim()
}
