/**
 * 🧠 מנוע מודיעין CRM חכם לקמפיינים ממומנים ב-Meta (22JOBS)
 *
 * מחבר באופן ישיר וקריאה-בלבד את מנועי הליבה הקיימים של TWENTY2CRM:
 * - job-search.ts (parseJobQuery, matchesPosition, scoreSearch, normalizeHe, tokenize)
 * - matching-text.ts (MATCHING_CONCEPTS, extractMatchingConcepts, getMatchingConcept)
 * - matching-location.ts (describePositionGeography — ערי אתר + ערי איסוף הסעות + ארצי/מרחוק)
 * - israel-distance.ts (getDistanceKm — מרחק אווירי מדויק בק"מ בין ~130 יישובים ואזורי תעשייה)
 * - israeli-cities.ts + israel-locations-complete.ts (חילוץ ונרמול יישובים)
 *
 * עקרונות ברזל:
 * 1. משרות פעילות ופתוחות בלבד (active === true && closedAt === null).
 * 2. זיהוי אוטומטי רב-שכבתי של תחום/תפקיד (למשל "כל המחסנאים", "כל המכירות", "כל השירות").
 * 3. זיהוי אוטומטי איפה כל משרה נמצאת בארץ (כולל מושבים, פארקי תעשייה וערי איסוף הסעות).
 * 4. קיבוץ גאוגרפי חכם לאשכולות קמפיין ברדיוס 15 ק"מ סביב ערי מרכז אוכלוסייה ב-Meta (חוק 60K+).
 * 5. סינון שמות מעסיקים/לקוחות אוטומטי (כלל מיתוג 10 — רק 22JOBS מוצג החוצה).
 */

import { prisma } from './prisma'
import { extractCities } from './israeli-cities'
import { normalizeLocalityComplete } from './israel-locations-complete'
import { getDistanceKm } from './israel-distance'
import { describePositionGeography } from './matching-location'
import {
  extractMatchingConcepts,
  getMatchingConcept,
  MATCHING_CONCEPTS,
} from './matching-text'
import {
  matchesPosition,
  normalizeHe,
  parseJobQuery,
  scoreSearch,
  tokenize,
  type PositionSearchFields,
} from './job-search'

export type CampaignMetaRolePackKey =
  | 'warehouse_forklift_logistics'
  | 'sales_telemarketing'
  | 'tech_support_call_center'
  | 'backoffice_dispatch_admin'
  | 'drivers_distribution'
  | 'port_lashing_industrial'

export type CrmCampaignDomainKey =
  | 'warehouse_logistics'
  | 'sales'
  | 'customer_service'
  | 'drivers_distribution'
  | 'admin_backoffice_finance'
  | 'banking'
  | 'automotive_technical'
  | 'production_port_industrial'
  | 'retail_cashier'
  | 'general'

export type IsraeliMacroRegion =
  | 'דרום ונגב'
  | 'שפלה ודרום-מרכז'
  | 'גוש דן והמרכז'
  | 'שרון'
  | 'ירושלים ובית שמש'
  | 'חיפה והקריות'
  | 'צפון'
  | 'שומרון'
  | 'ארצי / מרחוק'
  | 'לא מזוהה'

export interface CampaignDomainDefinition {
  key: CrmCampaignDomainKey
  labelHe: string
  unifiedPostTitleHe: string
  recommendedRolePack: CampaignMetaRolePackKey
  conceptFamilies: readonly string[]
  conceptIds: readonly string[]
  queryAliases: readonly string[]
  strongStems: readonly string[]
}

export const CRM_CAMPAIGN_DOMAINS: readonly CampaignDomainDefinition[] = [
  {
    key: 'warehouse_logistics',
    labelHe: 'מחסן, ליקוט, מלגזנים ולוגיסטיקה',
    unifiedPostTitleHe: 'עובדי מחסן, ליקוט ומלגזנים',
    recommendedRolePack: 'warehouse_forklift_logistics',
    conceptFamilies: ['logistics'],
    conceptIds: [
      'warehouse',
      'picking',
      'goods_receiving',
      'inventory_controller',
      'warehouse_manager',
      'forklift_operation',
      'wms_operator',
      'reach_truck',
      'turret_truck',
      'clamp_truck',
    ],
    queryAliases: [
      'מחסנאי',
      'מחסנאים',
      'מחסנאית',
      'מחסנאות',
      'מחסן',
      'מחסנים',
      'עובדי מחסן',
      'מלגזן',
      'מלגזנים',
      'מלגזה',
      'היגש',
      'מלקט',
      'מלקטים',
      'ליקוט',
      'לוגיסטיקה',
      'מרלוג',
      'מרלו״ג',
      'קולט סחורה',
      'בקר מלאי',
    ],
    strongStems: [
      'מחסנ',
      'מחסנאי',
      'מלגז',
      'מלקט',
      'ליקוט',
      'מרלוג',
      'לוגיסט',
      'קליטת סחורה',
      'בקר מלאי',
      'היגש',
      'צריח',
    ],
  },
  {
    key: 'sales',
    labelHe: 'מכירות, אולמות תצוגה וטלמרקטינג',
    unifiedPostTitleHe: 'נציגי ואנשי מכירות',
    recommendedRolePack: 'sales_telemarketing',
    conceptFamilies: ['sales', 'insurance'],
    conceptIds: [
      'sales',
      'field_sales',
      'telesales',
      'auto_sales',
      'sales_manager',
      'account_manager',
      'vehicle_delivery',
      'product_specialist',
      'showroom_host',
      'insurance_agent',
    ],
    queryAliases: [
      'מכירות',
      'מכירה',
      'אנשי מכירות',
      'איש מכירות',
      'אשת מכירות',
      'נציג מכירות',
      'נציגי מכירות',
      'יועץ מכירות',
      'יועצי מכירות',
      'טלמרקטינג',
      'טלסיילס',
      'מכירות רכב',
      'אולם תצוגה',
      'סוכן מכירות',
      'סוכני שטח',
      'מסירות רכב',
    ],
    strongStems: [
      'מכירות',
      'מכירה',
      'טלמרקטינג',
      'טלסיילס',
      'טלמיטינג',
      'אולמ תצוגה',
      'מסירות רכב',
      'מוסר רכבימ',
    ],
  },
  {
    key: 'customer_service',
    labelHe: 'שירות לקוחות, מוקדים ותמיכה טכנית',
    unifiedPostTitleHe: 'נציגי שירות לקוחות ומוקדים',
    recommendedRolePack: 'tech_support_call_center',
    conceptFamilies: ['customer_service'],
    conceptIds: [
      'customer_service',
      'rental_agent',
      'technical_support',
      'service_coordinator',
      'it_support',
    ],
    queryAliases: [
      'שירות',
      'שרות',
      'שירות לקוחות',
      'נציגי שירות',
      'נציג שירות',
      'נציגת שירות',
      'מוקד',
      'מוקדים',
      'מוקדן',
      'מוקדנים',
      'תמיכה טכנית',
      'נציגי תמיכה',
      'הלפ דסק',
      'דיילי השכרה',
      'נציג השכרה',
      'מתאם שירות',
    ],
    strongStems: [
      'שירות לקוחות',
      'נציג שירות',
      'נציגת שירות',
      'נציגי שירות',
      'מוקדנ',
      'מוקד שירות',
      'תמיכה טכנית',
      'מוקד טכני',
      'השכרת רכב',
      'דייל השכרה',
      'מתאמ שירות',
      'פניות הציבור',
    ],
  },
  {
    key: 'drivers_distribution',
    labelHe: 'נהגים, חלוקה, הפצה ושליחויות',
    unifiedPostTitleHe: 'נהגי חלוקה, הפצה ומשאיות',
    recommendedRolePack: 'drivers_distribution',
    conceptFamilies: ['driving', 'transportation'],
    conceptIds: ['driver', 'dispatcher'],
    queryAliases: [
      'נהג',
      'נהגים',
      'נהגת',
      'נהגי חלוקה',
      'נהג חלוקה',
      'נהג הפצה',
      'נהג משאית',
      'מעל 12 טון',
      'עד 12 טון',
      'עד 15 טון',
      'סמיטריילר',
      'שליח',
      'שליחים',
      'בלדר',
      'שינוע רכבים',
      'נהג שינוע',
    ],
    strongStems: [
      'נהג',
      'נהגת',
      'נהגימ',
      'שליח',
      'בלדר',
      'נהג חלוקה',
      'נהג הפצה',
      'שינוע רכב',
      'משאית',
    ],
  },
  {
    key: 'admin_backoffice_finance',
    labelHe: 'בק-אופיס, אדמיניסטרציה, סדרנות, רכש וכספים',
    unifiedPostTitleHe: 'בק-אופיס, אדמיניסטרציה ותפעול',
    recommendedRolePack: 'backoffice_dispatch_admin',
    conceptFamilies: ['administration', 'operations', 'procurement', 'finance', 'human_resources'],
    conceptIds: [
      'back_office',
      'administration',
      'reception',
      'operations',
      'trade_coordinator',
      'logistics_coordinator',
      'dispatcher',
      'procurement',
      'bookkeeper',
      'collections',
      'accountant',
      'payroll',
    ],
    queryAliases: [
      'בק אופיס',
      'בק-אופיס',
      'אדמיניסטרציה',
      'אדמין',
      'פקיד',
      'פקידה',
      'פקידות',
      'מזכירה',
      'מזכירות',
      'קבלה',
      'תפעול',
      'רכז תפעול',
      'מתאמת סחר',
      'רכזת הזמנות',
      'סדרן',
      'רכש',
      'הנהלת חשבונות',
      'גבייה',
      'חשבת שכר',
    ],
    strongStems: [
      'בק אופיס',
      'אדמיניסטרצ',
      'מזכיר',
      'פקיד',
      'קבלה',
      'רכז תפעול',
      'רכזת תפעול',
      'מתאמ סחר',
      'הנהלת חשבונות',
      'חשבות שכר',
      'גבייה',
      'קניינ',
    ],
  },
  {
    key: 'banking',
    labelHe: 'בנקאות, טלרים ומשכנתאות',
    unifiedPostTitleHe: 'בנקאים, טלרים ויועצים פיננסיים',
    recommendedRolePack: 'backoffice_dispatch_admin',
    conceptFamilies: ['banking'],
    conceptIds: ['banker', 'teller', 'mortgages'],
    queryAliases: ['בנק', 'בנקאי', 'בנקאים', 'בנקאות', 'טלר', 'טלרים', 'טלרית', 'משכנתאות'],
    strongStems: ['בנקאי', 'בנקאית', 'בנקאות', 'טלר', 'משכנתא'],
  },
  {
    key: 'automotive_technical',
    labelHe: 'מוסכים, מכונאות, חשמלאות רכב, טכנאים ואחזקה',
    unifiedPostTitleHe: 'מכונאים, יועצי שירות במוסך וטכנאים',
    recommendedRolePack: 'port_lashing_industrial',
    conceptFamilies: ['automotive_service', 'maintenance', 'electrical'],
    conceptIds: [
      'mechanic',
      'auto_electrician',
      'auto_diagnostics',
      'auto_service_advisor',
      'tire_technician',
      'auto_installer',
      'body_shop',
      'maintenance',
      'field_technician',
      'electrician',
    ],
    queryAliases: [
      'מוסך',
      'מוסכים',
      'מכונאי',
      'מכונאים',
      'מכונאות',
      'חשמלאי רכב',
      'דיאגנוסטיקה',
      'בוחן רכב',
      'יועץ שירות במוסך',
      'צמיגאי',
      'מתקין',
      'פחח',
      'טכנאי',
      'טכנאים',
      'טכנאי שטח',
      'אחזקה',
      'חשמלאי',
    ],
    strongStems: [
      'מכונאי',
      'מוסכ',
      'צמיגאי',
      'פחח',
      'דיאגנוסט',
      'טכנאי',
      'אחזקה',
      'חשמלאי',
    ],
  },
  {
    key: 'production_port_industrial',
    labelHe: 'ייצור, תעשייה, מפעלים, אריזה ועבודת נמל',
    unifiedPostTitleHe: 'עובדי ייצור, מפעילים ועבודת נמל',
    recommendedRolePack: 'port_lashing_industrial',
    conceptFamilies: ['production', 'port', 'metalwork', 'engineering'],
    conceptIds: [
      'production',
      'machine_operator',
      'assembler',
      'packer',
      'quality_control',
      'port_work',
      'metalwork',
    ],
    queryAliases: [
      'ייצור',
      'יצור',
      'עובדי ייצור',
      'עובד ייצור',
      'מפעל',
      'מפעיל מכונה',
      'מפעילים',
      'אריזה',
      'הרכבה',
      'בקרת איכות',
      'נמל',
      'סוור',
      'לאשינג',
      'לשינג',
      'מסגר',
      'רתך',
    ],
    strongStems: [
      'עובד ייצור',
      'עובד יצור',
      'מפעיל מכונ',
      'לאשינג',
      'לשינג',
      'סוור',
      'בקרת איכות',
      'מסגר',
      'רתכ',
      'עובד אריזה',
    ],
  },
  {
    key: 'retail_cashier',
    labelHe: 'קמעונאות, קופאים, מוכרנים וניהול סניף',
    unifiedPostTitleHe: 'קופאים, מוכרנים וצוות סניף',
    recommendedRolePack: 'sales_telemarketing',
    conceptFamilies: ['retail'],
    conceptIds: [
      'cashier',
      'sales_clerk',
      'online_orders',
      'store_manager',
      'deputy_store_manager',
      'cashier_supervisor',
    ],
    queryAliases: [
      'קופאי',
      'קופאית',
      'קופאים',
      'קופאיות',
      'קופה',
      'מוכרן',
      'מוכרנים',
      'חנות',
      'סופרמרקט',
      'קמעונאות',
      'מנהל סניף',
      'מלקט אונליין',
    ],
    strongStems: ['קופאי', 'מוכרנ', 'מנהל סניפ', 'סגנ מנהל סניפ', 'הזמנות אונליינ'],
  },
]

const DOMAIN_BY_KEY = new Map<CrmCampaignDomainKey, CampaignDomainDefinition>(
  CRM_CAMPAIGN_DOMAINS.map((d) => [d.key, d])
)

/**
 * קובע טווח גילאים מותאם ומדויק לפי סוג המשרה / תחום / rolePack ב-Meta.
 * מונע מצב שבו משרת מחסן, מכירות או שירות עולה עם ברירת מחדל גנרית של 20–65.
 */
export function resolveRecommendedAgeRangeForRole(input: {
  domainKey?: CrmCampaignDomainKey | null
  rolePack?: CampaignMetaRolePackKey | string | null
  title?: string | null
  description?: string | null
}): { ageMin: number; ageMax: number; reasonHe: string } {
  const combinedText = normalizeHe(`${input.title || ''} ${input.description || ''}`)

  // התאמות עדינות לפי תוכן הכותרת/משרה
  if (
    combinedText.includes('מעל 12 טונ') ||
    combinedText.includes('סמיטריילר') ||
    combinedText.includes('רישיונ c') ||
    combinedText.includes('רישיונ e') ||
    combinedText.includes('משאית כבדה')
  ) {
    return { ageMin: 23, ageMax: 55, reasonHe: 'מותאם לנהגי משאיות כבדות / מעל 12 טון' }
  }
  if (
    combinedText.includes('מנהל מחסנ') ||
    combinedText.includes('מנהל סניפ') ||
    combinedText.includes('מנהל מכירות') ||
    combinedText.includes('מנהל תפעול') ||
    combinedText.includes('ראש צוות')
  ) {
    return { ageMin: 24, ageMax: 55, reasonHe: 'מותאם לתפקידי ניהול וראשות צוות' }
  }
  if (combinedText.includes('קורס') || combinedText.includes('תמיכה טכנית') || combinedText.includes('מוקד')) {
    return { ageMin: 20, ageMax: 45, reasonHe: 'מותאם למוקדי שירות, תמיכה טכנית וקורסי הכשרה' }
  }

  const dom = input.domainKey || null
  const pack = String(input.rolePack || '')

  if (dom === 'warehouse_logistics' || pack === 'warehouse_forklift_logistics') {
    return { ageMin: 21, ageMax: 50, reasonHe: 'מותאם לעובדי מחסן, ליקוט ומלגזנים' }
  }
  if (dom === 'production_port_industrial' || pack === 'port_lashing_industrial') {
    return { ageMin: 21, ageMax: 48, reasonHe: 'מותאם לעבודת נמל, ייצור ותעשייה' }
  }
  if (dom === 'automotive_technical') {
    return { ageMin: 21, ageMax: 52, reasonHe: 'מותאם למוסכים, מכונאות וטכנאים' }
  }
  if (dom === 'drivers_distribution' || pack === 'drivers_distribution') {
    return { ageMin: 22, ageMax: 55, reasonHe: 'מותאם לנהגי חלוקה, הפצה ומשאיות' }
  }
  if (dom === 'sales' || dom === 'retail_cashier' || pack === 'sales_telemarketing') {
    return { ageMin: 21, ageMax: 45, reasonHe: 'מותאם למכירות, אולמות תצוגה וקמעונאות' }
  }
  if (dom === 'customer_service' || pack === 'tech_support_call_center') {
    return { ageMin: 20, ageMax: 45, reasonHe: 'מותאם לשירות לקוחות, מוקדים ותמיכה' }
  }
  if (dom === 'banking' || dom === 'admin_backoffice_finance' || pack === 'backoffice_dispatch_admin') {
    return { ageMin: 22, ageMax: 55, reasonHe: 'מותאם לבק-אופיס, אדמיניסטרציה, בנקאות וכספים' }
  }

  return { ageMin: 21, ageMax: 55, reasonHe: 'טווח גילאים מותאם לגיוס כללי' }
}

/**
 * ערי עוגן מרכזיות ב-Meta (ערי אוכלוסייה גדולות המבטיחות חציית רף 60K+ ברדיוס 15 ק"מ).
 * יישובים קטנים ואזורי תעשייה (כמו בני דרום, פארק ראם, אירפורט סיטי, אלון הגליל)
 * משויכים אוטומטית לעיר העוגן הקרובה ביותר אם הם בתוך 15 ק"מ ממנה.
 */
const MAJOR_META_HUB_CITIES: readonly string[] = [
  'תל אביב',
  'ראשון לציון',
  'פתח תקווה',
  'אשדוד',
  'נתניה',
  'באר שבע',
  'חיפה',
  'ירושלים',
  'חולון',
  'בני ברק',
  'רמת גן',
  'אשקלון',
  'רחובות',
  'בת ים',
  'בית שמש',
  'כפר סבא',
  'הרצליה',
  'חדרה',
  'מודיעין',
  'לוד',
  'רמלה',
  'רעננה',
  'קריית גת',
  'קריית אתא',
  'ראש העין',
  'עפולה',
  'יבנה',
  'עכו',
  'נהריה',
  'כרמיאל',
  'טבריה',
  'אבן יהודה',
  'אילת',
]

const INDUSTRIAL_AND_SETTLEMENT_TO_CITY: Record<string, string> = {
  'בני דרום': 'אשדוד',
  '601': 'אשדוד',
  'ספץ': 'אשדוד',
  'עד הלום': 'אשדוד',
  'ניר גלים': 'אשדוד',
  'גן יבנה': 'אשדוד',
  'פארק ראם': 'קריית מלאכי',
  'בני עיש': 'קריית מלאכי',
  'בני עי"ש': 'קריית מלאכי',
  'באר טוביה': 'קריית מלאכי',
  'כנות': 'גדרה',
  'חפץ חיים': 'גדרה',
  'מבקיעים': 'אשקלון',
  'בילו': 'רחובות',
  'צומת בילו': 'רחובות',
  'מרכז בילו': 'רחובות',
  'קריית עקרון': 'רחובות',
  'קרית עקרון': 'רחובות',
  'אירפורט סיטי': 'לוד',
  'קרית שדה התעופה': 'לוד',
  'נתבג': 'לוד',
  'נתב"ג': 'לוד',
  'סינרמה': 'לוד',
  'כפר חבד': 'לוד',
  'כפר חב"ד': 'לוד',
  'צריפין': 'ראשון לציון',
  'מעוין שורק': 'ראשון לציון',
  'שילת': 'מודיעין',
  'פארק מודיעין': 'מודיעין',
  'גלילות': 'הרצליה',
  'שפיים': 'הרצליה',
  'עמק חפר': 'נתניה',
  'פארק תעשיות עמק חפר': 'נתניה',
  'עין שמר': 'חדרה',
  'קיסריה': 'חדרה',
  'פארק קיסריה': 'חדרה',
  'ברקן': 'אריאל',
  'אלון הגליל': 'קריית אתא',
  'רגבה': 'נהריה',
  'ציפורית': 'נוף הגליל',
  'תרדיון': 'כרמיאל',
  'נאות חובב': 'באר שבע',
  'עמק שרה': 'באר שבע',
}

const REGION_BY_CITY: Record<string, IsraeliMacroRegion> = {
  // דרום ונגב
  'אשקלון': 'דרום ונגב',
  'קריית גת': 'דרום ונגב',
  'שדרות': 'דרום ונגב',
  'נתיבות': 'דרום ונגב',
  'אופקים': 'דרום ונגב',
  'באר שבע': 'דרום ונגב',
  'דימונה': 'דרום ונגב',
  'ערד': 'דרום ונגב',
  'ירוחם': 'דרום ונגב',
  'מצפה רמון': 'דרום ונגב',
  'אילת': 'דרום ונגב',
  'רהט': 'דרום ונגב',
  'עומר': 'דרום ונגב',
  'להבים': 'דרום ונגב',
  'מיתר': 'דרום ונגב',

  // שפלה ודרום-מרכז
  'אשדוד': 'שפלה ודרום-מרכז',
  'בני דרום': 'שפלה ודרום-מרכז',
  'גן יבנה': 'שפלה ודרום-מרכז',
  'יבנה': 'שפלה ודרום-מרכז',
  'גדרה': 'שפלה ודרום-מרכז',
  'כנות': 'שפלה ודרום-מרכז',
  'חפץ חיים': 'שפלה ודרום-מרכז',
  'קריית מלאכי': 'שפלה ודרום-מרכז',
  'באר טוביה': 'שפלה ודרום-מרכז',
  'פארק ראם': 'שפלה ודרום-מרכז',
  'רחובות': 'שפלה ודרום-מרכז',
  'נס ציונה': 'שפלה ודרום-מרכז',
  'קריית עקרון': 'שפלה ודרום-מרכז',
  'מזכרת בתיה': 'שפלה ודרום-מרכז',
  'צומת בילו': 'שפלה ודרום-מרכז',
  'בילו': 'שפלה ודרום-מרכז',
  'לוד': 'שפלה ודרום-מרכז',
  'רמלה': 'שפלה ודרום-מרכז',
  'באר יעקב': 'שפלה ודרום-מרכז',
  'אירפורט סיטי': 'שפלה ודרום-מרכז',
  'שוהם': 'שפלה ודרום-מרכז',
  'מודיעין': 'שפלה ודרום-מרכז',
  'שילת': 'שפלה ודרום-מרכז',

  // גוש דן והמרכז
  'תל אביב': 'גוש דן והמרכז',
  'רמת גן': 'גוש דן והמרכז',
  'גבעתיים': 'גוש דן והמרכז',
  'בני ברק': 'גוש דן והמרכז',
  'חולון': 'גוש דן והמרכז',
  'בת ים': 'גוש דן והמרכז',
  'ראשון לציון': 'גוש דן והמרכז',
  'צריפין': 'גוש דן והמרכז',
  'אזור': 'גוש דן והמרכז',
  'אור יהודה': 'גוש דן והמרכז',
  'יהוד': 'גוש דן והמרכז',
  'קריית אונו': 'גוש דן והמרכז',
  'גבעת שמואל': 'גוש דן והמרכז',
  'גני תקווה': 'גוש דן והמרכז',
  'פתח תקווה': 'גוש דן והמרכז',
  'ראש העין': 'גוש דן והמרכז',
  'אלעד': 'גוש דן והמרכז',
  'כפר קאסם': 'גוש דן והמרכז',

  // שרון
  'הרצליה': 'שרון',
  'רמת השרון': 'שרון',
  'רעננה': 'שרון',
  'כפר סבא': 'שרון',
  'הוד השרון': 'שרון',
  'נתניה': 'שרון',
  'אבן יהודה': 'שרון',
  'קדימה צורן': 'שרון',
  'כפר יונה': 'שרון',
  'עמק חפר': 'שרון',
  'תל מונד': 'שרון',
  'טירה': 'שרון',
  'טייבה': 'שרון',
  'חדרה': 'שרון',
  'אור עקיבא': 'שרון',
  'קיסריה': 'שרון',
  'פרדס חנה': 'שרון',
  'פרדס חנה כרכור': 'שרון',
  'בנימינה': 'שרון',
  'זכרון יעקב': 'שרון',
  'חריש': 'שרון',

  // ירושלים ובית שמש
  'ירושלים': 'ירושלים ובית שמש',
  'בית שמש': 'ירושלים ובית שמש',
  'מעלה אדומים': 'ירושלים ובית שמש',
  'מבשרת ציון': 'ירושלים ובית שמש',
  'ביתר עילית': 'ירושלים ובית שמש',
  'גבעת זאב': 'ירושלים ובית שמש',

  // חיפה והקריות
  'חיפה': 'חיפה והקריות',
  'טירת כרמל': 'חיפה והקריות',
  'נשר': 'חיפה והקריות',
  'קריית אתא': 'חיפה והקריות',
  'קריית ביאליק': 'חיפה והקריות',
  'קריית מוצקין': 'חיפה והקריות',
  'קריית ים': 'חיפה והקריות',
  'קריות': 'חיפה והקריות',
  'רכסים': 'חיפה והקריות',
  'עתלית': 'חיפה והקריות',

  // צפון
  'עכו': 'צפון',
  'נהריה': 'צפון',
  'מעלות תרשיחא': 'צפון',
  'כרמיאל': 'צפון',
  'שלומי': 'צפון',
  'עפולה': 'צפון',
  'נצרת': 'צפון',
  'נוף הגליל': 'צפון',
  'מגדל העמק': 'צפון',
  'יוקנעם': 'צפון',
  'יוקנעם עילית': 'צפון',
  'יקנעם': 'צפון',
  'אלון הגליל': 'צפון',
  'טבריה': 'צפון',
  'צפת': 'צפון',
  'קריית שמונה': 'צפון',
  'חצור הגלילית': 'צפון',
  'ראש פינה': 'צפון',
  'בית שאן': 'צפון',
  'שפרעם': 'צפון',
  'טמרה': 'צפון',

  // שומרון
  'אריאל': 'שומרון',
  'ברקן': 'שומרון',
  'קרני שומרון': 'שומרון',
  'אלקנה': 'שומרון',
}

const REGION_QUERY_SYNONYMS: Array<{ region: IsraeliMacroRegion; terms: readonly string[] }> = [
  { region: 'דרום ונגב', terms: ['דרום', 'הדרום', 'בדרום', 'נגב', 'בנגב'] },
  { region: 'שפלה ודרום-מרכז', terms: ['שפלה', 'השפלה', 'בשפלה'] },
  { region: 'גוש דן והמרכז', terms: ['מרכז', 'המרכז', 'במרכז', 'גוש דן', 'בגוש דן'] },
  { region: 'שרון', terms: ['שרון', 'השרון', 'בשרון'] },
  { region: 'ירושלים ובית שמש', terms: ['אזור ירושלים', 'פרוזדור ירושלים'] },
  { region: 'חיפה והקריות', terms: ['קריות', 'הקריות', 'בקריות', 'מפרץ חיפה'] },
  { region: 'צפון', terms: ['צפון', 'הצפון', 'בצפון', 'גליל', 'בגליל', 'עמקים'] },
  { region: 'שומרון', terms: ['שומרון', 'בשומרון'] },
]

export interface RawCrmPositionInput {
  id: string
  title: string
  description?: string | null
  requirements?: string | null
  location?: string | null
  keywords?: string | null
  salaryRange?: string | null
  employmentType?: string | null
  workHours?: string | null
  benefits?: string | null
  transportation?: string | null
  openings?: number | null
  priority?: number | null
  aiProfile?: string | null
  ruTitle?: string | null
  ruDescription?: string | null
  active: boolean
  closedAt?: Date | string | null
  updatedAt?: Date | string | null
  employerId?: string | null
  employer?: { id?: string; name: string } | null
  department?: { name: string } | null
  tags?: Array<{ name: string }> | null
  _count?: { applications?: number } | null
}

export interface EnrichedCrmPosition {
  id: string
  title: string
  sanitizedTitle: string
  rawLocation: string
  siteCities: string[]
  primaryCity: string | null
  metaAnchorCity: string | null
  shuttleCities: string[]
  macroRegion: IsraeliMacroRegion
  nationwide: boolean
  remote: boolean
  locationSource: 'location_field' | 'title_or_description' | 'industrial_alias' | 'nationwide_or_remote' | 'unresolved'
  primaryDomain: CrmCampaignDomainKey
  primaryDomainLabelHe: string
  matchedDomains: CrmCampaignDomainKey[]
  recommendedRolePack: CampaignMetaRolePackKey
  detectedRolesHe: string[]
  detectedSkillsHe: string[]
  salaryRange: string | null
  hourlyMinIls: number | null
  hourlyMaxIls: number | null
  monthlyMinIls: number | null
  monthlyMaxIls: number | null
  workHours: string | null
  employmentType: string | null
  benefits: string | null
  transportation: string | null
  description: string
  requirements: string
  openings: number
  priority: number
  applicationsCount: number
  hasRussianTranslation: boolean
  internalEmployerDoNotPublish: string | null
  // פנימי ל-Muse בלבד (bridge מאומת), אסור לפרסום חיצוני
  employerId?: string | null
  searchFields: PositionSearchFields
}

export interface SmartCampaignCluster {
  clusterId: string
  hubCity: string
  coveredCities: string[]
  shuttlePickupCities: string[]
  macroRegion: IsraeliMacroRegion
  recommendedRadiusKm: number
  domainKey: CrmCampaignDomainKey
  domainLabelHe: string
  recommendedRolePack: CampaignMetaRolePackKey
  recommendedAgeMin: number
  recommendedAgeMax: number
  recommendedAgeReasonHe: string
  positionsCount: number
  totalOpenings: number
  highPriorityCount: number
  totalApplicationsCount: number
  distinctRoles: string[]
  synthesizedSalary: string
  synthesizedSalarySub: string
  synthesizedHours: string
  synthesizedHoursSub: string
  positionIds: string[]
  samplePositions: Array<{
    id: string
    title: string
    city: string
    salaryRange: string | null
    workHours: string | null
    openings: number
    shuttleCities: string[]
  }>
  readyPostBlueprint: {
    id: string
    title: string
    place: string
    notice: string
    fact1Label: string
    fact1Value: string
    fact1Sub: string
    fact2Label: string
    fact2Value: string
    fact2Sub: string
    description: string[]
    requirements: string[]
    advantages: string[]
  }
  readyReelBlueprint: {
    id: string
    title: string
    place: string
    badge: string
    payValue: string
    paySub: string
    hoursValue: string
    hoursSub: string
    highlights: string[]
    perks: string[]
  }
  metaCoverage?: {
    isCoveredInMeta: boolean
    matchingActiveAdsets: string[]
  }
}

function extractCitiesNormalized(text?: string | null): string[] {
  if (!text) return []
  const normalizedVariant = text
    .replace(/קריית/g, 'קרית')
    .replace(/(^|\s)תקוה(?=\s|$)/g, '$1תקווה')
  return [
    ...new Set([
      ...extractCities(text).map(canonicalizeCitySpelling),
      ...extractCities(normalizedVariant).map(canonicalizeCitySpelling),
    ]),
  ].filter(Boolean)
}

function canonicalizeCitySpelling(city: string): string {
  const trimmed = city.trim().replace(/\s+/g, ' ')
  if (!trimmed) return ''
  const withKiryat = trimmed.replace(/(^|\s)קרית(?=\s|$)/g, '$1קריית')
  if (withKiryat === 'תל אביב יפו' || withKiryat === 'תל אביב-יפו') return 'תל אביב'
  if (withKiryat === 'יהוד מונוסון' || withKiryat === 'יהוד-מונוסון') return 'יהוד'
  if (withKiryat === 'מודיעין מכבים רעות') return 'מודיעין'
  if (withKiryat === 'נצרת עילית') return 'נוף הגליל'
  if (withKiryat === 'יקנעם' || withKiryat === 'יקנעם עילית') return 'יוקנעם'
  return withKiryat
}

function parseKeywordsJson(keywordsRaw?: string | null): string[] {
  if (!keywordsRaw) return []
  const trimmed = keywordsRaw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x || '').trim()).filter(Boolean)
      }
    } catch {
      // fallback לפיצול רגיל
    }
  }
  return trimmed
    .split(/[,;|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function extractAiProfileHints(aiProfileRaw?: string | null): string {
  if (!aiProfileRaw) return ''
  try {
    const parsed = JSON.parse(aiProfileRaw) as Record<string, unknown>
    const parts: string[] = []
    for (const key of ['role', 'title', 'category', 'domain', 'jobFamily', 'location', 'city']) {
      const val = parsed[key]
      if (typeof val === 'string' && val.trim()) parts.push(val.trim())
    }
    if (Array.isArray(parsed.skills)) {
      parts.push(...parsed.skills.map((x) => String(x || '')).filter(Boolean))
    }
    return parts.join(' ')
  } catch {
    return ''
  }
}

/**
 * מנקה שמות מעסיקים/לקוחות מתוך טקסט שנועד לפוסט או לקופי ב-Meta (כלל מיתוג 10).
 */
export function sanitizeEmployerNamesFromText(
  text: string,
  employerNames: readonly string[]
): string {
  if (!text) return ''
  let result = text
  const sortedNames = [...new Set(employerNames.map((n) => n.trim()).filter((n) => n.length >= 2))]
    .sort((a, b) => b.length - a.length)

  for (const rawBrand of sortedNames) {
    const escaped = rawBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    result = result.replace(new RegExp(`(?:ל|ב|של\\s+)?${escaped}`, 'gi'), 'חברה מובילה')
  }

  return result
    .replace(/חברה מובילה\s+חברה מובילה/g, 'חברה מובילה')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:|•*]+|[\s\-–—:|]+$/g, '')
    .trim()
}

/**
 * מוצא עיר עוגן אופטימלית ל-Meta (כדי שרדיוס 15 ק"מ יתפוס אוכלוסייה של 60,000+).
 */
export function resolveMetaAnchorCity(city: string | null): string | null {
  if (!city) return null
  const canon = canonicalizeCitySpelling(city)
  const directMapped = INDUSTRIAL_AND_SETTLEMENT_TO_CITY[canon] || INDUSTRIAL_AND_SETTLEMENT_TO_CITY[city.trim()]
  const baseCity = directMapped ? canonicalizeCitySpelling(directMapped) : canon

  if (MAJOR_META_HUB_CITIES.includes(baseCity)) {
    return baseCity
  }

  // בדיקה האם יש עיר מרכזית גדולה בטווח של עד 11 ק"מ אווירי (כך שרדיוס 15 ק"מ ממנה מכסה היטב את המשרה)
  let bestHub: string | null = null
  let bestDist = Infinity
  for (const hub of MAJOR_META_HUB_CITIES) {
    const dist = getDistanceKm(baseCity, hub)
    if (dist !== null && dist <= 11 && dist < bestDist) {
      bestDist = dist
      bestHub = hub
    }
  }

  if (bestHub) return bestHub
  if (getDistanceKm(baseCity, baseCity) !== null) return baseCity
  return canon || null
}

function inferMacroRegion(
  cities: readonly string[],
  regionsFromEngine: readonly string[],
  nationwide: boolean,
  remote: boolean
): IsraeliMacroRegion {
  if (nationwide || remote) return 'ארצי / מרחוק'

  for (const rawCity of cities) {
    const c = canonicalizeCitySpelling(rawCity)
    if (REGION_BY_CITY[c]) return REGION_BY_CITY[c]
    const mapped = INDUSTRIAL_AND_SETTLEMENT_TO_CITY[c] || INDUSTRIAL_AND_SETTLEMENT_TO_CITY[rawCity]
    if (mapped && REGION_BY_CITY[mapped]) return REGION_BY_CITY[mapped]

    // השלמה גאוגרפית לפי מרחק לעיר מרכזית קרובה
    for (const hub of MAJOR_META_HUB_CITIES) {
      const dist = getDistanceKm(c, hub)
      if (dist !== null && dist <= 16 && REGION_BY_CITY[hub]) {
        return REGION_BY_CITY[hub]
      }
    }
  }

  const joinedRegions = normalizeHe(regionsFromEngine.join(' '))
  if (joinedRegions.includes('דרומ') || joinedRegions.includes('נגב')) return 'דרום ונגב'
  if (joinedRegions.includes('שפלה')) return 'שפלה ודרום-מרכז'
  if (joinedRegions.includes('גוש דנ') || joinedRegions.includes('מרכז')) return 'גוש דן והמרכז'
  if (joinedRegions.includes('שרונ')) return 'שרון'
  if (joinedRegions.includes('ירושלימ')) return 'ירושלים ובית שמש'
  if (joinedRegions.includes('חיפה') || joinedRegions.includes('קריות')) return 'חיפה והקריות'
  if (joinedRegions.includes('צפונ') || joinedRegions.includes('גליל')) return 'צפון'

  return 'לא מזוהה'
}

/**
 * מזהה אוטומטית איפה המשרה נמצאת בארץ (שדה מיקום + כותרת + תיאור + אזורי תעשייה + ערי הסעות).
 */
export function resolvePositionSmartGeography(pos: RawCrmPositionInput): {
  siteCities: string[]
  primaryCity: string | null
  metaAnchorCity: string | null
  shuttleCities: string[]
  macroRegion: IsraeliMacroRegion
  nationwide: boolean
  remote: boolean
  locationSource: EnrichedCrmPosition['locationSource']
} {
  const geo = describePositionGeography({
    positionLocation: pos.location ?? '',
    positionTitle: pos.title ?? '',
    positionDescription: pos.description ?? '',
    workHours: pos.workHours ?? '',
    transportation: pos.transportation ?? '',
  })

  const foundCities: string[] = []
  let locationSource: EnrichedCrmPosition['locationSource'] = 'unresolved'

  const pushUniqueCity = (raw: string) => {
    const canon = canonicalizeCitySpelling(raw)
    if (!canon) return
    if (!foundCities.some((existing) => normalizeHe(existing) === normalizeHe(canon))) {
      foundCities.push(canon)
    }
  }

  // שכבה 1: מנוע הגאוגרפיה הרשמי של ה-CRM
  for (const c of geo.cities) {
    pushUniqueCity(c)
  }
  if (foundCities.length > 0) {
    locationSource = (pos.location ?? '').trim() ? 'location_field' : 'title_or_description'
  }

  // שכבה 2: extractCities על שדה location + בדיקת אזורי תעשייה ויישובים מיוחדים
  const rawLoc = (pos.location ?? '').trim()
  if (rawLoc) {
    for (const c of extractCitiesNormalized(rawLoc)) {
      pushUniqueCity(c)
      if (locationSource === 'unresolved') locationSource = 'location_field'
    }
    const locParts = rawLoc.split(/[,،/|–—-]+/).map((p) => p.trim()).filter(Boolean)
    for (const part of locParts) {
      const cleanPart = part
        .replace(/^(?:אזור תעשייה|א\.ת\.?|פארק תעשיות|מועצה אזורית|מושב|קיבוץ)\s+/i, '')
        .trim()
      if (INDUSTRIAL_AND_SETTLEMENT_TO_CITY[cleanPart]) {
        pushUniqueCity(cleanPart)
        if (locationSource === 'unresolved') locationSource = 'industrial_alias'
      } else {
        const normComplete = normalizeLocalityComplete(cleanPart)
        if (getDistanceKm(normComplete, normComplete) !== null) {
          pushUniqueCity(normComplete)
          if (locationSource === 'unresolved') locationSource = 'location_field'
        }
      }
    }
  }

  // שכבה 3: אם שדה location ריק או לא פתיר — בודקים כותרת ואז תיאור בצורה מבוקרת
  if (foundCities.length === 0) {
    for (const c of extractCitiesNormalized(pos.title)) {
      pushUniqueCity(c)
    }
    for (const [alias] of Object.entries(INDUSTRIAL_AND_SETTLEMENT_TO_CITY)) {
      if (alias.length >= 4 && normalizeHe(pos.title).includes(normalizeHe(alias))) {
        pushUniqueCity(alias)
      }
    }
    if (foundCities.length > 0) {
      locationSource = 'title_or_description'
    }
  }

  if (foundCities.length === 0 && pos.description) {
    for (const c of extractCitiesNormalized(pos.description.slice(0, 400))) {
      pushUniqueCity(c)
    }
    if (foundCities.length > 0) {
      locationSource = 'title_or_description'
    }
  }

  if (foundCities.length === 0 && (geo.nationwide || geo.remote)) {
    locationSource = 'nationwide_or_remote'
  }

  const shuttleCities = [...new Set(geo.shuttleCities.map(canonicalizeCitySpelling).filter(Boolean))]
  const primaryCity = foundCities[0] ?? null
  const metaAnchorCity = resolveMetaAnchorCity(primaryCity)
  const macroRegion = inferMacroRegion(foundCities, geo.regions, geo.nationwide, geo.remote)

  return {
    siteCities: foundCities,
    primaryCity,
    metaAnchorCity,
    shuttleCities,
    macroRegion,
    nationwide: geo.nationwide,
    remote: geo.remote,
    locationSource,
  }
}

function parseSalaryNumbers(salaryRange?: string | null): {
  hourlyMinIls: number | null
  hourlyMaxIls: number | null
  monthlyMinIls: number | null
  monthlyMaxIls: number | null
} {
  if (!salaryRange) {
    return { hourlyMinIls: null, hourlyMaxIls: null, monthlyMinIls: null, monthlyMaxIls: null }
  }

  const rawMatches = [...salaryRange.matchAll(/\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?/g)]
  const nums = rawMatches
    .map((m) => Number(m[0].replace(/,/g, '')))
    .filter((n) => Number.isFinite(n))

  const hourlyNums = nums.filter((n) => n >= 32 && n <= 120)
  const monthlyNums = nums.filter((n) => n >= 5500 && n <= 45000)

  return {
    hourlyMinIls: hourlyNums.length > 0 ? Math.min(...hourlyNums) : null,
    hourlyMaxIls: hourlyNums.length > 0 ? Math.max(...hourlyNums) : null,
    monthlyMinIls: monthlyNums.length > 0 ? Math.min(...monthlyNums) : null,
    monthlyMaxIls: monthlyNums.length > 0 ? Math.max(...monthlyNums) : null,
  }
}

/**
 * מסווג משרה לתחומי קמפיין (מחסנאים, מכירות, שירות, נהגים וכו') על בסיס מילון המושגים ומנוע החיפוש.
 */
export function classifyPositionCampaignDomains(pos: RawCrmPositionInput): {
  primaryDomain: CrmCampaignDomainKey
  matchedDomains: CrmCampaignDomainKey[]
  recommendedRolePack: CampaignMetaRolePackKey
  detectedRolesHe: string[]
  detectedSkillsHe: string[]
} {
  const keywordsList = parseKeywordsJson(pos.keywords)
  const tagNames = (pos.tags ?? []).map((t) => t.name).filter(Boolean)
  const deptName = pos.department?.name ?? ''
  const aiHints = extractAiProfileHints(pos.aiProfile)

  const titleAndTagsText = [pos.title, ...tagNames, deptName, ...keywordsList, aiHints]
    .filter(Boolean)
    .join(' | ')
  const bodyText = [pos.requirements ?? '', (pos.description ?? '').slice(0, 900)]
    .filter(Boolean)
    .join('\n')

  const primaryConcepts = extractMatchingConcepts(titleAndTagsText).filter(
    (e) => e.assertion === 'positive'
  )
  const bodyConcepts = extractMatchingConcepts(bodyText).filter(
    (e) => e.assertion === 'positive'
  )

  const detectedRolesHe = new Set<string>()
  const detectedSkillsHe = new Set<string>()

  const domainScores = new Map<CrmCampaignDomainKey, number>()
  const addScore = (domain: CrmCampaignDomainKey, pts: number) => {
    domainScores.set(domain, (domainScores.get(domain) ?? 0) + pts)
  }

  for (const item of primaryConcepts) {
    const c = getMatchingConcept(item.concept)
    if (!c) continue
    if (c.kind === 'role') detectedRolesHe.add(c.label)
    if (c.kind === 'skill') detectedSkillsHe.add(c.label)

    for (const dom of CRM_CAMPAIGN_DOMAINS) {
      if (dom.conceptIds.includes(c.id)) addScore(dom.key, 120)
      else if (c.family && dom.conceptFamilies.includes(c.family)) addScore(dom.key, 85)
    }
  }

  for (const item of bodyConcepts) {
    const c = getMatchingConcept(item.concept)
    if (!c) continue
    if (c.kind === 'skill') detectedSkillsHe.add(c.label)
    if (c.kind === 'role' && detectedRolesHe.size === 0) detectedRolesHe.add(c.label)

    for (const dom of CRM_CAMPAIGN_DOMAINS) {
      if (dom.conceptIds.includes(c.id)) addScore(dom.key, 25)
      else if (c.family && dom.conceptFamilies.includes(c.family)) addScore(dom.key, 15)
    }
  }

  // השלמה ממנוע job-search.ts על הכותרת/תגיות (עבור כותרות כמו "נהג חלוקה עד 12 טון", "טלמרקטינג" וכו')
  const normTitle = normalizeHe(titleAndTagsText)
  const titleTokens = tokenize(titleAndTagsText)

  for (const dom of CRM_CAMPAIGN_DOMAINS) {
    for (const stem of dom.strongStems) {
      const normStem = normalizeHe(stem)
      if (!normStem) continue
      if (normStem.includes(' ')) {
        if (normTitle.includes(normStem)) addScore(dom.key, 95)
      } else if (titleTokens.some((tok) => tok === normStem || (normStem.length >= 4 && tok.startsWith(normStem)))) {
        addScore(dom.key, 90)
      }
    }
  }

  // מניעת סיווג שגוי: "יועץ שירות במוסך" שייך קודם כל למוסכים/רכב ולא למוקד שירות רגיל
  if (normTitle.includes('במוסכ') || normTitle.includes('מוסכ')) {
    if ((domainScores.get('automotive_technical') ?? 0) > 0) {
      addScore('automotive_technical', 60)
    }
  }
  // "איש מכירות" שכתוב בתיאור שלו "מתן שירות ללקוחות" הוא קודם כל מכירות
  if (normalizeHe(pos.title).includes('מכירות') || normalizeHe(pos.title).includes('מכירה')) {
    addScore('sales', 80)
  }

  const ranked = [...domainScores.entries()]
    .filter(([, score]) => score >= 40)
    .sort((a, b) => b[1] - a[1])

  const primaryDomain: CrmCampaignDomainKey = ranked[0]?.[0] ?? 'general'
  const topScore = ranked[0]?.[1] ?? 0
  // matchedDomains שומר רק תחומים חזקים בכותרת/תגיות (>=90) כדי שתיאור גנרי ("מתן שירות", "עמידה ביעדים") לא יערבב תחומים
  const matchedDomains = ranked
    .filter(([, score]) => score >= Math.max(95, topScore * 0.65))
    .map(([key]) => key)

  const def = DOMAIN_BY_KEY.get(primaryDomain)
  const recommendedRolePack: CampaignMetaRolePackKey =
    def?.recommendedRolePack ?? 'warehouse_forklift_logistics'

  return {
    primaryDomain,
    matchedDomains: matchedDomains.length > 0 ? matchedDomains : ['general'],
    recommendedRolePack,
    detectedRolesHe: [...detectedRolesHe],
    detectedSkillsHe: [...detectedSkillsHe].slice(0, 8),
  }
}

/**
 * מעשיר משרה פעילה אחת בכל שכבות המודיעין של המערכת.
 */
export function enrichCrmPosition(
  pos: RawCrmPositionInput,
  knownEmployerNames: readonly string[] = []
): EnrichedCrmPosition {
  const geo = resolvePositionSmartGeography(pos)
  const domainInfo = classifyPositionCampaignDomains(pos)
  const salaryParsed = parseSalaryNumbers(pos.salaryRange)
  const employerName = pos.employer?.name?.trim() || null
  const allBrands = employerName ? [...knownEmployerNames, employerName] : knownEmployerNames

  const keywordsText = parseKeywordsJson(pos.keywords).join(' ')
  const tagNames = (pos.tags ?? []).map((t) => t.name).filter(Boolean)

  const searchFields: PositionSearchFields = {
    title: pos.title,
    description: pos.description,
    location: [pos.location, ...geo.siteCities, ...geo.shuttleCities].filter(Boolean).join(', '),
    employerName: '', // איננו מחפשים לפי שם מעסיק לקמפיינים חיצוניים כדי לשמור על דיוק מקצועי
    keywords: keywordsText,
    tags: tagNames,
    employmentType: pos.employmentType,
    category: [pos.department?.name, domainInfo.primaryDomainLabelHe].filter(Boolean).join(' '),
    requirements: pos.requirements,
  }

  const domainDef = DOMAIN_BY_KEY.get(domainInfo.primaryDomain)

  return {
    id: pos.id,
    title: pos.title,
    sanitizedTitle: sanitizeEmployerNamesFromText(pos.title, allBrands),
    rawLocation: (pos.location ?? '').trim(),
    siteCities: geo.siteCities,
    primaryCity: geo.primaryCity,
    metaAnchorCity: geo.metaAnchorCity,
    shuttleCities: geo.shuttleCities,
    macroRegion: geo.macroRegion,
    nationwide: geo.nationwide,
    remote: geo.remote,
    locationSource: geo.locationSource,
    primaryDomain: domainInfo.primaryDomain,
    primaryDomainLabelHe: domainDef?.labelHe ?? 'משרות כלליות',
    matchedDomains: domainInfo.matchedDomains,
    recommendedRolePack: domainInfo.recommendedRolePack,
    detectedRolesHe: domainInfo.detectedRolesHe,
    detectedSkillsHe: domainInfo.detectedSkillsHe,
    salaryRange: pos.salaryRange?.trim() || null,
    ...salaryParsed,
    workHours: pos.workHours?.trim() || null,
    employmentType: pos.employmentType?.trim() || null,
    benefits: pos.benefits?.trim() || null,
    transportation: pos.transportation?.trim() || null,
    description: (pos.description ?? '').trim(),
    requirements: (pos.requirements ?? '').trim(),
    openings: Math.max(1, Number(pos.openings || 1)),
    priority: Number(pos.priority || 0),
    applicationsCount: Number(pos._count?.applications || 0),
    hasRussianTranslation: Boolean(pos.ruTitle?.trim() || pos.ruDescription?.trim()),
    internalEmployerDoNotPublish: employerName,
    employerId: pos.employerId ?? pos.employer?.id ?? null,
    searchFields,
  }
}

/**
 * מפרק בקשת חיפוש חופשית של הבעלים (למשל "כל המחסנאים בדרום", "כל המשרות של המכירות", "נציגי שירות באשדוד")
 * לתחום מקצועי, אזור מאקרו, ערים מפורשות וטוקנים של תפקיד.
 */
export function parseSmartCampaignQuery(rawQuery: string, explicitCity?: string): {
  targetDomain: CrmCampaignDomainKey | null
  targetRegion: IsraeliMacroRegion | null
  targetCities: string[]
  cleanedRoleQuery: string
} {
  let working = `${rawQuery || ''} ${explicitCity || ''}`.trim()
  if (!working) {
    return { targetDomain: null, targetRegion: null, targetCities: [], cleanedRoleQuery: '' }
  }

  // הסרת מילות מעטפת נפוצות בדיבור של הבעלים ("תיקח את כל המשרות של ה...")
  working = working
    .replace(/(?:תיקח|קח|תביא|תאסוף|תרכז|תחבר|תראה|תמצא|כל|את|המשרות|משרות|של|עבור| בתחום |בתחום)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // 1. זיהוי אזור מאקרו אם צוין ("בדרום", "במרכז", "בשפלה", "בצפון", "בשרון")
  let targetRegion: IsraeliMacroRegion | null = null
  const normWorking = normalizeHe(working)
  for (const entry of REGION_QUERY_SYNONYMS) {
    if (entry.terms.some((t) => {
      const nt = normalizeHe(t)
      return normWorking === nt || normWorking.split(' ').includes(nt) || normWorking.includes(` ${nt}`)
    })) {
      targetRegion = entry.region
      for (const t of entry.terms) {
        working = working.replace(new RegExp(`(?:^|\\s)${t}(?=\\s|$)`, 'g'), ' ')
      }
      break
    }
  }

  // 2. זיהוי ערים מפורשות (גם ב-explicitCity וגם בתוך השאילתה)
  const parsedJobQ = parseJobQuery(working)
  const explicitCities = explicitCity ? extractCitiesNormalized(explicitCity) : []
  const queryCities = extractCitiesNormalized(working)
  const rawCityCandidates = [
    ...explicitCities,
    ...queryCities,
    ...parsedJobQ.cities,
    ...(explicitCity && explicitCities.length === 0 ? [explicitCity.trim()] : []),
  ]
  const targetCities: string[] = []
  for (const c of rawCityCandidates) {
    const canon = canonicalizeCitySpelling(c)
    if (canon && !targetCities.some((x) => normalizeHe(x) === normalizeHe(canon))) {
      targetCities.push(canon)
    }
  }

  let roleOnlyText = working
  for (const city of targetCities) {
    roleOnlyText = roleOnlyText.replace(new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ')
  }
  roleOnlyText = roleOnlyText.replace(/\b(?:ב|מ|ל|באזור|ליד)\s*$/g, '').replace(/\s+/g, ' ').trim()

  // 3. זיהוי תחום קמפיין מרכזי (מחסנאים / מכירות / שירות / נהגים / בק-אופיס / בנקאות / מוסכים / ייצור / קופאים)
  let targetDomain: CrmCampaignDomainKey | null = null
  const normRole = normalizeHe(roleOnlyText)
  const roleTokens = tokenize(roleOnlyText)

  if (normRole) {
    let bestDomain: CrmCampaignDomainKey | null = null
    let bestScore = 0
    for (const dom of CRM_CAMPAIGN_DOMAINS) {
      let score = 0
      for (const alias of dom.queryAliases) {
        const na = normalizeHe(alias)
        if (!na) continue
        if (normRole === na || normRole === normalizeHe(`ה${alias}`)) {
          score += 200
        } else if (na.includes(' ') && normRole.includes(na)) {
          score += 120
        } else if (!na.includes(' ') && roleTokens.some((tok) => tok === na || `ה${na}` === tok || tok.replace(/^ה/, '') === na)) {
          score += 110
        }
      }
      if (score > bestScore) {
        bestScore = score
        bestDomain = dom.key
      }
    }
    if (bestDomain && bestScore >= 100) {
      targetDomain = bestDomain
    }
  }

  return {
    targetDomain,
    targetRegion,
    targetCities,
    cleanedRoleQuery: roleOnlyText,
  }
}

function positionMatchesCityRadius(
  pos: EnrichedCrmPosition,
  targetCities: readonly string[],
  radiusKm: number
): { matches: boolean; minDistanceKm: number | null } {
  if (targetCities.length === 0) return { matches: true, minDistanceKm: null }

  const candidatePosCities = [
    ...pos.siteCities,
    ...(pos.metaAnchorCity ? [pos.metaAnchorCity] : []),
    ...pos.shuttleCities,
  ]

  let bestDist: number | null = null
  for (const targetCity of targetCities) {
    const normTarget = normalizeHe(targetCity)
    for (const posCity of candidatePosCities) {
      if (normalizeHe(posCity) === normTarget) {
        return { matches: true, minDistanceKm: 0 }
      }
      const dist = getDistanceKm(targetCity, posCity)
      if (dist !== null && dist <= radiusKm) {
        if (bestDist === null || dist < bestDist) bestDist = dist
      }
    }
  }

  if (bestDist !== null) return { matches: true, minDistanceKm: bestDist }
  if (pos.nationwide || pos.remote) return { matches: true, minDistanceKm: 0 }

  return { matches: false, minDistanceKm: null }
}

/**
 * סינון ודירוג חכם של משרות פעילות בלבד (לעולם לא מחזיר משרה לא-פעילה או סגורה).
 */
export function filterAndRankEnrichedPositions(
  positions: readonly EnrichedCrmPosition[],
  options: {
    query?: string
    city?: string
    domain?: CrmCampaignDomainKey
    region?: IsraeliMacroRegion
    radiusKm?: number
  }
): Array<{ position: EnrichedCrmPosition; relevanceScore: number; distanceKm: number | null }> {
  const radiusKm = options.radiusKm ?? 15
  const parsed = parseSmartCampaignQuery(options.query ?? '', options.city)
  const effectiveDomain = options.domain ?? parsed.targetDomain
  const effectiveRegion = options.region ?? parsed.targetRegion
  const effectiveCities = parsed.targetCities
  const roleQuery = parsed.cleanedRoleQuery

  // בדיקה האם השאילתה היא כללית לחלוטין לתחום (למשל "מחסנאים", "מכירות", "שירות") או שהועבר domain מפורש בלי query
  const isBroadDomainOnly = Boolean(
    effectiveDomain &&
      (!roleQuery ||
        DOMAIN_BY_KEY.get(effectiveDomain)?.queryAliases.some(
          (a) => normalizeHe(a) === normalizeHe(roleQuery) || normalizeHe(`ה${a}`) === normalizeHe(roleQuery)
        ))
  )

  const results: Array<{ position: EnrichedCrmPosition; relevanceScore: number; distanceKm: number | null }> = []

  for (const pos of positions) {
    // סינון אזור מאקרו
    if (effectiveRegion && pos.macroRegion !== effectiveRegion && !pos.nationwide && !pos.remote) {
      continue
    }

    // סינון עיר + רדיוס ק"מ חכם (כולל יישובים סמוכים וערי הסעות!)
    const cityCheck = positionMatchesCityRadius(pos, effectiveCities, radiusKm)
    if (!cityCheck.matches) {
      continue
    }

    let score = 0

    // התאמת תחום (Domain)
    if (effectiveDomain) {
      if (pos.primaryDomain === effectiveDomain) {
        score += 300
      } else if (pos.matchedDomains.includes(effectiveDomain)) {
        score += 180
      } else if (isBroadDomainOnly) {
        continue
      }
    }

    // אם יש שאילתת תפקיד ספציפית מעבר לשם התחום הכללי — בודקים מול job-search + matching-text
    if (roleQuery && !isBroadDomainOnly) {
      const searchHit = matchesPosition(roleQuery, pos.searchFields)
      const searchPts = searchHit ? scoreSearch(roleQuery, pos.searchFields) : 0

      const queryConcepts = extractMatchingConcepts(roleQuery).filter((c) => c.assertion === 'positive')
      const conceptHit =
        queryConcepts.length > 0 &&
        queryConcepts.some((qc) => {
          const def = getMatchingConcept(qc.concept)
          return (
            def &&
            (pos.detectedRolesHe.includes(def.label) || pos.detectedSkillsHe.includes(def.label))
          )
        })

      if (!searchHit && !conceptHit && score === 0) {
        continue
      }
      if (!isBroadDomainOnly && effectiveDomain && !searchHit && !conceptHit) {
        // למשל חיפשו "מלגזן היגש" (שמזוהה תחת warehouse_logistics אבל דורש גם היגש/מלגזן)
        const roleTokens = tokenize(roleQuery)
        const titleNorm = normalizeHe(`${pos.title} ${pos.requirements} ${pos.description}`)
        if (roleTokens.length >= 2 && !roleTokens.every((t) => titleNorm.includes(t))) {
          continue
        }
      }
      score += searchPts + (conceptHit ? 200 : 0)
    }

    // תעדוף עסקי: עדיפות גבוהה ב-CRM, מספר תקנים פתוחים, ומשרות שחסרים להן מועמדים
    score += Math.min(pos.priority * 15, 75)
    score += Math.min(pos.openings * 8, 40)
    if (pos.applicationsCount === 0) score += 20
    if (cityCheck.minDistanceKm !== null) {
      score += Math.max(0, Math.round(50 - cityCheck.minDistanceKm * 3))
    }

    results.push({
      position: pos,
      relevanceScore: score,
      distanceKm: cityCheck.minDistanceKm,
    })
  }

  return results.sort((a, b) => b.relevanceScore - a.relevanceScore)
}

function cleanBulletLine(line: string, employerNames: readonly string[]): string {
  const sanitized = sanitizeEmployerNamesFromText(line, employerNames)
    .replace(/\b0\d[-\s]?\d{7}\b/g, '') // הסרת טלפונים מגוף הנקודות (חוק בנאי הפוסטים!)
    .replace(/[\w.-]+@[\w.-]+\.\w+/g, '') // הסרת מיילים מגוף הנקודות
    .replace(/^[•*\-–—\d.)\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return sanitized.length > 88 ? `${sanitized.slice(0, 85).trim()}...` : sanitized
}

function extractCleanLines(
  texts: readonly (string | null | undefined)[],
  employerNames: readonly string[],
  maxItems: number
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of texts) {
    if (!raw) continue
    const parts = raw.split(/[\r\n•;|]+/).map((p) => cleanBulletLine(p, employerNames))
    for (const part of parts) {
      if (part.length < 8) continue
      const key = normalizeHe(part).slice(0, 35)
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(part)
      if (out.length >= maxItems) return out
    }
  }
  return out
}

function synthesizeClusterSalary(positions: readonly EnrichedCrmPosition[]): {
  value: string
  sub: string
} {
  const hourlyMins = positions.map((p) => p.hourlyMinIls).filter((n): n is number => n !== null)
  const hourlyMaxs = positions.map((p) => p.hourlyMaxIls).filter((n): n is number => n !== null)
  const monthlyMins = positions.map((p) => p.monthlyMinIls).filter((n): n is number => n !== null)
  const monthlyMaxs = positions.map((p) => p.monthlyMaxIls).filter((n): n is number => n !== null)
  const hasBonus = positions.some((p) =>
    /בונוס|פרמי|עמלות|התמדה/.test(`${p.salaryRange ?? ''} ${p.benefits ?? ''} ${p.description}`)
  )

  if (hourlyMins.length > 0 && hourlyMaxs.length >= monthlyMins.length) {
    const minH = Math.min(...hourlyMins)
    const maxH = Math.max(...hourlyMaxs)
    const val = minH === maxH ? `${minH} ₪ לשעה` : `${minH}–${maxH} ₪ לשעה`
    const sub = hasBonus ? 'כולל בונוסים, תוספות ושעות נוספות' : 'שכר שעתי מתגמל + תנאים סוציאליים'
    return { value: val, sub }
  }

  if (monthlyMins.length > 0) {
    const minM = Math.min(...monthlyMins)
    const maxM = Math.max(...monthlyMaxs)
    const val =
      minM === maxM
        ? `${minM.toLocaleString('en-US')} ₪`
        : `${minM.toLocaleString('en-US')}–${maxM.toLocaleString('en-US')} ₪`
    const sub = hasBonus ? 'שכר בסיס + עמלות ובונוסים גבוהים' : 'שכר חודשי מתגמל + תנאים מלאים'
    return { value: val, sub }
  }

  const rawSalaries = positions.map((p) => p.salaryRange).filter((s): s is string => Boolean(s))
  if (rawSalaries.length > 0) {
    const firstClean = rawSalaries[0].slice(0, 32).trim()
    return { value: firstClean, sub: hasBonus ? 'כולל בונוסים ותנאים מעולים' : 'תנאים סוציאליים מלאים מהיום הראשון' }
  }

  return { value: 'שכר מתגמל בשיחה', sub: 'תנאים סוציאליים מלאים מהיום הראשון' }
}

function synthesizeClusterHours(positions: readonly EnrichedCrmPosition[]): {
  value: string
  sub: string
} {
  const joined = `${positions.map((p) => `${p.workHours ?? ''} ${p.employmentType ?? ''}`).join(' ')}`
  const hasShifts = /משמרות|בוקר\s*\/?\s*ערב|לילה/.test(joined)
  const hasParent = /משרת אם|משרת הורה|גמיש/.test(joined)
  const hasNoFriday = /ללא ימי שישי|בלי שישי|א['׳]?\s*-\s*ה['׳]?/.test(joined)

  const value = hasShifts ? 'משרה מלאה / משמרות' : 'משרה מלאה'
  const subParts: string[] = []
  if (hasNoFriday) subParts.push("ימים א'-ה'")
  if (hasParent) subParts.push('אפשרות למשרת הורה / גמישות')
  if (subParts.length === 0) subParts.push('קליטה מהירה לטווח ארוך')

  return { value, sub: subParts.join(' | ').slice(0, 46) }
}

/**
 * מקבץ אוטומטית רשימת משרות פעילות לאשכולות קמפיין גאוגרפיים חכמים (ברירת מחדל: רדיוס 15 ק"מ)
 * ומייצר לכל אשכול מפרט פוסט ורילס מוכנים להרצה מידית!
 */
export function clusterSmartCrmPositions(
  positions: readonly EnrichedCrmPosition[],
  options: {
    query?: string
    city?: string
    domain?: CrmCampaignDomainKey
    region?: IsraeliMacroRegion
    clusterRadiusKm?: number
    knownEmployerNames?: readonly string[]
  } = {}
): {
  parsedQuery: ReturnType<typeof parseSmartCampaignQuery>
  totalMatchedPositions: number
  totalMatchedOpenings: number
  clusters: SmartCampaignCluster[]
  unmappedPositionsCount: number
} {
  const clusterRadiusKm = options.clusterRadiusKm ?? 15
  const parsedQuery = parseSmartCampaignQuery(options.query ?? '', options.city)
  const ranked = filterAndRankEnrichedPositions(positions, {
    query: options.query,
    city: options.city,
    domain: options.domain,
    region: options.region,
    radiusKm: clusterRadiusKm,
  })

  const matchedPositions = ranked.map((r) => r.position)
  const employerNames = [
    ...(options.knownEmployerNames ?? []),
    ...matchedPositions
      .map((p) => p.internalEmployerDoNotPublish)
      .filter((n): n is string => Boolean(n)),
  ]

  // הפרדה בין משרות עם מיקום גאוגרפי מדיד לבין משרות ארציות/ללא עיר
  const geocoded: EnrichedCrmPosition[] = []
  const nationwideOrRemote: EnrichedCrmPosition[] = []
  const unresolved: EnrichedCrmPosition[] = []

  for (const pos of matchedPositions) {
    if (pos.metaAnchorCity || pos.primaryCity) {
      geocoded.push(pos)
    } else if (pos.nationwide || pos.remote) {
      nationwideOrRemote.push(pos)
    } else {
      unresolved.push(pos)
    }
  }

  // ספירת ביקוש לכל עיר עוגן כדי לבחור קודם את המוקדים החזקים ביותר
  const unassigned = new Set<string>(geocoded.map((p) => p.id))
  const rawBuckets: Array<{ hubCity: string; items: EnrichedCrmPosition[] }> = []

  while (unassigned.size > 0) {
    const cityWeights = new Map<string, number>()
    for (const pos of geocoded) {
      if (!unassigned.has(pos.id)) continue
      const anchor = pos.metaAnchorCity || pos.primaryCity!
      const isMajorBonus = MAJOR_META_HUB_CITIES.includes(anchor) ? 3 : 0
      cityWeights.set(anchor, (cityWeights.get(anchor) ?? 0) + pos.openings * 2 + 3 + isMajorBonus)
    }

    const bestAnchor = [...cityWeights.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    if (!bestAnchor) break

    const clusterItems: EnrichedCrmPosition[] = []
    for (const pos of geocoded) {
      if (!unassigned.has(pos.id)) continue
      const posAnchor = pos.metaAnchorCity || pos.primaryCity!
      const posPrimary = pos.primaryCity || posAnchor

      const sameAnchor = normalizeHe(posAnchor) === normalizeHe(bestAnchor)
      const distAnchor = sameAnchor ? 0 : getDistanceKm(bestAnchor, posAnchor)
      const distPrimary = getDistanceKm(bestAnchor, posPrimary)
      const effectiveDist =
        distAnchor !== null && distPrimary !== null
          ? Math.min(distAnchor, distPrimary)
          : (distAnchor ?? distPrimary)

      if (sameAnchor || (effectiveDist !== null && effectiveDist <= clusterRadiusKm)) {
        clusterItems.push(pos)
        unassigned.delete(pos.id)
      }
    }

    if (clusterItems.length > 0) {
      rawBuckets.push({ hubCity: bestAnchor, items: clusterItems })
    } else {
      break
    }
  }

  if (nationwideOrRemote.length > 0) {
    rawBuckets.push({ hubCity: 'כל הארץ / עבודה מרחוק', items: nationwideOrRemote })
  }

  const clusters: SmartCampaignCluster[] = rawBuckets
    .map(({ hubCity, items }, idx) => {
      // קביעת התחום הדומיננטי באשכול
      const domainCounts = new Map<CrmCampaignDomainKey, number>()
      for (const p of items) {
        const dom = options.domain ?? parsedQuery.targetDomain ?? p.primaryDomain
        domainCounts.set(dom, (domainCounts.get(dom) ?? 0) + p.openings)
      }
      const dominantDomain =
        [...domainCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'general'
      const domDef = DOMAIN_BY_KEY.get(dominantDomain)

      const coveredCities = [
        ...new Set(
          items
            .flatMap((p) => (p.siteCities.length > 0 ? p.siteCities : [hubCity]))
            .filter((c) => {
              if (!c) return false
              if (hubCity === 'כל הארץ / עבודה מרחוק') return true
              if (normalizeHe(c) === normalizeHe(hubCity)) return true
              const dist = getDistanceKm(hubCity, c)
              return dist !== null && dist <= clusterRadiusKm + 3
            })
        ),
      ]
      if (coveredCities.length === 0 && hubCity) {
        coveredCities.push(hubCity)
      }
      const shuttlePickupCities = [...new Set(items.flatMap((p) => p.shuttleCities))]
      const distinctRoles = [
        ...new Set([
          ...items.flatMap((p) => p.detectedRolesHe),
          ...items.map((p) => p.sanitizedTitle).slice(0, 5),
        ]),
      ].slice(0, 6)

      const totalOpenings = items.reduce((sum, p) => sum + p.openings, 0)
      const highPriorityCount = items.filter((p) => p.priority > 0).length
      const totalApplicationsCount = items.reduce((sum, p) => sum + p.applicationsCount, 0)

      const salarySynth = synthesizeClusterSalary(items)
      const hoursSynth = synthesizeClusterHours(items)

      const placeLabel =
        coveredCities.length > 1 && hubCity !== 'כל הארץ / עבודה מרחוק'
          ? `${hubCity} והסביבה`
          : hubCity

      const postTitle =
        items.length === 1
          ? items[0].sanitizedTitle.slice(0, 38)
          : domDef?.unifiedPostTitleHe ?? distinctRoles[0] ?? 'מגוון משרות חמות'

      // בניית נקודות פוסט מאוחד אמיתי מנתוני המשרות באשכול (ללא שם מעסיק!)
      const roleSummaryBullets =
        items.length > 1
          ? items
              .slice(0, 4)
              .map((p) => {
                const cityTag = p.primaryCity && p.primaryCity !== hubCity ? ` (${p.primaryCity})` : ''
                const salTag = p.salaryRange ? ` — ${cleanBulletLine(p.salaryRange, employerNames).slice(0, 26)}` : ''
                return cleanBulletLine(`${p.sanitizedTitle}${cityTag}${salTag}`, employerNames)
              })
              .filter((s) => s.length >= 6)
          : extractCleanLines(
              items.map((p) => p.description),
              employerNames,
              4
            )

      const reqBullets = extractCleanLines(
        items.map((p) => p.requirements),
        employerNames,
        3
      )
      if (reqBullets.length === 0) {
        reqBullets.push('נכונות לעבודה לטווח ארוך ורצינות', 'זמינות לתחילת עבודה מיידית')
      }

      const advBullets = extractCleanLines(
        [
          shuttlePickupCities.length > 0
            ? `מערך הסעות מ: ${shuttlePickupCities.slice(0, 5).join(', ')}`
            : null,
          ...items.map((p) => p.transportation),
          ...items.map((p) => p.benefits),
        ],
        employerNames,
        3
      )
      if (advBullets.length === 0) {
        advBullets.push('קליטה לחברה גדולה ויציבה עם תנאים סוציאליים מלאים', 'ליווי אישי ומהיר עד תחילת העבודה')
      }

      const safeSlug = `cluster-${dominantDomain}-${idx + 1}`.replace(/[^a-z0-9_-]/gi, '-')
      const recommendedRolePack =
        domDef?.recommendedRolePack ?? items[0]?.recommendedRolePack ?? 'warehouse_forklift_logistics'
      const recommendedAge = resolveRecommendedAgeRangeForRole({
        domainKey: dominantDomain,
        rolePack: recommendedRolePack,
        title: postTitle,
      })

      return {
        clusterId: safeSlug,
        hubCity,
        coveredCities,
        shuttlePickupCities,
        macroRegion: items[0]?.macroRegion ?? 'לא מזוהה',
        recommendedRadiusKm: clusterRadiusKm,
        domainKey: dominantDomain,
        domainLabelHe: domDef?.labelHe ?? 'משרות כלליות',
        recommendedRolePack,
        recommendedAgeMin: recommendedAge.ageMin,
        recommendedAgeMax: recommendedAge.ageMax,
        recommendedAgeReasonHe: recommendedAge.reasonHe,
        positionsCount: items.length,
        totalOpenings,
        highPriorityCount,
        totalApplicationsCount,
        distinctRoles,
        synthesizedSalary: salarySynth.value,
        synthesizedSalarySub: salarySynth.sub,
        synthesizedHours: hoursSynth.value,
        synthesizedHoursSub: hoursSynth.sub,
        positionIds: items.map((p) => p.id),
        samplePositions: items.slice(0, 8).map((p) => ({
          id: p.id,
          title: p.sanitizedTitle,
          city: p.primaryCity || p.rawLocation || hubCity,
          salaryRange: p.salaryRange,
          workHours: p.workHours,
          openings: p.openings,
          shuttleCities: p.shuttleCities,
        })),
        readyPostBlueprint: {
          id: safeSlug,
          title: postTitle,
          place: placeLabel,
          notice: `${items.length > 1 ? `${totalOpenings} תקנים פתוחים באזור` : 'גיוס מיידי'} | קליטה מהירה`,
          fact1Label: 'שכר ותגמול',
          fact1Value: salarySynth.value,
          fact1Sub: salarySynth.sub,
          fact2Label: 'היקף ושעות',
          fact2Value: hoursSynth.value,
          fact2Sub: hoursSynth.sub,
          description:
            roleSummaryBullets.length > 0
              ? roleSummaryBullets.slice(0, 4)
              : ['השתלבות בצוות מוביל בסביבת עבודה נעימה ומסודרת', 'הכשרה מלאה וחפיפה מסודרת בשכר מלא'],
          requirements: reqBullets.slice(0, 3),
          advantages: advBullets.slice(0, 3),
        },
        readyReelBlueprint: {
          id: `${safeSlug}-reel`,
          title: postTitle,
          place: placeLabel,
          badge: items.length > 1 ? `${items.length} משרות פתוחות באזור!` : 'מגייסים עכשיו!',
          payValue: salarySynth.value,
          paySub: salarySynth.sub,
          hoursValue: hoursSynth.value,
          hoursSub: hoursSynth.sub,
          highlights: (roleSummaryBullets.length > 0 ? roleSummaryBullets : reqBullets).slice(0, 3),
          perks: advBullets.slice(0, 3),
        },
      }
    })
    .sort((a, b) => b.totalOpenings - a.totalOpenings || b.positionsCount - a.positionsCount)

  return {
    parsedQuery,
    totalMatchedPositions: matchedPositions.length,
    totalMatchedOpenings: matchedPositions.reduce((s, p) => s + p.openings, 0),
    clusters,
    unmappedPositionsCount: unresolved.length,
  }
}

// ============================================================================
// מטמון זיכרון חכם ומהיר מול מסד הנתונים (משרות פעילות בלבד: active:true, closedAt:null)
// ============================================================================

const ACTIVE_POSITIONS_CACHE_TTL_MS = 120_000
let cachedSnapshot: {
  loadedAtMs: number
  positions: EnrichedCrmPosition[]
  knownEmployerNames: string[]
} | null = null

export function invalidateActiveCrmPositionsCache(): void {
  cachedSnapshot = null
}

/**
 * שואב ומעשיר את כל המשרות הפעילות ב-CRM (active: true, closedAt: null בלבד!)
 * עם מטמון זיכרון של 2 דקות לעבודה חלקה ומהירה מהוואטסאפ.
 */
export async function loadActiveEnrichedCrmPositions(
  forceRefresh = false
): Promise<{
  positions: EnrichedCrmPosition[]
  knownEmployerNames: string[]
  totalActivePositions: number
  domainSummary: Array<{
    domainKey: CrmCampaignDomainKey
    labelHe: string
    positionsCount: number
    totalOpenings: number
    topCities: string[]
  }>
}> {
  const now = Date.now()
  if (!forceRefresh && cachedSnapshot && now - cachedSnapshot.loadedAtMs < ACTIVE_POSITIONS_CACHE_TTL_MS) {
    return buildSnapshotSummary(cachedSnapshot.positions, cachedSnapshot.knownEmployerNames)
  }

  const [rawPositions, employers] = await Promise.all([
    prisma.position.findMany({
      where: {
        active: true,
        closedAt: null,
      },
      include: {
        employer: { select: { id: true, name: true } },
        department: { select: { name: true } },
        tags: { select: { name: true } },
        _count: { select: { applications: true } },
      },
      orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }],
    }),
    prisma.employer.findMany({ select: { name: true } }),
  ])

  // הגנה כפולה בקוד: מוודאים שרק active === true ו-closedAt === null נכנסים!
  const strictlyActive = rawPositions.filter((p) => p.active === true && p.closedAt === null)
  const knownEmployerNames = employers
    .map((e) => e.name.trim())
    .filter((n) => n.length >= 2)

  const enriched = strictlyActive.map((p) => enrichCrmPosition(p, knownEmployerNames))

  cachedSnapshot = {
    loadedAtMs: now,
    positions: enriched,
    knownEmployerNames,
  }

  return buildSnapshotSummary(enriched, knownEmployerNames)
}

function buildSnapshotSummary(
  positions: EnrichedCrmPosition[],
  knownEmployerNames: string[]
) {
  const byDomain = new Map<
    CrmCampaignDomainKey,
    { count: number; openings: number; cityCounts: Map<string, number> }
  >()

  for (const p of positions) {
    const cur = byDomain.get(p.primaryDomain) ?? {
      count: 0,
      openings: 0,
      cityCounts: new Map<string, number>(),
    }
    cur.count += 1
    cur.openings += p.openings
    const city = p.metaAnchorCity || p.primaryCity
    if (city) {
      cur.cityCounts.set(city, (cur.cityCounts.get(city) ?? 0) + p.openings)
    }
    byDomain.set(p.primaryDomain, cur)
  }

  const domainSummary = [...byDomain.entries()]
    .map(([domainKey, stats]) => ({
      domainKey,
      labelHe: DOMAIN_BY_KEY.get(domainKey)?.labelHe ?? 'משרות כלליות',
      positionsCount: stats.count,
      totalOpenings: stats.openings,
      topCities: [...stats.cityCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([c, n]) => `${c} (${n})`),
    }))
    .sort((a, b) => b.totalOpenings - a.totalOpenings)

  return {
    positions,
    knownEmployerNames,
    totalActivePositions: positions.length,
    domainSummary,
  }
}

// וידוא שכל מושגי MATCHING_CONCEPTS נטענים כראוי בעת אתחול המודול
void MATCHING_CONCEPTS.length
