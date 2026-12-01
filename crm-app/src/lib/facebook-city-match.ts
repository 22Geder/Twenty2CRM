// התאמת עיר בין קבוצת פייסבוק לבין משרה - שכבת עזר טהורה (ללא תלות ב-Prisma/שרת), בטוחה לייבוא גם ברכיבי client.
// נשען על מאגר שמות היישובים הקיים (israel-locations-complete.ts) כדי לא לשכפל מאגר ערים - אך עם לוגיקת התאמה
// עצמאית (ראה הערה למטה).

import { ALL_ISRAEL_LOCALITIES } from "./israel-locations-complete"

// יישובים בני פחות מ-3 תווים (לדוגמה שכונות באר-שבע המקוננות כאותיות בודדות: "ט", "י", "יא") אינם שמות עיר
// שמישים לזיהוי - כמעט כל טקסט עברי "מכיל" את האות "י" או "ט", מה שגרם בפועל ל-40% מהקבוצות להיתייג לעיר שגויה.
const MIN_LOCALITY_LENGTH = 3

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// מילות יחס עבריות (ב/ל/מ/ו/ה/כ/ש) נדבקות ישירות לשם העיר ללא רווח ("בחיפה", "לאשדוד", "ושברמת גן") - זו
// צורת כתיבה תקנית וקיימת, לא טעות. בלי הקלה הזו, גבול-המילה הנוקשה היה מפספס המון אזכורי ערים אמיתיים.
// עד 3 תווי-יחס נדבקים (למשל "ושב" ב"ושבחיפה") מכוסים - שרשור ארוך יותר נדיר ואינו נתמך בכוונה לשמור על דיוק.
const HEBREW_PREFIX_PARTICLES = "בלמוהכש"
const PREFIX_PATTERN = `(?:[${HEBREW_PREFIX_PARTICLES}]{0,3})`

// ממוינים מהארוך לקצר - כך ש"תל אביב יפו" ייבדק לפני "תל אביב", וההתאמה הספציפית ביותר תוחזר.
// לכל יישוב - ביטוי רגולרי עם גבולות מילה (lookaround על \p{L}/\p{N}) כדי שהעיר תזוהה רק כמילה/ביטוי שלמים
// בטקסט (למשל "דן" יזוהה רק כמילה עצמאית, לא כחלק מתוך מילה ארוכה יותר), אך עם הקלה למילות יחס נדבקות -
// נבנה פעם אחת בטעינת המודול.
const CANDIDATE_PATTERNS: Array<{ name: string; pattern: RegExp }> = ALL_ISRAEL_LOCALITIES
  .filter((name) => name.length >= MIN_LOCALITY_LENGTH)
  .sort((a, b) => b.length - a.length)
  .map((name) => ({
    name,
    pattern: new RegExp(`(?<![\\p{L}\\p{N}])${PREFIX_PATTERN}${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, "u"),
  }))

/**
 * מזהה יישוב ישראלי מוכר בתוך טקסט חופשי (שם קבוצת פייסבוק / שדה location של משרה), כביטוי עצמאי בגבולות מילה.
 * מחזיר null אם לא נמצאה התאמה ודאית - לא מנחש.
 */
export function detectIsraeliCityInText(text: string | null | undefined): string | null {
  if (!text || !text.trim()) return null
  for (const { name, pattern } of CANDIDATE_PATTERNS) {
    if (pattern.test(text)) return name
  }
  return null
}

// מילות מפתח רב-לשוניות (עברית/אנגלית/רוסית - שפות נפוצות בקבוצות פייסבוק ישראליות) שמעידות שהקבוצה היא
// קבוצת "דרושים"/גיוס, להבדיל מקבוצות מודעות כלליות/חברתיות שלא רלוונטיות לפרסום משרות.
const JOB_RELATED_KEYWORDS = [
  /דרוש/u, /עבוד/u, /משרות?/u, /גיוס/u, /מגייס/u, /קריירה/u,
  /\bjobs?\b/iu, /\bwork\b/iu, /\bhiring\b/iu, /\brecruit/iu, /\bcareer/iu, /\bvacanc/iu,
  /работ/iu, /ваканси/iu, /труд/iu, /карьер/iu,
]

/**
 * זיהוי היוריסטי (לא מושלם, שמרני ככל האפשר) האם קבוצת פייסבוק היא קבוצת דרושים/גיוס לפי שמה -
 * להבדיל מקבוצות מודעות/חברתיות/תחביב כלליות שלא רלוונטיות לפרסום משרות.
 */
export function looksLikeJobRelatedGroup(groupName: string | null | undefined): boolean {
  if (!groupName) return false
  return JOB_RELATED_KEYWORDS.some((re) => re.test(groupName))
}

export type GroupCityMatch = {
  exact: string[]
}

// הערה: בכוונה לא נעשה שימוש כאן ב-getProximateLocalities/areLocationsProximate (israel-locations-complete.ts) -
// נמצא בבדיקה ידנית שיש בהן באג קיים (לא קשור לשינוי הזה): "אתא" (כמו ב"קריית אתא") מכיל את הכינוי "תא",
// ולכן normalizeLocalityComplete ממפה אותה בטעות ל"תל אביב" ומערבב אזורים גיאוגרפית לא קשורים (לדוגמה חיפה/רמת הגולן).
// לכן ההתאמה כאן היא התאמה מדויקת של שם עיר בלבד, בדיוק כפי שהוגדר: "אם רשום בשם הקבוצה עיר - המשרה תשתייך אליה".

/**
 * מחלק רשימת קבוצות (עם city אופציונלי) להתאמה מדויקת מול עיר המשרה - רק בין קבוצות דרושים (isJobRelated),
 * כדי שקבוצות כלליות/לא-רלוונטיות לעולם לא ייבחרו אוטומטית לפרסום משרה, גם אם במקרה מוזכרת בהן אותה עיר.
 */
export function matchGroupsToCity<T extends { id: string; city: string | null; isJobRelated?: boolean }>(
  groups: T[],
  positionCity: string | null
): GroupCityMatch {
  if (!positionCity) return { exact: [] }
  const exact = groups
    .filter((group) => group.isJobRelated !== false && group.city?.toLowerCase() === positionCity.toLowerCase())
    .map((group) => group.id)
  return { exact }
}
