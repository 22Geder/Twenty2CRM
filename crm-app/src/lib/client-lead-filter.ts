/**
 * סינון, נרמול ודירוג לידים B2B עבור TWENTY2CRM.
 * מונע ייבוא או פנייה למתחרים (חברות כוח אדם והשמה), לוחות דרושים,
 * גופים ממשלתיים/ציבוריים, חברות סיעוד וכתובות מייל טכניות/זבל.
 */

export const EXCLUDED_DOMAINS = new Set<string>([
  // לוחות דרושים ואתרי אגרגציה
  "alljobs.co.il", "drushim.co.il", "jobmaster.co.il", "jobnet.co.il",
  "jobkarov.com", "jobify360.co.il", "muvtal.co.il", "workfinder.co.il",
  "jobninja.co.il", "sahbak.co.il", "merge.co.il", "hotjob.co.il",
  "runner.co.il", "thejob.co.il", "avodameira.co.il", "fixjob.co.il",
  "taasiya.co.il", "careerjet.co.il", "indeed.com", "il.indeed.com",
  "linkedin.com", "facebook.com", "instagram.com", "youtube.com",
  "wikipedia.org", "walla.co.il", "ynet.co.il", "mako.co.il",
  "google.com", "google.co.il", "bing.com", "tiktok.com", "twitter.com", "x.com",
  "globes.co.il", "calcalist.co.il", "themarker.com", "duns100.co.il",
  "b144.co.il", "d.co.il", "easy.co.il", "zap.co.il", "glassdoor.com",
  // חברות כוח אדם, השמה וגיוס (כולל דומיינים של 22JOBS)
  "manpower.co.il", "danel-jobs.co.il", "danel.co.il", "tigbur.co.il",
  "ortal-hr.co.il", "hever.co.il", "ors.co.il", "maof-hr.co.il",
  "100p.co.il", "atid.co.il", "l-m.co.il", "dialog.co.il",
  "sqlink.com", "ethosia.co.il", "nisha.co.il", "gotfriends.co.il",
  "see-v.co.il", "adam-milo.co.il", "hoshen-el.com", "goldenjob.co.il",
  "mega-talents.co.il", "heracles.co.il", "nativ-amir.co.il", "tema.co.il",
  "enosh.co.il", "jobs.johnbryce.co.il", "infinitylabs.co.il",
  "hr22group.com", "twenty2jobs.com",
  // סיעוד ורווחה
  "matav.org.il", "amalgroup.co.il", "natali.co.il", "danel-siud.co.il",
  "tigbur-siud.co.il", "mishan.co.il",
])

export const EXCLUDED_DOMAIN_SUFFIXES = [
  ".gov.il",
  ".muni.il",
  ".k12.il",
  ".ac.il",
  ".idf.il",
] as const

export const EXCLUDED_KEYWORDS = [
  // כוח אדם והשמה
  "כוח אדם", "כח אדם", 'כ"א', "חברת השמה", "גיוס והשמה", "השמה להייטק",
  "השמת בכירים", "שירותי השמה", "לוח דרושים", "חיפוש עבודה", "הפצת קורות חיים",
  'משאבי אנוש בע"מ', "מנפאואר", "דנאל", "תיגבור", "אורטל", "מעוף משאבי",
  "חבר הון אנושי", "מאה אחוז גיוס", "גולדן ג'וב", "פיקס ג'וב",
  "staffing", "recruiting agency", "headhunting", "recruitment agency",
  // ממשלה, רשויות וציבורי
  "עיריית ", "מועצה אזורית", "מועצה מקומית", "רשות מקומית",
  "משרד האוצר", "משרד הבריאות", "משרד החינוך", "משרד הביטחון",
  "משרד הכלכלה", "משרד התחבורה", "משרד המשפטים", "משרד הפנים", "משרד הרווחה",
  "שירות התעסוקה", "ביטוח לאומי", "רשות המסים", "רשות האוכלוסין", "קופת חולים", "בית חולים",
  // סיעוד
  "חברת סיעוד", "שירותי סיעוד", "מטפלים סיעודיים", "בית אבות", "דיור מוגן",
] as const

/** ספקי מייל חינמיים/ציבוריים — לא משמשים לזיהוי כפילות לפי דומיין חברה */
export const FREE_EMAIL_DOMAINS = new Set<string>([
  "gmail.com", "googlemail.com", "walla.co.il", "walla.com",
  "yahoo.com", "yahoo.co.il", "hotmail.com", "hotmail.co.il",
  "outlook.com", "outlook.co.il", "live.com", "icloud.com", "me.com",
  "bezeqint.net", "012.net.il", "013net.net", "netvision.net.il",
  "zahav.net.il", "barak.net.il", "inter.net.il", "actcom.co.il",
  "proton.me", "protonmail.com", "gmx.com", "aol.com", "yandex.com",
])

export const JUNK_EMAIL_SUBSTRINGS = [
  "example.com", "wixpress.com", "sentry.io", "domain.com", "email.com",
  "noreply@", "no-reply@", "donotreply@", "webmaster@", "wordpress@",
  "privacy@", "dpo@", "accessibility@", "negishut@", "press@", "@google.com", ".png", ".jpg",
  ".jpeg", ".webp", ".svg", ".gif", "mysite.com", "yoursite.com",
] as const

export const HR_EMAIL_PREFIXES = [
  "hr@", "jobs@", "cv@", "giyus@", "careers@", "career@", "recruit@",
  "recruitment@", "talent@", "drushim@", "mashab@", "work@",
] as const

export function normalizeDomain(urlOrDomain: string | null | undefined): string {
  const raw = (urlOrDomain || "").trim().toLowerCase()
  if (!raw) return ""
  const candidate = raw.includes("://") ? raw : `https://${raw}`
  try {
    const parsed = new URL(candidate)
    let host = parsed.hostname.toLowerCase()
    if (host.startsWith("www.")) host = host.slice(4)
    host = host.replace(/^\.+|\.+$/g, "")
    if (!host.includes(".")) return ""
    return host
  } catch {
    return ""
  }
}

export function extractEmailDomain(email: string | null | undefined): string {
  const raw = (email || "").trim().toLowerCase()
  const atIdx = raw.lastIndexOf("@")
  if (atIdx === -1) return ""
  return normalizeDomain(raw.slice(atIdx + 1))
}

export function isFreeEmailDomain(domain: string | null | undefined): boolean {
  const d = normalizeDomain(domain)
  if (!d) return true
  return FREE_EMAIL_DOMAINS.has(d)
}

const PLACEHOLDER_DOMAINS = new Set<string>([
  "example.com", "domain.com", "email.com", "mysite.com", "yoursite.com",
])

/** מחזיר דומיין עסקי לנרמול כפילויות (ריק אם מדובר בספק חינמי כמו gmail.com) */
export function getBusinessDomain(input: {
  domain?: string | null
  website?: string | null
  email?: string | null
}): string {
  const fromExplicit = normalizeDomain(input.domain || input.website)
  if (fromExplicit && !isFreeEmailDomain(fromExplicit) && !PLACEHOLDER_DOMAINS.has(fromExplicit)) {
    return fromExplicit
  }
  const fromEmail = extractEmailDomain(input.email)
  if (fromEmail && !isFreeEmailDomain(fromEmail) && !PLACEHOLDER_DOMAINS.has(fromEmail)) {
    return fromEmail
  }
  return ""
}

export function isExcludedDomain(domain: string | null | undefined): boolean {
  const d = normalizeDomain(domain)
  if (!d) return false
  if (EXCLUDED_DOMAINS.has(d)) return true
  for (const excluded of EXCLUDED_DOMAINS) {
    if (d.endsWith(`.${excluded}`)) return true
  }
  if (EXCLUDED_DOMAIN_SUFFIXES.some((sfx) => d.endsWith(sfx))) {
    return true
  }
  return false
}

export function isExcludedText(text: string | null | undefined): boolean {
  const lowered = (text || "").toLowerCase()
  if (!lowered) return false
  return EXCLUDED_KEYWORDS.some((kw) => lowered.includes(kw.toLowerCase()))
}

export function isJunkEmail(email: string | null | undefined): boolean {
  const em = (email || "").trim().toLowerCase()
  if (!em) return false
  if (em.length > 80) return true
  return JUNK_EMAIL_SUBSTRINGS.some((bad) => em.includes(bad))
}

/**
 * מדרג רשימת מיילים של חברה: קודם כתובות HR/גיוס, אחר כך מיילים על דומיין החברה,
 * תוך סינון כתובות זבל/טכניות.
 */
export function rankEmails(
  emails: Iterable<string>,
  companyDomain?: string | null,
  options?: { allowJunk?: boolean }
): string[] {
  const normalizedDomain = normalizeDomain(companyDomain)
  const clean = new Set<string>()
  for (const raw of emails) {
    const em = (raw || "").trim().toLowerCase().replace(/[.,;:]+$/, "")
    if (!em || !em.includes("@")) continue
    if (!options?.allowJunk && isJunkEmail(em)) continue
    if (em.length > 80) continue
    clean.add(em)
  }

  const score = (email: string): [number, number, string] => {
    const isHr = HR_EMAIL_PREFIXES.some((p) => email.startsWith(p)) ? 0 : 1
    const sameDomain =
      normalizedDomain && email.endsWith(`@${normalizedDomain}`) ? 0 : 1
    return [isHr, sameDomain, email]
  }

  return Array.from(clean).sort((a, b) => {
    const sa = score(a)
    const sb = score(b)
    if (sa[0] !== sb[0]) return sa[0] - sb[0]
    if (sa[1] !== sb[1]) return sa[1] - sb[1]
    return sa[2].localeCompare(sb[2])
  })
}

export interface NormalizedIsraeliPhone {
  /** פורמט קריא ישראלי: 050-1234567 או 03-1234567 */
  formatted: string
  /** ספרות מנורמלות להשוואת כפילויות (מתחיל ב-0) */
  localDigits: string
  /** האם זה טלפון נייד (05X) שמתאים ל-WhatsApp */
  isMobile: boolean
}

export function normalizeIsraeliPhone(raw: string | null | undefined): NormalizedIsraeliPhone | null {
  let digits = (raw || "").replace(/\D/g, "")
  if (!digits) return null
  if (digits.startsWith("972")) {
    digits = "0" + digits.slice(3)
  }
  if (digits.length === 10 && (digits.startsWith("05") || digits.startsWith("07"))) {
    const subscriber = digits.slice(3)
    if (/^(\d)\1{6}$/.test(subscriber)) return null
    return {
      formatted: `${digits.slice(0, 3)}-${subscriber}`,
      localDigits: digits,
      isMobile: digits.startsWith("05"),
    }
  }
  if (digits.length === 9 && /^0[23489]/.test(digits)) {
    const subscriber = digits.slice(2)
    if (/^(\d)\1{6}$/.test(subscriber)) return null
    return {
      formatted: `${digits.slice(0, 2)}-${subscriber}`,
      localDigits: digits,
      isMobile: false,
    }
  }
  return null
}

/** מחזיר ספרות טלפון מנורמלות להשוואת כפילויות (עובד גם עם 97250... וגם עם 050-...) */
export function normalizePhoneForDedupe(raw: string | null | undefined): string {
  const parsed = normalizeIsraeliPhone(raw)
  if (parsed) return parsed.localDigits
  const digits = (raw || "").replace(/\D/g, "")
  return digits.length >= 7 ? digits : ""
}

export type LeadExclusionReason =
  | "excluded_domain"
  | "excluded_keyword"
  | "junk_email"

export interface LeadExclusionResult {
  excluded: boolean
  reason: LeadExclusionReason | null
}

export function evaluateLeadExclusion(input: {
  name?: string | null
  email?: string | null
  domain?: string | null
  website?: string | null
}): LeadExclusionResult {
  if (input.email && isJunkEmail(input.email)) {
    return { excluded: true, reason: "junk_email" }
  }

  const domainsToCheck = [
    normalizeDomain(input.domain),
    normalizeDomain(input.website),
    extractEmailDomain(input.email),
  ].filter(Boolean)

  for (const d of domainsToCheck) {
    // לא פוסלים דומיין חינמי כגון walla.co.il כשהוא משמש כמייל של חברה פרטית
    if (FREE_EMAIL_DOMAINS.has(d)) continue
    if (isExcludedDomain(d)) {
      return { excluded: true, reason: "excluded_domain" }
    }
  }

  if (input.name && isExcludedText(input.name)) {
    return { excluded: true, reason: "excluded_keyword" }
  }

  return { excluded: false, reason: null }
}

// --- סינון רלוונטיות ותעדוף לידים B2B (תפקידים, תחומים ו-HR) ---

export type TargetDomainKey = "field_drivers" | "logistics" | "sales_cs"

export interface TargetDomainMatch {
  domain: TargetDomainKey
  priority: number
}

export interface LeadRelevanceResult {
  relevant: boolean
  reason?: string
  priority: number
  isHr: boolean
  targetDomain: TargetDomainKey | null
}

const HR_HEBREW_KEYWORDS = [
  "משאבי אנוש", "גיוס", "מגייס", "מגייסת",
  "רכזת גיוס", "רכז גיוס",
  "מנהל גיוס", "מנהלת גיוס",
  "מנהל משאבי אנוש", "מנהלת משאבי אנוש",
  'סמנכ"ל משאבי אנוש', "סמנכ״ל משאבי אנוש",
  "גיוס עובדים", "מחלקת גיוס", "איוש",
  "דרושים", "קריירה",
] as const

const HR_ENGLISH_PATTERNS = [
  /(?:^|[^a-z])hr(?:$|[^a-z])/i,
  /\bhrbp\b/i,
  /\bhuman resources\b/i,
  /\brecruit(?:ing|er|ment)?\b/i,
  /\btalent(?:\s+acquisition)?\b/i,
] as const

/** מזהה האם איש הקשר / המייל שייך למשאבי אנוש או גיוס עובדים */
export function isHrOrRecruitmentContact(input: {
  name?: string | null
  email?: string | null
  notes?: string | null
}): boolean {
  const email = (input.email || "").trim().toLowerCase()
  if (email && HR_EMAIL_PREFIXES.some((prefix) => email.startsWith(prefix))) {
    return true
  }

  const text = `${input.name || ""} ${input.notes || ""}`.trim()
  if (!text) return false

  const lowered = text.toLowerCase()
  if (HR_HEBREW_KEYWORDS.some((kw) => lowered.includes(kw))) {
    return true
  }
  return HR_ENGLISH_PATTERNS.some((re) => re.test(text))
}

const IRRELEVANT_ROLE_GROUPS: Array<{ reason: string; keywords?: readonly string[]; patterns?: readonly RegExp[] }> = [
  {
    reason: "תפקיד ניהול פרויקטים/ביצוע (לא HR/גיוס)",
    keywords: [
      "מנהל פרויקט", "מנהלת פרויקט", "מנהל פרויקטים", "מנהלת פרויקטים",
      "project manager",
      "מנהל עבודה", "מנהל אתר", "מנהל איזור ביצוע", "מנהל אזור ביצוע", "מנהל ביצוע",
      "site manager", "construction manager",
      "מהנדס ביצוע", "מהנדס אזרחי", 'סמנכ"ל הנדסה', "סמנכ״ל הנדסה",
    ],
  },
  {
    reason: "תפקיד כספים/רכש (לא HR/גיוס)",
    keywords: [
      "אחראי כספים", "אחראית כספים", "מנהל כספים", "מנהלת כספים",
      'סמנכ"ל כספים', "סמנכ״ל כספים",
      "מנהל רכש", "מנהלת רכש",
    ],
    // תוחם מילה ל"חשב/חשבת" כדי לא לפסול מילים כמו "מחשב" או "מחשבים"
    patterns: [/(?:^|[\s\-–—,/()״"׳'])חשב(?:ת)?(?:$|[\s\-–—,/()״"׳'])/],
  },
  {
    reason: "תפקיד שיווק/משפטי/אדריכלות (לא HR/גיוס)",
    keywords: [
      'סמנכ"ל שיווק', "סמנכ״ל שיווק", "מנהל שיווק", "מנהלת שיווק",
      "עורך דין", "עורכת דין", "עורכי דין",
      "שמאות", "אדריכל", "אדריכלות",
    ],
  },
]

/**
 * מזהה תפקידי שטח/ביצוע/פרויקטים/כספים/משפטי שאינם רלוונטיים לפניית גיוס B2B.
 * מחזיר null אם אותו טקסט מזוהה גם כ-HR/גיוס.
 */
export function detectIrrelevantRole(text: string | null | undefined): string | null {
  const raw = (text || "").trim()
  if (!raw) return null
  if (isHrOrRecruitmentContact({ name: raw })) return null

  const lowered = raw.toLowerCase()
  for (const group of IRRELEVANT_ROLE_GROUPS) {
    if (group.keywords?.some((kw) => lowered.includes(kw.toLowerCase()))) {
      return group.reason
    }
    if (group.patterns?.some((re) => re.test(raw))) {
      return group.reason
    }
  }
  return null
}

const TARGET_DOMAIN_KEYWORDS: Record<TargetDomainKey, { priority: number; keywords: readonly string[] }> = {
  field_drivers: {
    priority: 1,
    keywords: [
      "נהג שטח", "נהגי שטח", "נהג הפצה", "נהגי הפצה", "נהג חלוקה",
      "נהג משאית", "נהגי משאית", "נהג ב", "נהג ג", "נהגים",
      "הובלות", "הובלה", "הפצה", "בלדרות", "שליחויות", "משלוחים",
      "צי רכב", "רכב ותחבורה", "הובלות ומנופים",
      "fleet", "delivery", "courier", "transportation", "trucking",
      "mishloha", "משלוחה",
    ],
  },
  logistics: {
    priority: 2,
    keywords: [
      "לוגיסטיקה", "לוגיסטיקה ושילוח", "מחסן", "מחסנאי", "מחסנאים",
      'מרלו"ג', "מרלו״ג", "מרלוג", "שילוח", "אספקה", "ליקוט", "מלגזן",
      "logistics", "supply chain", "warehouse", "fulfillment",
    ],
  },
  sales_cs: {
    priority: 3,
    keywords: [
      "שירות לקוחות", "מוקד", "נציג שירות", "נציגי שירות",
      "מכירות", "מכירה", "מכירות וקמעונאות", "קמעונאות",
      "טלמרקטינג", "סוכן שטח", "סוכני שטח",
      "sales", "customer service", "call center", "retail",
    ],
  },
}

/** מזהה תחום יעד מועדף עבור 22JOBS: דגש מיוחד על נהגי שטח/הפצה, ואחריהם לוגיסטיקה ומכירות/שירות */
export function detectTargetDomain(input: {
  name?: string | null
  jobType?: string | null
  notes?: string | null
}): TargetDomainMatch | null {
  const combined = `${input.name || ""} ${input.jobType || ""} ${input.notes || ""}`.toLowerCase()
  if (!combined.trim()) return null

  const order: TargetDomainKey[] = ["field_drivers", "logistics", "sales_cs"]
  for (const domain of order) {
    const entry = TARGET_DOMAIN_KEYWORDS[domain]
    if (entry.keywords.some((kw) => combined.includes(kw.toLowerCase()))) {
      return { domain, priority: entry.priority }
    }
  }
  return null
}

/** תחום בנייה/נדל"ן/הנדסה אזרחית — נחסם תמיד, גם אם מדובר באיש קשר HR */
const ALWAYS_EXCLUDED_CONSTRUCTION_KEYWORDS = [
  "בנייה", "בניה", "בנייה ונדל״ן", 'בנייה ונדל"ן',
  "אתר בנייה", "אתרי בנייה", "יזמות ובנייה",
  "הנדסה אזרחית", "civil engineering", "construction",
  "קבלן", "קבלני", "התחדשות עירונית",
  'נדל"ן', "נדל״ן", "real estate",
  "תיווך", "שמאות", "אדריכלות",
  'מערכות מתע"ן', "מערכות מתע״ן", 'נת"ע', "נת״ע",
] as const

/** תחומים שאינם קהל יעד — נחסמים אלא אם יש התאמה מפורשת לתחום יעד (למשל Mishloha) */
const CONDITIONAL_EXCLUDED_SECTOR_KEYWORDS = [
  "הייטק וטכנולוגיה",
  "semiconductors",
  "defense & space",
  "management consulting",
  "פיננסים וביטוח",
  "הנהלת חשבונות",
  "משרדים וכספים",
  "בריאות ופארמה",
  "mobileye",
  "מובילאיי",
] as const

/** מזהה סקטור לא רלוונטי (בנייה/נדל"ן תמיד חסום; הייטק/פיננסים/בריאות חסומים אלא אם זוהה תחום יעד) */
export function detectExcludedSector(input: {
  name?: string | null
  jobType?: string | null
  notes?: string | null
  email?: string | null
  domain?: string | null
}): string | null {
  const combined = `${input.name || ""} ${input.jobType || ""} ${input.notes || ""} ${input.email || ""} ${input.domain || ""}`.toLowerCase()
  if (!combined.trim()) return null

  if (ALWAYS_EXCLUDED_CONSTRUCTION_KEYWORDS.some((kw) => combined.includes(kw.toLowerCase()))) {
    return "תחום בנייה/נדל״ן/הנדסה אזרחית (לא קהל יעד)"
  }

  if (CONDITIONAL_EXCLUDED_SECTOR_KEYWORDS.some((kw) => combined.includes(kw.toLowerCase()))) {
    if (!detectTargetDomain({ name: input.name, jobType: input.jobType, notes: input.notes })) {
      return "תחום לא רלוונטי (הייטק/פיננסים/ייעוץ/בריאות)"
    }
  }

  return null
}

const EXCLUSION_REASON_HEBREW: Record<LeadExclusionReason, string> = {
  excluded_domain: "דומיין מוחרג (מתחרה/לוח דרושים/ציבורי)",
  excluded_keyword: "חברה מוחרגת (כוח אדם/ממשלה/סיעוד)",
  junk_email: "כתובת מייל טכנית/לא תקינה",
}

const BASE_PRIORITY_BY_DOMAIN: Record<TargetDomainKey, number> = {
  field_drivers: 10,
  logistics: 20,
  sales_cs: 30,
}

export function emailOutreachPriority(relevance: Pick<LeadRelevanceResult, "isHr" | "priority">): number {
  // במיילים: כל אנשי ה-HR והגיוס קודמים לכולם (0..99), ואחריהם שאר הלידים הרלוונטיים (100+)
  return (relevance.isHr ? 0 : 100) + relevance.priority
}

/**
 * הערכת רלוונטיות ותעדוף אחודה לליד B2B (משותפת לגילוי, קליטה, הפעלת רשימה, חיוג ושליחת מיילים).
 * priority נמוך יותר = עדיפות גבוהה יותר (נהגי שטח + HR = 5, נהגי שטח = 10, לוגיסטיקה + HR = 15, ...).
 */
export function evaluateLeadRelevance(input: {
  name?: string | null
  email?: string | null
  jobType?: string | null
  notes?: string | null
  domain?: string | null
  website?: string | null
}): LeadRelevanceResult {
  const isHr = isHrOrRecruitmentContact({
    name: input.name,
    email: input.email,
    notes: input.notes,
  })
  const targetMatch = detectTargetDomain({
    name: input.name,
    jobType: input.jobType,
    notes: input.notes,
  })
  const targetDomain = targetMatch?.domain ?? null
  const basePriority = targetDomain ? BASE_PRIORITY_BY_DOMAIN[targetDomain] : 50
  const priority = isHr ? basePriority - 5 : basePriority

  const exclusion = evaluateLeadExclusion({
    name: input.name,
    email: input.email,
    domain: input.domain,
    website: input.website,
  })
  if (exclusion.excluded && exclusion.reason) {
    return {
      relevant: false,
      reason: EXCLUSION_REASON_HEBREW[exclusion.reason],
      priority,
      isHr,
      targetDomain,
    }
  }

  const sectorReason = detectExcludedSector({
    name: input.name,
    jobType: input.jobType,
    notes: input.notes,
    email: input.email,
    domain: input.domain,
  })
  if (sectorReason) {
    return {
      relevant: false,
      reason: sectorReason,
      priority,
      isHr,
      targetDomain,
    }
  }

  if (!isHr) {
    const roleReason = detectIrrelevantRole(`${input.name || ""} ${input.notes || ""}`)
    if (roleReason) {
      return {
        relevant: false,
        reason: roleReason,
        priority,
        isHr,
        targetDomain,
      }
    }
  }

  return {
    relevant: true,
    priority,
    isHr,
    targetDomain,
  }
}
