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
    sections.push(`📩 לפרטים ושליחת קו"ח: ${contactParts.join(" | ")}`)
  }

  return sections.join("\n\n").trim()
}
