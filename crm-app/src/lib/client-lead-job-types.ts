/**
 * נירמול ואיחוד של שמות תחומים בקובצי לידים (מאנגלית ומנוסחים שונים) לקטגוריות
 * ברורות בעברית, כדי שהסינון בטבלת הלידים יהיה קצר, אחיד ונוח.
 */

const JOB_TYPE_RULES: Array<[RegExp, string]> = [
  [/automotive|רכב|מוסך|טויוטה|צמיג|מכונאות/i, 'רכב ותחבורה'],
  [/transportation|trucking|railroad|נהג|הובלה|משאית/i, 'רכב ותחבורה'],
  [/logistics|supply chain|לוגיסטיקה|שילוח|מחסן|מחסנ|אספקה|ספנות|מטענים/i, 'לוגיסטיקה ושילוח'],
  [/information technology|software|computer|internet|cyber|הייטק|טכנולוגי|תוכנה|מחשבים/i, 'הייטק וטכנולוגיה'],
  [/machinery|manufacturing|industrial|תעשייה|ייצור|מפעל|מתכת|פלסטיק|מזון והנדסה/i, 'תעשייה וייצור'],
  [/מכירות|sales|שיווק|marketing|retail|קמעונאות|אופנה|סופרמרקט|מזון/i, 'מכירות וקמעונאות'],
  [/מסעדנות|restaurant|food|מלונאות|תיירות|hospitality|אירוח|קייטרינג|פנאי וקולנוע/i, 'מסעדנות ואירוח'],
  [/בנייה|נדל|תשתיות|הנדסה|construction|real estate|architecture|יזמות/i, 'בנייה ונדל״ן'],
  [/financial|accounting|investment|banking|insurance|בנקאות|ביטוח|פיננס|ראיית חשבון|כלכלה/i, 'פיננסים וביטוח'],
  [/שירות לקוחות|customer service|מוקד|call center|תמיכה/i, 'שירות לקוחות'],
  [/אבטחה|שמירה|security|מיגון/i, 'אבטחה ושמירה'],
  [/אחזקה|טכנא|חשמל|מיזוג|maintenance|facilities/i, 'אחזקה וטכנאים'],
  [/human resources|staffing|recruiting|משאבי אנוש|גיוס|אדמיניסטרציה|מזכירות/i, 'משאבי אנוש ואדמיניסטרציה'],
  [/health|medical|pharma|רפואה|בריאות|סיעוד|תרופות/i, 'בריאות ופארמה'],
]

export function normalizeLeadJobType(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null

  for (const [pattern, category] of JOB_TYPE_RULES) {
    if (pattern.test(value)) return category
  }

  return value.slice(0, 100)
}
