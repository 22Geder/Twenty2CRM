// התאמת עיר בין קבוצת פייסבוק לבין משרה - שכבת עזר טהורה (ללא תלות ב-Prisma/שרת), בטוחה לייבוא גם ברכיבי client.
// נשען על מנוע נרמול היישובים הקיים (israel-locations-complete.ts) כדי לא לשכפל מאגר ערים.

import { ALL_ISRAEL_LOCALITIES, extractLocalityAdvanced } from "./israel-locations-complete"

// מיפוי lower-case -> שם קנוני, לאימות שהתוצאה שחולצה היא אכן יישוב מוכר (ולא טקסט חופשי שלא זוהה)
const KNOWN_LOCALITIES_BY_LOWER = new Map(ALL_ISRAEL_LOCALITIES.map((locality) => [locality.toLowerCase(), locality]))

/**
 * מזהה יישוב ישראלי מוכר בתוך טקסט חופשי (שם קבוצת פייסבוק / שדה location של משרה).
 * מחזיר null אם לא נמצאה התאמה ודאית לרשימת היישובים - לא מנחש.
 */
export function detectIsraeliCityInText(text: string | null | undefined): string | null {
  if (!text || !text.trim()) return null
  const candidate = extractLocalityAdvanced(text)
  if (!candidate) return null
  return KNOWN_LOCALITIES_BY_LOWER.get(candidate.toLowerCase().trim()) ?? null
}

export type GroupCityMatch = {
  exact: string[]
}

// הערה: בכוונה לא נעשה שימוש כאן ב-getProximateLocalities/areLocationsProximate (israel-locations-complete.ts) -
// נמצא בבדיקה ידנית שיש בהן באג קיים (לא קשור לשינוי הזה): "אתא" (כמו ב"קריית אתא") מכיל את הכינוי "תא",
// ולכן normalizeLocalityComplete ממפה אותה בטעות ל"תל אביב" ומערבב אזורים גיאוגרפית לא קשורים (לדוגמה חיפה/רמת הגולן).
// לכן ההתאמה כאן היא התאמה מדויקת של שם עיר בלבד, בדיוק כפי שהוגדר: "אם רשום בשם הקבוצה עיר - המשרה תשתייך אליה".

/**
 * מחלק רשימת קבוצות (עם city אופציונלי) להתאמה מדויקת מול עיר המשרה.
 */
export function matchGroupsToCity<T extends { id: string; city: string | null }>(
  groups: T[],
  positionCity: string | null
): GroupCityMatch {
  if (!positionCity) return { exact: [] }
  const exact = groups.filter((group) => group.city?.toLowerCase() === positionCity.toLowerCase()).map((group) => group.id)
  return { exact }
}
