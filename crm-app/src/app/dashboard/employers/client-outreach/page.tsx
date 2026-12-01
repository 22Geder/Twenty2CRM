import { redirect } from "next/navigation"

// המסך פוצל לדפים נפרדים תחת "שיווק וגיוס לקוחות". הכתובת הישנה נשארת כדי שקישורים קיימים לא יישברו.
export default function LegacyClientOutreachPage() {
  redirect("/dashboard/client-outreach")
}