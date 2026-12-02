// סיווג אוטומטי של קבוצת פייסבוק לתחום עיסוק לפי שמה (מכירות / נהגים / לוגיסטיקה / סיעוד...) - שכבת עזר טהורה
// (ללא Prisma), בטוחה לייבוא גם ברכיבי client. מחושב מחדש בכל סנכרון, בדיוק כמו העיר ו-isJobRelated.
// המטרה: שכל קבוצה "תשב במקום שלה" אוטומטית - לפי עיר ולפי תחום - בלי שמגייס יצטרך לסמן ידנית.

export type GroupCategoryId =
  | "SALES"
  | "DRIVERS"
  | "LOGISTICS"
  | "CAREGIVING"
  | "SECURITY"
  | "HITECH"
  | "CUSTOMER_SERVICE"
  | "HOSPITALITY"
  | "CONSTRUCTION"
  | "CLEANING"
  | "EDUCATION"
  | "OFFICE"
  | "STUDENTS"
  | "GENERAL"

export type GroupCategory = { id: GroupCategoryId; label: string; patterns: RegExp[] }

// הסדר קובע עדיפות: הקטגוריה הראשונה שתואמת מנצחת. ספציפי לפני כללי (לדוגמה "נהגים" לפני "לוגיסטיקה").
export const GROUP_CATEGORIES: GroupCategory[] = [
  { id: "SALES", label: "אנשי מכירות", patterns: [/מכירות/u, /מוכרנ/u, /טלמרקטינג/u, /נציגי? מכירה/u, /\bsales\b/iu, /продаж/iu] },
  { id: "DRIVERS", label: "נהגים והובלה", patterns: [/נהג/u, /הובל/u, /שליח/u, /משלוח/u, /רישיון/u, /\bdrivers?\b/iu, /\bdelivery\b/iu, /водител/iu] },
  { id: "LOGISTICS", label: "לוגיסטיקה ומחסן", patterns: [/לוגיסט/u, /מחסן/u, /מחסנא/u, /מלגז/u, /מלקט/u, /ליקוט/u, /אריז/u, /תעשי/u, /ייצור/u, /מפעל/u, /\blogistics?\b/iu, /\bwarehouse\b/iu, /склад/iu] },
  { id: "CAREGIVING", label: "סיעוד ובריאות", patterns: [/סיעוד/u, /מטפל/u, /מטפלת/u, /בריאות/u, /רפוא/u, /אחיות/u, /אח\/ות/u, /\bcaregiv/iu, /\bnurs/iu, /сиделк/iu, /медиц/iu] },
  { id: "SECURITY", label: "אבטחה ושמירה", patterns: [/אבטח/u, /מאבטח/u, /שמיר/u, /שומר/u, /\bsecurity\b/iu, /\bguard/iu, /охран/iu] },
  { id: "HITECH", label: "הייטק ופיתוח", patterns: [/הייטק/u, /היי-טק/u, /פיתוח/u, /מתכנת/u, /תוכנה/u, /\bhi-?tech\b/iu, /\bdevelop/iu, /\bsoftware\b/iu, /\bqa\b/iu, /\bit\b/u] },
  { id: "CUSTOMER_SERVICE", label: "שירות לקוחות ומוקדים", patterns: [/שירות לקוחות/u, /מוקד/u, /מוקדנ/u, /נציגי? שירות/u, /\bcall ?center\b/iu, /\bcustomer/iu] },
  { id: "HOSPITALITY", label: "מסעדנות ואירוח", patterns: [/מסעד/u, /מלצר/u, /טבח/u, /ברמנ/u, /מלונא/u, /בתי קפה/u, /קייטרינג/u, /\brestaurant/iu, /\bhotel/iu, /\bchef/iu, /официант/iu] },
  { id: "CONSTRUCTION", label: "בנייה ושיפוצים", patterns: [/בניי?ה/u, /בנין/u, /שיפוצ/u, /חשמלא/u, /אינסטלט/u, /ריתוך/u, /\bconstruction/iu, /строит/iu] },
  { id: "CLEANING", label: "ניקיון ואחזקה", patterns: [/ניקיון/u, /נקיון/u, /אחזק/u, /תחזוק/u, /\bcleaning\b/iu, /уборк/iu] },
  { id: "EDUCATION", label: "חינוך והוראה", patterns: [/חינוך/u, /הוראה/u, /מורים/u, /מורות/u, /גננ/u, /סייע/u, /\bteach/iu, /\beducation/iu] },
  { id: "OFFICE", label: "משרד ואדמיניסטרציה", patterns: [/משרד/u, /מזכיר/u, /אדמיניסטר/u, /פקיד/u, /הנהלת חשבונות/u, /\boffice\b/iu, /\badmin/iu] },
  { id: "STUDENTS", label: "סטודנטים ונוער", patterns: [/סטודנט/u, /נוער/u, /צעירים/u, /אחרי צבא/u, /משוחררים/u, /\bstudents?\b/iu] },
]

export const GENERAL_CATEGORY: GroupCategory = { id: "GENERAL", label: "דרושים כללי", patterns: [] }

export const GROUP_CATEGORY_LABEL: Record<GroupCategoryId, string> = Object.fromEntries(
  [...GROUP_CATEGORIES, GENERAL_CATEGORY].map((c) => [c.id, c.label])
) as Record<GroupCategoryId, string>

/**
 * מזהה תחום עיסוק משם קבוצה/כותרת משרה. מחזיר "GENERAL" כשלא זוהה תחום ספציפי - לא מנחש.
 */
export function detectGroupCategory(text: string | null | undefined): GroupCategoryId {
  if (!text || !text.trim()) return "GENERAL"
  for (const category of GROUP_CATEGORIES) {
    if (category.patterns.some((re) => re.test(text))) return category.id
  }
  return "GENERAL"
}

export function categoryLabel(id: string | null | undefined): string {
  return GROUP_CATEGORY_LABEL[(id as GroupCategoryId) ?? "GENERAL"] ?? GENERAL_CATEGORY.label
}
