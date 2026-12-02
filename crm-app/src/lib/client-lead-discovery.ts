/**
 * מנוע גילוי והעשרה אוטומטי של חברות מגייסות ומגייסים בישראל עבור TWENTY2CRM.
 * תומך ב-3 מצבים:
 * 1. facebook_hiring — חיפוש פוסטים ציבוריים של "דרושים" בפייסבוק (כולל לפי תחום/עיר/שם חברה)
 * 2. company_lookup  — חיפוש ממוקד של חברה ספציפית (אתר רשמי + פייסבוק)
 * 3. web_hiring      — חיפוש אתרי חברות פרטיות מגייסות בישראל לפי תחום/עיר
 *
 * עובד באופן אוטומטי עם:
 * - Serper.dev API (אם SERPER_API_KEY מוגדר) + Gemini AI לניתוח וחילוץ חכם של פוסטים בעברית
 * - או Gemini Google Search Grounding (אם רק GEMINI_API_KEY מוגדר במערכת)
 */
import { GoogleGenerativeAI } from "@google/generative-ai"
import { isValidEmail } from "./client-outreach"
import { normalizeMobileForWhatsApp } from "./recontact-whatsapp"
import {
  evaluateLeadExclusion,
  isExcludedDomain,
  isExcludedText,
  normalizeDomain,
  normalizeIsraeliPhone,
  rankEmails,
} from "./client-lead-filter"

export type DiscoveryMode = "facebook_hiring" | "company_lookup" | "web_hiring"

export interface DiscoveryRequest {
  mode: DiscoveryMode
  query?: string
  city?: string
  limit?: number
}

export interface DiscoveredLead {
  companyName: string
  email: string | null
  phone: string | null
  secondaryPhone: string | null
  domain: string | null
  website: string | null
  sourceUrl: string
  hiringSignal: boolean
  sectorHint: string
  originChannel: "facebook" | "website"
  snippet?: string
}

export interface RawSearchHit {
  title: string
  link: string
  snippet: string
}

export interface DiscoveryRunResult {
  engineUsed: "serper+gemini" | "serper" | "gemini-search"
  searchedQueries: string[]
  leads: DiscoveredLead[]
}

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g
const PHONE_RE = /(?:\+?972[\-\s]?|0)(?:5[0-9]|7[2-9]|[23489])[\-\s]?\d{3}[\-\s]?\d{4}/g

const HIRING_SIGNALS = [
  "דרושים", "דרוש", "דרושה", "משרות פתוחות", "משרות פנויות", "קורות חיים", 'קו"ח',
  "מגייסים", "מגייסת", "הצטרפו לצוות", "קריירה", "careers", "open positions",
  "we are hiring", "send cv", "מחפשים עובדים",
]

const CONTACT_PATHS = ["", "/דרושים/", "/קריירה/", "/צור-קשר/", "/careers/", "/contact/"]

const PRIVATE_IP_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
  /^\[?::1\]?$/,
  /\.local$/i,
  /\.internal$/i,
]

/** הגנת SSRF — מוודא שהסריקה פונה אך ורק לאתרים ציבוריים ב-HTTP/HTTPS */
export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
    const host = parsed.hostname.toLowerCase()
    if (!host || !host.includes(".")) return false
    if (PRIVATE_IP_PATTERNS.some((re) => re.test(host))) return false
    return true
  } catch {
    return false
  }
}

/** בונה שאילתות Google מדויקות לפי מצב החיפוש, מילת המפתח/חברה והעיר */
export function buildDiscoveryQueries(req: DiscoveryRequest): string[] {
  const cleanQuery = (req.query || "").trim()
  const cleanCity = (req.city || "").trim()
  const cityPart = cleanCity ? ` "${cleanCity}"` : ""

  if (req.mode === "facebook_hiring") {
    const topicPart = cleanQuery ? ` "${cleanQuery}"` : ' ("לוגיסטיקה" OR "מחסנאי" OR "נהג" OR "מכירות" OR "מפעל" OR "טכנאי")'
    return [
      `site:facebook.com "דרושים"${topicPart}${cityPart} ("קורות חיים" OR "קו\\"ח" OR "05") -alljobs -drushim -jobmaster -manpower -danel`,
      `site:facebook.com ("מחפשים עובדים" OR "מגייסים")${topicPart}${cityPart} ("@" OR "05" OR "וואטסאפ") -manpower -danel -tigbur`,
    ]
  }

  if (req.mode === "company_lookup") {
    const target = cleanQuery || "לוגיסטיקה"
    return [
      `"${target}"${cityPart} ("דרושים" OR "קריירה" OR "צור קשר" OR "קורות חיים") -alljobs -drushim -jobmaster`,
      `site:facebook.com "${target}"${cityPart} ("דרושים" OR "מגייסים" OR "קורות חיים" OR "משרה")`,
    ]
  }

  // web_hiring
  const topicPart = cleanQuery
    ? ` "${cleanQuery}"`
    : ' ("מחסנאי" OR "מלגזן" OR "נהג" OR "מפעל" OR "מכונאי" OR "מכירות")'
  return [
    `site:co.il "דרושים"${topicPart}${cityPart} "קורות חיים" -alljobs -drushim -jobmaster -manpower -danel -tigbur`,
    `site:co.il "משרות פתוחות"${topicPart}${cityPart} ("טלפון" OR "מייל" OR "קורות חיים") -alljobs -drushim -jobmaster`,
  ]
}

/** מחלץ מיילים וטלפונים (נייד קודם) מתוך טקסט חופשי כמו פוסט פייסבוק או דף אתר */
export function extractContactsFromText(
  text: string,
  companyDomain?: string | null
): { email: string | null; phone: string | null; secondaryPhone: string | null } {
  const rawEmails = text.match(EMAIL_RE) || []
  const validEmails = rawEmails.filter((e) => isValidEmail(e))
  const rankedEmails = rankEmails(validEmails, companyDomain)

  const rawPhones = text.match(PHONE_RE) || []
  const mobiles: string[] = []
  const landlines: string[] = []

  for (const raw of rawPhones) {
    const parsed = normalizeIsraeliPhone(raw)
    if (!parsed) continue
    if (parsed.isMobile) {
      const wa = normalizeMobileForWhatsApp(parsed.localDigits) || parsed.formatted
      if (!mobiles.includes(wa)) mobiles.push(wa)
    } else if (!landlines.includes(parsed.formatted)) {
      landlines.push(parsed.formatted)
    }
  }

  const phone = mobiles[0] || landlines[0] || null
  const secondaryPhone = mobiles[0] ? (landlines[0] || mobiles[1] || null) : (landlines[1] || null)

  return {
    email: rankedEmails[0] || null,
    phone,
    secondaryPhone,
  }
}

function cleanCompanyNameFromTitle(title: string, fallback: string): string {
  const cleaned = title
    .replace(/\s*[-|–—]\s*Facebook.*$/i, "")
    .replace(/\s*\|\s*פייסבוק.*$/i, "")
    .split(/[|\-–—]/)[0]
    .trim()
  return cleaned.length >= 2 ? cleaned.slice(0, 120) : fallback
}

async function searchViaSerper(queries: string[], apiKey: string, numPerQuery: number): Promise<RawSearchHit[]> {
  const hits: RawSearchHit[] = []
  const seenUrls = new Set<string>()

  for (const q of queries) {
    try {
      const res = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "X-API-KEY": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          q,
          gl: "il",
          hl: "iw",
          num: Math.min(Math.max(numPerQuery, 10), 20),
        }),
        signal: AbortSignal.timeout(15000),
      })
      if (!res.ok) {
        console.warn(`[client-lead-discovery] Serper HTTP ${res.status}`)
        continue
      }
      const data = await res.json()
      const organic = Array.isArray(data?.organic) ? data.organic : []
      for (const item of organic) {
        const link = typeof item?.link === "string" ? item.link.trim() : ""
        if (!link || seenUrls.has(link)) continue
        seenUrls.add(link)
        hits.push({
          title: typeof item?.title === "string" ? item.title : "",
          link,
          snippet: typeof item?.snippet === "string" ? item.snippet : "",
        })
      }
    } catch (err) {
      console.warn("[client-lead-discovery] Serper fetch error:", err)
    }
  }

  return hits
}

interface GeminiExtractedItem {
  hitIndex?: number
  companyName?: string
  email?: string | null
  phone?: string | null
  website?: string | null
  sectorHint?: string | null
  isStaffingOrGov?: boolean
  hiringSignal?: boolean
}

function extractJsonArrayFromText(raw: string): GeminiExtractedItem[] {
  const cleaned = raw.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim()
  const start = cleaned.indexOf("[")
  const end = cleaned.lastIndexOf("]")
  if (start === -1 || end === -1 || end <= start) return []
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/**
 * משתמש ב-Gemini שכבר מחובר במערכת כדי לנתח תוצאות פייסבוק/גוגל בעברית:
 * מחלץ שם חברה מדויק (לא טקסט הפוסט), מייל, טלפון, תחום ומסנן חברות כוח אדם/השמה.
 */
async function structureHitsWithGemini(
  hits: RawSearchHit[],
  req: DiscoveryRequest,
  geminiApiKey: string
): Promise<Map<number, GeminiExtractedItem>> {
  const map = new Map<number, GeminiExtractedItem>()
  if (hits.length === 0) return map

  try {
    const genAI = new GoogleGenerativeAI(geminiApiKey)
    const model = genAI.getGenerativeModel({
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    })

    const compactHits = hits.slice(0, 30).map((h, i) => ({
      hitIndex: i,
      title: h.title.slice(0, 180),
      link: h.link.slice(0, 220),
      snippet: h.snippet.slice(0, 350),
    }))

    const prompt = `אתה מומחה לגיוס לקוחות B2B בישראל עבור חברת השמה (22JOBS).
נתח את תוצאות החיפוש הבאות (מצב: ${req.mode}, חיפוש: "${req.query || ""}", עיר: "${req.city || ""}").
עבור כל תוצאה, חלץ JSON array בלבד (ללא טקסט נוסף) עם השדות:
- hitIndex (מספר)
- companyName (שם החברה/המעסיק הנקי בלבד, ללא מילים כמו "דרושים" או "Facebook")
- email (מייל גיוס/קשר אם מופיע, אחרת null)
- phone (טלפון ישראלי אם מופיע, עדיפות לנייד 05X, אחרת null)
- website (אתר החברה אם מופיע ואינו facebook.com, אחרת null)
- sectorHint (תחום קצר בעברית, למשל "לוגיסטיקה", "מוסכים", "תעשייה")
- isStaffingOrGov (true אם זו חברת כוח אדם/השמה/לוח דרושים/רשות ממשלתית/סיעוד, אחרת false)
- hiringSignal (true אם יש עדות לגיוס עובדים פעיל)

תוצאות:
${JSON.stringify(compactHits)}`

    const result = await model.generateContent(prompt)
    const text = result.response.text()
    const items = extractJsonArrayFromText(text)
    for (const item of items) {
      if (typeof item.hitIndex === "number") {
        map.set(item.hitIndex, item)
      }
    }
  } catch (err) {
    console.warn("[client-lead-discovery] Gemini structuring fallback to regex:", err)
  }

  return map
}

/**
 * Fallback אוטונומי מלא כשאין SERPER_API_KEY:
 * משתמש ב-Gemini עם Google Search Grounding (חיפוש חי בגוגל מתוך Gemini API שכבר מחובר במערכת).
 */
async function discoverViaGeminiSearchGrounding(
  req: DiscoveryRequest,
  queries: string[],
  geminiApiKey: string
): Promise<DiscoveredLead[]> {
  const modelName = process.env.GEMINI_MODEL || "gemini-2.5-flash"
  const limit = Math.min(Math.max(req.limit || 15, 5), 25)
  const modeDesc =
    req.mode === "facebook_hiring"
      ? "חפש בפייסבוק (facebook.com) פוסטים ציבוריים של חברות ומגייסים בישראל שמפרסמים דרושים"
      : req.mode === "company_lookup"
        ? `חפש מידע על החברה "${req.query || ""}" בישראל — אתר רשמי, פוסטי דרושים בפייסבוק, מייל HR וטלפון`
        : "חפש אתרי חברות פרטיות מגייסות בישראל (co.il) עם משרות פתוחות"

  const prompt = `${modeDesc}.
שאילתות מנחות: ${queries.join(" | ")}
תחום/חברה: ${req.query || "כללי (לוגיסטיקה, תעשייה, רכב, מכירות)"}
עיר/אזור: ${req.city || "ישראל"}

חובה:
- החזר רק חברות פרטיות אמיתיות שמצאת בחיפוש (ללא חברות כוח אדם/השמה כמו מנפאואר/דנאל/תיגבור, ללא לוחות דרושים, ללא עיריות/ממשלה/סיעוד).
- החזר אך ורק כתובות מייל וטלפונים שבאמת מופיעים בתוצאות החיפוש — לעולם אל תמציא מייל או טלפון!
- החזר JSON array של עד ${limit} חברות בלבד (ללא טקסט מסביב), במבנה:
[{"companyName":"...","email":null,"phone":null,"website":null,"sourceUrl":"...","sectorHint":"...","hiringSignal":true,"originChannel":"facebook"|"website"}]`

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": geminiApiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.1 },
    }),
    signal: AbortSignal.timeout(30000),
  })

  if (!res.ok) {
    throw new Error(`Gemini Search Grounding HTTP ${res.status}`)
  }

  const payload = await res.json()
  const text: string =
    payload?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p.text || "")
      .join("\n") || ""

  const items = extractJsonArrayFromText(text)
  const leads: DiscoveredLead[] = []

  for (const raw of items) {
    const companyName = (raw.companyName || "").trim()
    const email = raw.email && isValidEmail(raw.email) ? raw.email.trim().toLowerCase() : null
    const phoneParsed = raw.phone ? normalizeIsraeliPhone(raw.phone) : null
    const phone = phoneParsed
      ? (phoneParsed.isMobile ? (normalizeMobileForWhatsApp(phoneParsed.localDigits) || phoneParsed.formatted) : phoneParsed.formatted)
      : null

    if (!companyName || (!email && !phone)) continue

    const website = typeof raw.website === "string" && isSafePublicHttpUrl(raw.website) ? raw.website : null
    const domain = website ? normalizeDomain(website) : null
    const sourceUrl =
      typeof (raw as { sourceUrl?: string }).sourceUrl === "string" &&
      isSafePublicHttpUrl((raw as { sourceUrl?: string }).sourceUrl || "")
        ? (raw as { sourceUrl: string }).sourceUrl
        : (website || "https://www.google.com")

    const exclusion = evaluateLeadExclusion({
      name: companyName,
      email,
      domain,
      website,
    })
    if (exclusion.excluded) continue

    leads.push({
      companyName,
      email,
      phone,
      secondaryPhone: null,
      domain,
      website,
      sourceUrl,
      hiringSignal: raw.hiringSignal !== false,
      sectorHint: (raw.sectorHint || req.query || "").trim().slice(0, 80),
      originChannel:
        (raw as { originChannel?: string }).originChannel === "facebook" ||
        sourceUrl.toLowerCase().includes("facebook.com")
          ? "facebook"
          : "website",
    })
  }

  return leads
}

/** סורק בצורה בטוחה עד 3 עמודים באתר חברה פרטית לחילוץ מייל HR וטלפון */
async function enrichWebsiteLight(
  websiteUrl: string,
  domain: string
): Promise<{ email: string | null; phone: string | null; secondaryPhone: string | null; hiringSignal: boolean; excludedByText: boolean }> {
  const collectedText: string[] = []
  let pagesFetched = 0

  for (const path of CONTACT_PATHS) {
    if (pagesFetched >= 3) break
    let targetUrl: string
    try {
      targetUrl = path ? new URL(path, `https://${domain}`).toString() : websiteUrl
    } catch {
      continue
    }
    if (!isSafePublicHttpUrl(targetUrl)) continue

    try {
      const res = await fetch(targetUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Twenty2CRMBot/1.0)",
          "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(6000),
      })
      if (!res.ok) continue
      const ct = res.headers.get("content-type") || ""
      if (!ct.toLowerCase().includes("text/html")) continue

      const html = (await res.text()).slice(0, 120000)
      pagesFetched += 1
      // חילוץ mailto/tel + הסרת תגיות HTML
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
      collectedText.push(text.slice(0, 20000))

      const quick = extractContactsFromText(collectedText.join(" "), domain)
      if (quick.email && quick.phone) break
    } catch {
      // timeout / network error on single page — continue
    }
  }

  const fullText = collectedText.join(" ")
  const contacts = extractContactsFromText(fullText, domain)
  const lowered = fullText.toLowerCase()
  const hiringSignal = HIRING_SIGNALS.some((sig) => lowered.includes(sig))
  const excludedByText = fullText.length > 0 && isExcludedText(fullText.slice(0, 4000))

  return { ...contacts, hiringSignal, excludedByText }
}

/**
 * מריץ את כל תהליך הגילוי האוטומטי מקצה לקצה.
 */
export async function runAutonomousLeadDiscovery(
  req: DiscoveryRequest,
  options?: {
    serperApiKey?: string
    geminiApiKey?: string
    existingDomains?: Set<string>
    existingEmails?: Set<string>
  }
): Promise<DiscoveryRunResult> {
  const serperApiKey = (options?.serperApiKey ?? process.env.SERPER_API_KEY ?? "").trim()
  const geminiApiKey = (options?.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "").trim()
  const limit = Math.min(Math.max(req.limit || 15, 5), 30)
  const queries = buildDiscoveryQueries(req)

  if (!serperApiKey && !geminiApiKey) {
    throw new Error("חסר SERPER_API_KEY או GEMINI_API_KEY במערכת להרצת גילוי אוטומטי")
  }

  // אם אין SERPER_API_KEY, עובדים ישירות דרך Gemini Search Grounding שכבר מחובר במערכת
  if (!serperApiKey && geminiApiKey) {
    const leads = await discoverViaGeminiSearchGrounding(req, queries, geminiApiKey)
    return {
      engineUsed: "gemini-search",
      searchedQueries: queries,
      leads: leads.slice(0, limit),
    }
  }

  const rawHits = await searchViaSerper(queries, serperApiKey, Math.min(limit, 20))
  const geminiMap = geminiApiKey
    ? await structureHitsWithGemini(rawHits, req, geminiApiKey)
    : new Map<number, GeminiExtractedItem>()

  const leads: DiscoveredLead[] = []
  const seenKeys = new Set<string>()
  const existingDomains = options?.existingDomains || new Set<string>()
  const existingEmails = options?.existingEmails || new Set<string>()

  // הפרדה בין תוצאות פייסבוק (חילוץ ישיר מה-snippet + Gemini) לאתרי חברות (העשרה מקבילית)
  const webCandidates: Array<{ hit: RawSearchHit; idx: number; domain: string; ai?: GeminiExtractedItem }> = []

  for (let idx = 0; idx < rawHits.length; idx += 1) {
    if (leads.length >= limit) break
    const hit = rawHits[idx]
    const ai = geminiMap.get(idx)
    if (ai?.isStaffingOrGov) continue

    const domain = normalizeDomain(hit.link)
    const isFacebookHit = domain === "facebook.com" || domain.endsWith(".facebook.com")

    if (isFacebookHit) {
      // במצב פייסבוק או חיפוש חברה — פייסבוק הוא מקור הגילוי (לא דומיין מוחרג)
      if (req.mode === "web_hiring") continue
      const combined = `${hit.title} ${hit.snippet}`
      if (isExcludedText(combined)) continue

      const regexContacts = extractContactsFromText(combined)
      const aiEmail = ai?.email && isValidEmail(ai.email) ? ai.email.toLowerCase() : null
      const aiPhoneParsed = ai?.phone ? normalizeIsraeliPhone(ai.phone) : null
      const aiPhone = aiPhoneParsed
        ? (aiPhoneParsed.isMobile ? (normalizeMobileForWhatsApp(aiPhoneParsed.localDigits) || aiPhoneParsed.formatted) : aiPhoneParsed.formatted)
        : null

      const email = aiEmail || regexContacts.email
      const phone = aiPhone || regexContacts.phone
      if (!email && !phone) continue

      const companyName = (ai?.companyName || "").trim() || cleanCompanyNameFromTitle(hit.title, "מגייס מפייסבוק")
      const siteUrl = ai?.website && isSafePublicHttpUrl(ai.website) ? ai.website : null
      const siteDomain = siteUrl ? normalizeDomain(siteUrl) : null

      const exclusion = evaluateLeadExclusion({
        name: companyName,
        email,
        domain: siteDomain,
        website: siteUrl,
      })
      if (exclusion.excluded) continue

      if (email && existingEmails.has(email)) continue
      if (siteDomain && existingDomains.has(siteDomain)) continue

      const dedupeKey = email || phone || companyName.toLowerCase()
      if (seenKeys.has(dedupeKey)) continue
      seenKeys.add(dedupeKey)

      leads.push({
        companyName,
        email,
        phone,
        secondaryPhone: regexContacts.secondaryPhone,
        domain: siteDomain,
        website: siteUrl,
        sourceUrl: hit.link,
        hiringSignal: ai?.hiringSignal !== false,
        sectorHint: (ai?.sectorHint || req.query || "פייסבוק דרושים").trim().slice(0, 80),
        originChannel: "facebook",
        snippet: hit.snippet.slice(0, 200),
      })
      continue
    }

    // אתר חברה רגיל
    if (!domain || isExcludedDomain(domain) || existingDomains.has(domain)) continue
    if (isExcludedText(`${hit.title} ${hit.snippet}`)) continue
    webCandidates.push({ hit, idx, domain, ai })
  }

  // העשרה מקבילית מוגבלת (5 במקביל) לאתרי חברות עד הגעה ל-limit
  const remainingSlots = Math.max(0, limit - leads.length)
  const toEnrich = webCandidates.slice(0, Math.min(remainingSlots * 2, 20))
  const batchSize = 5

  for (let i = 0; i < toEnrich.length && leads.length < limit; i += batchSize) {
    const batch = toEnrich.slice(i, i + batchSize)
    const enrichedResults = await Promise.all(
      batch.map(async ({ hit, domain, ai }) => {
        const snippetContacts = extractContactsFromText(`${hit.title} ${hit.snippet}`, domain)
        const siteData = await enrichWebsiteLight(hit.link, domain)
        if (siteData.excludedByText) return null

        const aiEmail = ai?.email && isValidEmail(ai.email) ? ai.email.toLowerCase() : null
        const email = siteData.email || aiEmail || snippetContacts.email
        const phone = siteData.phone || snippetContacts.phone
        if (!email && !phone) return null

        const companyName = (ai?.companyName || "").trim() || cleanCompanyNameFromTitle(hit.title, domain)
        const exclusion = evaluateLeadExclusion({
          name: companyName,
          email,
          domain,
          website: `https://${domain}`,
        })
        if (exclusion.excluded) return null
        if (email && existingEmails.has(email)) return null

        return {
          companyName,
          email,
          phone,
          secondaryPhone: siteData.secondaryPhone || snippetContacts.secondaryPhone,
          domain,
          website: `https://${domain}`,
          sourceUrl: hit.link,
          hiringSignal: siteData.hiringSignal || ai?.hiringSignal === true,
          sectorHint: (ai?.sectorHint || req.query || "").trim().slice(0, 80),
          originChannel: "website" as const,
        }
      })
    )

    for (const item of enrichedResults) {
      if (!item || leads.length >= limit) continue
      const key = item.domain || item.email || item.phone || item.companyName
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      leads.push(item)
    }
  }

  return {
    engineUsed: geminiApiKey ? "serper+gemini" : "serper",
    searchedQueries: queries,
    leads,
  }
}
