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
  evaluateLeadRelevance,
  isExcludedDomain,
  isExcludedText,
  normalizeDomain,
  normalizeIsraeliPhone,
  rankEmails,
} from "./client-lead-filter"

export type DiscoveryMode = "facebook_hiring" | "linkedin_hiring" | "company_lookup" | "web_hiring"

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
  originChannel: "facebook" | "linkedin" | "website"
  snippet?: string
}

export interface RawSearchHit {
  title: string
  link: string
  snippet: string
}

export interface DiscoveryRunResult {
  engineUsed: "serper+gemini" | "serper" | "gemini-search" | "web-search+gemini" | "web-search"
  searchedQueries: string[]
  leads: DiscoveredLead[]
  diagnostics?: {
    rawHitsCount: number
    webCandidatesCount: number
    sampleDomains?: string[]
    skipReasons?: Record<string, number>
  }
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

const DISCOVERY_NEGATIVE_TERMS = '-בנייה -"מנהל פרויקטים" -"אתר בנייה" -"הנדסה אזרחית"'

/** בונה שאילתות Google מדויקות לפי מצב החיפוש, מילת המפתח/חברה והעיר */
export function buildDiscoveryQueries(req: DiscoveryRequest): string[] {
  const cleanQuery = (req.query || "").trim()
  const cleanCity = (req.city || "").trim()
  const cityPart = cleanCity ? ` ${cleanCity}` : ""

  if (req.mode === "facebook_hiring") {
    const topicPart = cleanQuery
      ? ` ${cleanQuery}`
      : ' ("נהגי שטח" OR "נהג הפצה" OR לוגיסטיקה OR "שירות לקוחות" OR מכירות)'
    return [
      `site:facebook.com "דרושים" ("HR" OR "משאבי אנוש" OR "גיוס" OR "קורות חיים")${topicPart}${cityPart} -manpower -danel -alljobs ${DISCOVERY_NEGATIVE_TERMS}`,
      `site:facebook.com "דרושים" ("05" OR "וואטסאפ" OR "לשליחת")${topicPart}${cityPart} -manpower -danel ${DISCOVERY_NEGATIVE_TERMS}`,
    ]
  }

  if (req.mode === "linkedin_hiring") {
    const topicPart = cleanQuery
      ? ` ${cleanQuery}`
      : ' ("field driver" OR delivery OR logistics OR "customer service" OR sales)'
    const loc = cleanCity || "Israel"
    return [
      `site:il.linkedin.com/company${topicPart} ${loc} -manpower -danel ${DISCOVERY_NEGATIVE_TERMS}`,
      `site:linkedin.com/in ("HR" OR "משאבי אנוש" OR "גיוס")${topicPart} ${loc} -manpower -danel ${DISCOVERY_NEGATIVE_TERMS}`,
    ]
  }

  if (req.mode === "company_lookup") {
    const target = cleanQuery || "לוגיסטיקה"
    return [
      `"${target}"${cityPart} site:co.il -alljobs -drushim -jobmaster`,
      `site:facebook.com "${target}"${cityPart}`,
    ]
  }

  // web_hiring — שאילתות שמחזירות אתרי חברות ישירים (.co.il) בלי להפעיל את Google Jobs widget
  const topicPart = cleanQuery
    ? ` ${cleanQuery}`
    : ' ("נהגי שטח" OR "נהגי הפצה" OR הובלות OR לוגיסטיקה OR "שירות לקוחות" OR מכירות)'
  return [
    `site:co.il ("משאבי אנוש" OR "גיוס" OR "קריירה")${topicPart}${cityPart} -alljobs -drushim -jobmaster -manpower -danel -tigbur ${DISCOVERY_NEGATIVE_TERMS}`,
    `site:co.il "קורות חיים" "צור קשר"${topicPart}${cityPart} -alljobs -drushim -jobmaster -manpower -danel -tigbur ${DISCOVERY_NEGATIVE_TERMS}`,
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

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function resolveDuckDuckGoHref(rawHref: string): string {
  const decoded = decodeHtmlEntities(rawHref)
  try {
    const full = decoded.startsWith("//") ? `https:${decoded}` : decoded
    const parsed = new URL(full, "https://html.duckduckgo.com")
    const uddg = parsed.searchParams.get("uddg")
    if (uddg && isSafePublicHttpUrl(uddg)) return uddg
    if (isSafePublicHttpUrl(parsed.toString()) && !parsed.hostname.includes("duckduckgo.com")) {
      return parsed.toString()
    }
  } catch {
    // ignore malformed href
  }
  return ""
}

/**
 * חיפוש אינטרנט ציבורי חינמי ללא מפתח API (DuckDuckGo HTML) כ-fallback אוטומטי
 * כש-SERPER_API_KEY אינו מוגדר או כש-Gemini Search Grounding נתקל במגבלת מכסה.
 */
async function searchViaDuckDuckGoHtml(queries: string[]): Promise<RawSearchHit[]> {
  const hits: RawSearchHit[] = []
  const seenUrls = new Set<string>()

  for (const q of queries) {
    try {
      const res = await fetch("https://html.duckduckgo.com/html/", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
        },
        body: new URLSearchParams({ q, kl: "il-he" }).toString(),
        signal: AbortSignal.timeout(15000),
      })
      if (!res.ok) continue
      const html = await res.text()

      // פירוק בלוקים של תוצאות חיפוש
      const blocks = html.split(/class="result\s+results_links/i).slice(1)
      for (const block of blocks) {
        const linkMatch = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
        if (!linkMatch) continue
        const link = resolveDuckDuckGoHref(linkMatch[1])
        if (!link || seenUrls.has(link)) continue
        seenUrls.add(link)

        const title = decodeHtmlEntities(linkMatch[2].replace(/<[^>]+>/g, " "))
        const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i)
        const snippet = snippetMatch
          ? decodeHtmlEntities(snippetMatch[1].replace(/<[^>]+>/g, " "))
          : ""

        hits.push({ title, link, snippet })
      }
    } catch (err) {
      console.warn("[client-lead-discovery] DuckDuckGo fetch error:", err)
    }
  }

  return hits
}

async function unwrapGoogleGotoUrl(rawUrl: string): Promise<string> {
  if (!/^https?:\/\/(?:www\.)?google\.[^/]+\/(?:goto|url)\?/i.test(rawUrl)) {
    return rawUrl
  }
  try {
    const parsed = new URL(rawUrl)
    const directQ = parsed.searchParams.get("q") || parsed.searchParams.get("url")
    if (directQ && isSafePublicHttpUrl(directQ)) return directQ
    const res = await fetch(rawUrl, {
      method: "HEAD",
      redirect: "manual",
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      signal: AbortSignal.timeout(4000),
    })
    const loc = res.headers.get("location")
    if (loc && isSafePublicHttpUrl(loc) && !/google\./i.test(new URL(loc).hostname)) {
      return loc
    }
  } catch {
    // ignore unwrap failures
  }
  return rawUrl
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
          hl: "he",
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
      const unwrapped = await Promise.all(
        organic.map(async (item: { link?: string; title?: string; snippet?: string }) => {
          const rawLink = typeof item?.link === "string" ? item.link.trim() : ""
          if (!rawLink) return null
          const link = await unwrapGoogleGotoUrl(rawLink)
          return {
            title: typeof item?.title === "string" ? item.title : "",
            link,
            snippet: typeof item?.snippet === "string" ? item.snippet : "",
          }
        })
      )
      for (const hit of unwrapped) {
        if (!hit || seenUrls.has(hit.link)) continue
        seenUrls.add(hit.link)
        hits.push(hit)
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
- isStaffingOrGov (סמן true אך ורק אם האתר/העסק עצמו הוא חברת כוח אדם/השמה, לוח משרות כללי, רשות ממשלתית או סיעוד. שים לב: דף "דרושים" באתר של חברה פרטית רגילה כמו חברת לוגיסטיקה, מפעל, יבואן, מוסך או רשת הוא הלקוח שאנחנו מחפשים -> סמן false!)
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
 * משתמש ב-Gemini עם Google Search Grounding (חיפוש חי בגוגל מתוך Gemini API שכבר מחובר במערכת),
 * ובמידת הצורך משלים מיילים/טלפונים בסריקה בטוחה של אתרי החברות שנמצאו.
 */
async function discoverViaGeminiSearchGrounding(
  req: DiscoveryRequest,
  queries: string[],
  geminiApiKey: string
): Promise<DiscoveredLead[]> {
  const candidateModels = Array.from(
    new Set([
      (process.env.GEMINI_MODEL || "").trim(),
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.5-pro",
    ].filter(Boolean))
  )

  const limit = Math.min(Math.max(req.limit || 15, 5), 25)
  const modeDesc =
    req.mode === "facebook_hiring"
      ? "חפש בפייסבוק (facebook.com) ובגוגל פוסטים ומודעות ציבוריות של חברות פרטיות בישראל שמפרסמות דרושים"
      : req.mode === "company_lookup"
        ? `חפש מידע על החברה "${req.query || ""}" בישראל — אתר רשמי, פוסטי דרושים בפייסבוק, מייל HR וטלפון`
        : "חפש אתרי חברות פרטיות מגייסות בישראל (co.il) עם משרות פתוחות"

  const prompt = `${modeDesc}.
תחום/חברה: ${req.query || "לוגיסטיקה, מחסנים, תעשייה, רכב, מכירות"}
עיר/אזור: ${req.city || "ישראל"}

חובה:
- החזר רק חברות פרטיות אמיתיות שמצאת בחיפוש (ללא חברות כוח אדם/השמה כמו מנפאואר/דנאל/תיגבור, ללא לוחות דרושים כמו alljobs/drushim, ללא עיריות/ממשלה/סיעוד).
- אם מצאת אתר רשמי של החברה — ציין אותו ב-website גם אם לא הופיע מייל ישירות בתוצאה.
- החזר אך ורק כתובות מייל וטלפונים שבאמת מופיעים בתוצאות החיפוש — לעולם אל תמציא מייל או טלפון!
- החזר JSON array של עד ${limit} חברות בלבד (ללא טקסט מסביב), במבנה:
[{"companyName":"...","email":null,"phone":null,"website":"https://...","sourceUrl":"https://...","sectorHint":"...","hiringSignal":true,"originChannel":"facebook"|"website"}]`

  let payload: Record<string, unknown> | null = null
  let lastErrorSummary = ""

  for (const modelName of candidateModels) {
    try {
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
        signal: AbortSignal.timeout(45000),
      })

      if (!res.ok) {
        const errBody = await res.text().catch(() => "")
        const cleanMsg = errBody.slice(0, 180).replace(/\s+/g, " ")
        lastErrorSummary = `${modelName} HTTP ${res.status}: ${cleanMsg}`
        console.warn(`[client-lead-discovery] ${lastErrorSummary}`)
        continue
      }

      payload = (await res.json()) as Record<string, unknown>
      break
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      lastErrorSummary = `${modelName} error: ${msg.slice(0, 120)}`
      console.warn(`[client-lead-discovery] ${lastErrorSummary}`)
    }
  }

  if (!payload) {
    throw new Error(`GEMINI_SEARCH_FAILED: ${lastErrorSummary || "no response"}`)
  }

  const candidatesArr = Array.isArray(payload.candidates) ? payload.candidates : []
  const firstCandidate = candidatesArr[0] as {
    content?: { parts?: Array<{ text?: string }> }
  } | undefined

  const text: string =
    firstCandidate?.content?.parts
      ?.map((p) => p.text || "")
      .join("\n") || ""

  const items = extractJsonArrayFromText(text)
  const leads: DiscoveredLead[] = []
  const sitesToEnrich: Array<{
    companyName: string
    website: string
    domain: string
    sourceUrl: string
    sectorHint: string
    hiringSignal: boolean
    originChannel: "facebook" | "website"
  }> = []

  for (const raw of items) {
    const companyName = (raw.companyName || "").trim()
    if (!companyName) continue

    const email = raw.email && isValidEmail(raw.email) ? raw.email.trim().toLowerCase() : null
    const phoneParsed = raw.phone ? normalizeIsraeliPhone(raw.phone) : null
    const phone = phoneParsed
      ? (phoneParsed.isMobile ? (normalizeMobileForWhatsApp(phoneParsed.localDigits) || phoneParsed.formatted) : phoneParsed.formatted)
      : null

    const rawWebsite = typeof raw.website === "string" ? raw.website.trim() : ""
    const website = rawWebsite && isSafePublicHttpUrl(rawWebsite) ? rawWebsite : null
    const domain = website ? normalizeDomain(website) : null
    const rawSource = typeof (raw as { sourceUrl?: string }).sourceUrl === "string"
      ? (raw as { sourceUrl: string }).sourceUrl.trim()
      : ""
    const sourceUrl = rawSource && isSafePublicHttpUrl(rawSource)
      ? rawSource
      : (website || "https://www.google.com")

    const sectorHint = (raw.sectorHint || req.query || "").trim().slice(0, 80)
    const relevance = evaluateLeadRelevance({
      name: companyName,
      email,
      jobType: sectorHint,
      domain,
      website,
    })
    if (!relevance.relevant) continue

    const originChannel: "facebook" | "website" =
      (raw as { originChannel?: string }).originChannel === "facebook" ||
      sourceUrl.toLowerCase().includes("facebook.com")
        ? "facebook"
        : "website"
    const hiringSignal = raw.hiringSignal !== false

    if (!email && !phone) {
      if (website && domain && !isExcludedDomain(domain)) {
        sitesToEnrich.push({
          companyName,
          website,
          domain,
          sourceUrl,
          sectorHint,
          hiringSignal,
          originChannel,
        })
      }
      continue
    }

    leads.push({
      companyName,
      email,
      phone,
      secondaryPhone: null,
      domain,
      website,
      sourceUrl,
      hiringSignal,
      sectorHint,
      originChannel,
    })
  }

  // השלמת מיילים/טלפונים מאתרי החברות שנמצאו ללא פרטי קשר ישירים
  const enrichBatch = sitesToEnrich.slice(0, Math.max(0, limit - leads.length))
  if (enrichBatch.length > 0) {
    const enriched = await Promise.all(
      enrichBatch.map(async (entry) => {
        const siteData = await enrichWebsiteLight(entry.website, entry.domain)
        if (siteData.excludedByText) return null
        if (!siteData.email && !siteData.phone) return null
        const relevance = evaluateLeadRelevance({
          name: entry.companyName,
          email: siteData.email,
          jobType: entry.sectorHint,
          domain: entry.domain,
          website: entry.website,
        })
        if (!relevance.relevant) return null
        return {
          companyName: entry.companyName,
          email: siteData.email,
          phone: siteData.phone,
          secondaryPhone: siteData.secondaryPhone,
          domain: entry.domain,
          website: entry.website,
          sourceUrl: entry.sourceUrl,
          hiringSignal: entry.hiringSignal || siteData.hiringSignal,
          sectorHint: entry.sectorHint,
          originChannel: entry.originChannel,
        } satisfies DiscoveredLead
      })
    )
    for (const item of enriched) {
      if (item && leads.length < limit) leads.push(item)
    }
  }

  leads.sort(
    (a, b) =>
      evaluateLeadRelevance({
        name: a.companyName,
        email: a.email,
        jobType: a.sectorHint,
        notes: a.snippet,
        domain: a.domain,
        website: a.website,
      }).priority -
      evaluateLeadRelevance({
        name: b.companyName,
        email: b.email,
        jobType: b.sectorHint,
        notes: b.snippet,
        domain: b.domain,
        website: b.website,
      }).priority
  )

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

      const html = (await res.text()).slice(0, 180000)
      pagesFetched += 1
      // חילוץ קישורי mailto:, tel:, ו-wa.me לפני הסרת תגיות HTML
      const hrefTokens: string[] = []
      for (const m of html.matchAll(/mailto:([^"'\s?<>&#]+)/gi)) {
        if (m[1]) hrefTokens.push(decodeURIComponent(m[1]))
      }
      for (const m of html.matchAll(/tel:([^"'\s?<>&#]+)/gi)) {
        if (m[1]) hrefTokens.push(m[1])
      }
      for (const m of html.matchAll(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(\+?9725\d{8})/gi)) {
        if (m[1]) hrefTokens.push(m[1])
      }
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
      collectedText.push(`${hrefTokens.join(" ")} ${text.slice(0, 25000)}`)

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

  // אם אין SERPER_API_KEY, מנסים קודם Gemini Search Grounding; אם נכשל או לא החזיר תוצאות — עוברים אוטומטית לחיפוש חינמי + Gemini AI
  if (!serperApiKey && geminiApiKey) {
    try {
      const groundedLeads = await discoverViaGeminiSearchGrounding(req, queries, geminiApiKey)
      if (groundedLeads.length > 0) {
        return {
          engineUsed: "gemini-search",
          searchedQueries: queries,
          leads: groundedLeads.slice(0, limit),
        }
      }
    } catch (err) {
      console.warn("[client-lead-discovery] Gemini Search Grounding failed, falling back to web search + Gemini:", err)
    }
  }

  const rawHits = serperApiKey
    ? await searchViaSerper(queries, serperApiKey, Math.min(limit, 20))
    : await searchViaDuckDuckGoHtml(queries)
  const geminiMap = geminiApiKey
    ? await structureHitsWithGemini(rawHits, req, geminiApiKey)
    : new Map<number, GeminiExtractedItem>()

  const leads: DiscoveredLead[] = []
  const seenKeys = new Set<string>()
  const existingDomains = options?.existingDomains || new Set<string>()
  const existingEmails = options?.existingEmails || new Set<string>()

  // הפרדה בין תוצאות פייסבוק/לינקדאין לאתרי חברות (העשרה מקבילית)
  const webCandidates: Array<{ hit: RawSearchHit; idx: number; domain: string; ai?: GeminiExtractedItem; originChannel?: "facebook" | "linkedin" | "website" }> = []
  const companySiteLookups: Array<{ companyName: string; sourceUrl: string; sectorHint: string; originChannel: "facebook" | "linkedin" }> = []
  const skipReasons: Record<string, number> = {}
  const bumpSkip = (reason: string) => {
    skipReasons[reason] = (skipReasons[reason] || 0) + 1
  }
  const sampleDomains = rawHits.slice(0, 5).map((h) => normalizeDomain(h.link) || h.link.slice(0, 40))

  for (let idx = 0; idx < rawHits.length; idx += 1) {
    if (leads.length >= limit) break
    const hit = rawHits[idx]
    const ai = geminiMap.get(idx)
    if (ai?.isStaffingOrGov) {
      bumpSkip("ai_staffing_or_gov")
      continue
    }

    const domain = normalizeDomain(hit.link)
    const isFacebookHit = domain === "facebook.com" || domain.endsWith(".facebook.com")
    const isLinkedInHit = domain === "linkedin.com" || domain.endsWith(".linkedin.com")

    if (isLinkedInHit && req.mode === "linkedin_hiring") {
      // בלינקדאין (ללא התחברות) מחלצים את שם החברה מהמודעה ומאתרים את האתר הרשמי שלה ב-Serper
      const hiringMatch = hit.title.match(/^(.+?)\s+hiring\s+/i)
      const companyName =
        (ai?.companyName || "").trim() ||
        (hiringMatch ? hiringMatch[1].trim() : cleanCompanyNameFromTitle(hit.title, ""))
      if (!companyName || isExcludedText(companyName)) continue
      if (ai?.website && isSafePublicHttpUrl(ai.website)) {
        const siteDomain = normalizeDomain(ai.website)
        if (siteDomain && !isExcludedDomain(siteDomain) && !existingDomains.has(siteDomain)) {
          webCandidates.push({
            hit: { ...hit, link: ai.website },
            idx,
            domain: siteDomain,
            ai,
            originChannel: "linkedin",
          })
          continue
        }
      }
      if (!companySiteLookups.some((c) => c.companyName.toLowerCase() === companyName.toLowerCase())) {
        companySiteLookups.push({
          companyName,
          sourceUrl: hit.link,
          sectorHint: (ai?.sectorHint || req.query || "לינקדאין").trim().slice(0, 80),
          originChannel: "linkedin",
        })
      }
      continue
    }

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
      const companyName = (ai?.companyName || "").trim() || cleanCompanyNameFromTitle(hit.title, "")

      if (!email && !phone) {
        // אם בפוסט בפייסבוק לא הופיע מייל/טלפון בתקציר אבל זוהה שם חברה אמיתי — מאתרים את האתר הרשמי שלה
        const genericFbName = !companyName || /^(דרושים|משרות|עבודה|פייסבוק|facebook|jobs)/i.test(companyName)
        if (!genericFbName && !isExcludedText(companyName) && !companySiteLookups.some((c) => c.companyName.toLowerCase() === companyName.toLowerCase())) {
          companySiteLookups.push({
            companyName,
            sourceUrl: hit.link,
            sectorHint: (ai?.sectorHint || req.query || "פייסבוק דרושים").trim().slice(0, 80),
            originChannel: "facebook",
          })
        }
        continue
      }

      const finalName = companyName || "מגייס מפייסבוק"
      const siteUrl = ai?.website && isSafePublicHttpUrl(ai.website) ? ai.website : null
      const siteDomain = siteUrl ? normalizeDomain(siteUrl) : null
      const sectorHint = (ai?.sectorHint || req.query || "פייסבוק דרושים").trim().slice(0, 80)

      const relevance = evaluateLeadRelevance({
        name: finalName,
        email,
        jobType: sectorHint,
        notes: hit.snippet,
        domain: siteDomain,
        website: siteUrl,
      })
      if (!relevance.relevant) {
        bumpSkip(`not_relevant:${relevance.reason || "filtered"}`)
        continue
      }

      if (email && existingEmails.has(email)) continue
      if (siteDomain && existingDomains.has(siteDomain)) continue

      const dedupeKey = email || phone || finalName.toLowerCase()
      if (seenKeys.has(dedupeKey)) continue
      seenKeys.add(dedupeKey)

      leads.push({
        companyName: finalName,
        email,
        phone,
        secondaryPhone: regexContacts.secondaryPhone,
        domain: siteDomain,
        website: siteUrl,
        sourceUrl: hit.link,
        hiringSignal: ai?.hiringSignal !== false,
        sectorHint,
        originChannel: "facebook",
        snippet: hit.snippet.slice(0, 200),
      })
      continue
    }

    // אתר חברה רגיל — אם גוגל החזיר קישור google.com/goto אבל Gemini זיהה שם חברה אמיתי, נשלים את האתר הרשמי
    if (domain === "google.com" || domain.endsWith(".google.com")) {
      const resolvedName = (ai?.companyName || "").trim()
      if (resolvedName && !isExcludedText(resolvedName) && !companySiteLookups.some((c) => c.companyName.toLowerCase() === resolvedName.toLowerCase())) {
        companySiteLookups.push({
          companyName: resolvedName,
          sourceUrl: hit.link,
          sectorHint: (ai?.sectorHint || req.query || "").trim().slice(0, 80),
          originChannel: req.mode === "linkedin_hiring" ? "linkedin" : "facebook",
        })
      } else {
        bumpSkip("google_goto_unresolved")
      }
      continue
    }

    if (!domain || isExcludedDomain(domain)) {
      bumpSkip("excluded_domain")
      continue
    }
    if (existingDomains.has(domain)) {
      bumpSkip("existing_domain")
      continue
    }
    if (isExcludedText(`${hit.title} ${hit.snippet}`)) {
      bumpSkip("excluded_text")
      continue
    }
    webCandidates.push({ hit, idx, domain, ai })
  }

  // עבור חברות שנמצאו בלינקדאין או בפייסבוק ללא מייל/טלפון בתקציר — מאתרים את האתר הרשמי שלהן דרך Serper ומוסיפים להעשרה
  if (serperApiKey && companySiteLookups.length > 0 && leads.length < limit) {
    const lookupTargets = companySiteLookups.slice(0, Math.min(limit, 8))
    const resolved = await Promise.all(
      lookupTargets.map(async (item) => {
        const siteHits = await searchViaSerper([`"${item.companyName}" site:co.il`], serperApiKey, 5)
        for (const sh of siteHits) {
          const d = normalizeDomain(sh.link)
          if (!d || isExcludedDomain(d) || existingDomains.has(d)) continue
          return {
            hit: { title: item.companyName, link: sh.link, snippet: sh.snippet },
            idx: -1,
            domain: d,
            ai: { companyName: item.companyName, sectorHint: item.sectorHint, hiringSignal: true },
            originChannel: item.originChannel,
          }
        }
        return null
      })
    )
    for (const r of resolved) {
      if (r) webCandidates.push(r)
    }
  }

  // העשרה מקבילית מוגבלת (5 במקביל) לאתרי חברות עד הגעה ל-limit
  const remainingSlots = Math.max(0, limit - leads.length)
  const toEnrich = webCandidates.slice(0, Math.min(remainingSlots * 2, 20))
  const batchSize = 5

  for (let i = 0; i < toEnrich.length && leads.length < limit; i += batchSize) {
    const batch = toEnrich.slice(i, i + batchSize)
    const enrichedResults = await Promise.all(
      batch.map(async ({ hit, domain, ai, originChannel }) => {
        const snippetContacts = extractContactsFromText(`${hit.title} ${hit.snippet}`, domain)
        const siteData = await enrichWebsiteLight(hit.link, domain)
        if (siteData.excludedByText) return null

        const aiEmail = ai?.email && isValidEmail(ai.email) ? ai.email.toLowerCase() : null
        const email = siteData.email || aiEmail || snippetContacts.email
        const phone = siteData.phone || snippetContacts.phone
        if (!email && !phone) return null

        const companyName = (ai?.companyName || "").trim() || cleanCompanyNameFromTitle(hit.title, domain)
        const sectorHint = (ai?.sectorHint || req.query || "").trim().slice(0, 80)
        const relevance = evaluateLeadRelevance({
          name: companyName,
          email,
          jobType: sectorHint,
          notes: hit.snippet,
          domain,
          website: `https://${domain}`,
        })
        if (!relevance.relevant) {
          bumpSkip(`not_relevant:${relevance.reason || "filtered"}`)
          return null
        }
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
          sectorHint,
          originChannel: originChannel || ("website" as const),
          snippet: hit.snippet.slice(0, 200),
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

  // מיון סופי לפי עדיפות (נהגי שטח + HR ראשונים)
  leads.sort(
    (a, b) =>
      evaluateLeadRelevance({
        name: a.companyName,
        email: a.email,
        jobType: a.sectorHint,
        notes: a.snippet,
        domain: a.domain,
        website: a.website,
      }).priority -
      evaluateLeadRelevance({
        name: b.companyName,
        email: b.email,
        jobType: b.sectorHint,
        notes: b.snippet,
        domain: b.domain,
        website: b.website,
      }).priority
  )

  const engineUsed: DiscoveryRunResult["engineUsed"] = serperApiKey
    ? (geminiApiKey ? "serper+gemini" : "serper")
    : (geminiApiKey ? "web-search+gemini" : "web-search")

  return {
    engineUsed,
    searchedQueries: queries,
    leads,
    diagnostics: {
      rawHitsCount: rawHits.length,
      webCandidatesCount: webCandidates.length,
      sampleDomains,
      skipReasons,
    },
  }
}
