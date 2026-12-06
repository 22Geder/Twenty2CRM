// פוסט גיוס לקוחות (מעסיקים שמחפשים עובדים) - נכנס לסבב הפרסום האוטומטי פעם ביום (דרישת הלקוח, 06.12.2026).
// הליבה הטהורה (ללא Prisma): התוכן, שער הטלפון, ובחירת הקבוצות בסבב. שכבת השרת ב-facebook-publish-board.ts.

import { MAX_GROUPS_PER_POST } from "./facebook-limits"
import { stripPersonalContacts, CLIENT_SALES_PHONE } from "./facebook-job-post"

// טלפון המכירות למעסיקים - שונה מטלפון המגייס (0507358667) שמופיע בפוסטים של משרות.
export const CLIENT_PHONE = CLIENT_SALES_PHONE
export const CLIENT_POST_SOURCE = "CLIENT_ACQUISITION"
export const CLIENT_POST_LABEL = "גיוס לקוחות – מעסיקים שמחפשים עובדים"
export const CLIENT_CONTACT_LINE = `📞 מחפשים עובדים? חייגו עכשיו: ${CLIENT_PHONE}`
// הפוסט יוצא פעם ביום, לא לפני השעה הזו (שעון ישראל) - כשמעסיקים כבר פעילים
export const CLIENT_POST_EARLIEST_HOUR = 9
// קבוצה לא מקבלת שוב את פוסט הלקוחות לפני שעברו כך וכך ימים - כך הסבב עובר על כל הקבוצות הגדולות
export const CLIENT_POST_GROUP_COOLDOWN_DAYS = 7

export function generateClientPostContent(): string {
  return [
    "📣 מעסיקים – מחפשים עובדים?",
    "22JOBS מגייסת עבורכם את העובדים הנכונים, מהר ובלי כאב ראש:",
    ["✅ מאגר מועמדים גדול ומתעדכן בכל הארץ", "✅ סינון, ראיונות והתאמה אישית לכל משרה", "✅ לוגיסטיקה, נהגים, מכירות, שירות, ייצור, משרדים ועוד", "✅ ליווי אישי עד שהמשרה מאוישת"].join("\n"),
    CLIENT_CONTACT_LINE,
    "#מחפשים_עובדים #גיוס_עובדים #השמה #22JOBS",
  ].join("\n\n")
}

/** שער אחרון לפני פרסום פוסט הלקוחות: מנקה מיילים/טלפונים זרים ומוודא שטלפון המכירות מופיע. */
export function ensureClientPhoneInPost(content: string): string {
  const trimmed = stripPersonalContacts(content || "")
  if (!trimmed) return generateClientPostContent()
  if (trimmed.replace(/[\s-]/g, "").includes(CLIENT_PHONE)) return trimmed
  return `${trimmed}\n\n${CLIENT_CONTACT_LINE}`
}

export type ClientPostGroupInput = { id: string; active: boolean; isJobRelated: boolean; memberCount?: number | null }

/**
 * בחירת קבוצות לפוסט הלקוחות: `limit` קבוצות הדרושים הגדולות ביותר שלא קיבלו את הפוסט לאחרונה (recentGroupIds).
 * כשכל הגדולות כבר קיבלו - משלימים מהן, כדי שהפוסט תמיד ייצא.
 */
export function selectGroupsForClientPost<T extends ClientPostGroupInput>(groups: T[], recentGroupIds: Iterable<string>, limit: number = MAX_GROUPS_PER_POST): T[] {
  const recent = new Set(recentGroupIds)
  const pool = groups.filter((g) => g.active && g.isJobRelated).sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0))
  const fresh = pool.filter((g) => !recent.has(g.id))
  return [...fresh, ...pool.filter((g) => recent.has(g.id))].slice(0, limit)
}
