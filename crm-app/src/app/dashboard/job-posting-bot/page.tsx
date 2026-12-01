import { redirect } from "next/navigation"

// מסך זה היה mockup תצוגה-בלבד עם קבוצות טלגרם/וואטסאפ מומצאות ("פרסום לקבוצות... לא פעיל").
// הוחלף ע"י המודול האמיתי /dashboard/facebook-groups (חיבור חשבון אמיתי, סנכרון קבוצות, תיוג עיר, פרסום בפועל).
export default function JobPostingBotRedirectPage() {
  redirect("/dashboard/facebook-groups/posts/new")
}
