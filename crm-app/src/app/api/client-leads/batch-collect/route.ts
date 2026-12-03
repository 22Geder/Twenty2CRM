import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import {
  evaluateLeadExclusion,
  getBusinessDomain,
  isExcludedDomain,
  isExcludedText,
  normalizeDomain,
  normalizePhoneForDedupe,
} from "@/lib/client-lead-filter"
import { extractContactsFromText, isSafePublicHttpUrl } from "@/lib/client-lead-discovery"
import { formatEnrichedLeadNotes } from "@/lib/client-lead-import"

export const runtime = "nodejs"

const BATCH_SCHEMA = z.object({
  queryIndex: z.number().int().min(0).default(0),
  page: z.number().int().min(1).max(10).default(1),
})

/** 50 שאילתות ארציות לכל הסקטורים הפרטיים ואזורי התעשייה בישראל (ללא כוח אדם, ממשלה וסיעוד) */
const NATIONWIDE_QUERIES: Array<{ sector: string; q: string }> = [
  { sector: "לוגיסטיקה והובלות", q: 'site:co.il ("לוגיסטיקה" OR "מרלו\\"ג" OR "אחסנה") "צור קשר" -alljobs -drushim -manpower -danel' },
  { sector: "לוגיסטיקה ושילוח", q: 'site:co.il ("הובלות" OR "שילוח בינלאומי" OR "עמילות מכס") "צור קשר" -alljobs -drushim -manpower' },
  { sector: "הפצה ומכולות", q: 'site:co.il ("הפצה" OR "מכולות" OR "מלגזות") "צור קשר" "ישראל" -alljobs -drushim -manpower' },
  { sector: "תעשייה ומתכת", q: 'site:co.il ("מפעל" OR "עיבוד שבבי" OR "CNC" OR "מסגרייה") "צור קשר" -alljobs -drushim -manpower' },
  { sector: "אלומיניום ופלדה", q: 'site:co.il ("אלומיניום" OR "זכוכית" OR "קונסטרוקציה" OR "פלדה") "מפעל" "צור קשר" -alljobs -drushim' },
  { sector: "פלסטיק ואריזה", q: 'site:co.il ("פלסטיק" OR "הזרקת פלסטיק" OR "אריזה" OR "קרטון") "מפעל" "צור קשר" -alljobs -drushim' },
  { sector: "תעשיית המזון", q: 'site:co.il ("מפעל מזון" OR "מאפייה תעשייתית" OR "מחלבה" OR "ייצור מזון") "צור קשר" -alljobs -drushim' },
  { sector: "יבוא ושיווק מזון", q: 'site:co.il ("יבוא מזון" OR "שיווק מזון" OR "משקאות") "צור קשר" "מחסן" -alljobs -drushim' },
  { sector: "כימיה ופארמה", q: 'site:co.il ("כימיקלים" OR "צבעים" OR "קוסמטיקה" OR "פארמה") "מפעל" "צור קשר" -alljobs -drushim' },
  { sector: "חשמל ואלקטרוניקה", q: 'site:co.il ("לוחות חשמל" OR "זיווד אלקטרוני" OR "הרכבות אלקטרוניות") "צור קשר" -alljobs -drushim' },
  { sector: "עץ וריהוט", q: 'site:co.il ("נגרייה" OR "מפעל רהיטים" OR "מטבחים" OR "דלתות") "צור קשר" -alljobs -drushim' },
  { sector: "דפוס ושילוט", q: 'site:co.il ("בית דפוס" OR "שילוט" OR "דפוס תעשייתי") "צור קשר" -alljobs -drushim' },
  { sector: "טקסטיל והלבשה", q: 'site:co.il ("טקסטיל" OR "בגדי עבודה" OR "מכבסה תעשייתית") "צור קשר" -alljobs -drushim' },
  { sector: "רכב ומוסכים", q: 'site:co.il ("מרכז שירות" OR "מוסך מורשה") "צור קשר" -alljobs -drushim -manpower' },
  { sector: "חלפים ואבזור רכב", q: 'site:co.il ("חלפים לרכב" OR "צמיגים" OR "אבזור רכב" OR "מצברים") "צור קשר" -alljobs -drushim' },
  { sector: "רכב וליסינג", q: 'site:co.il ("ליסינג" OR "השכרת רכב" OR "ציי רכב" OR "משאיות") "צור קשר" -alljobs -drushim' },
  { sector: 'צמ"ה ומלגזות', q: 'site:co.il ("מלגזות" OR "במות הרמה" OR "ציוד מכני הנדסי" OR "מנופים") "צור קשר" -alljobs -drushim' },
  { sector: "בנייה ותשתיות", q: 'site:co.il ("חברת בנייה" OR "קבלן ביצוע" OR "עבודות עפר" OR "תשתיות") "צור קשר" -alljobs -drushim' },
  { sector: "חומרי בניין", q: 'site:co.il ("חומרי בניין" OR "בטון" OR "ברזל בניין" OR "קרמיקה") "צור קשר" -alljobs -drushim' },
  { sector: "מיזוג אוויר וקירור", q: 'site:co.il ("מיזוג אוויר" OR "קירור תעשייתי" OR "צ\'ילרים") "צור קשר" -alljobs -drushim' },
  { sector: "מעליות ואחזקה", q: 'site:co.il ("מעליות" OR "אחזקת מבנים" OR "ניהול מבנים") "צור קשר" -alljobs -drushim -manpower' },
  { sector: "בטיחות וגילוי אש", q: 'site:co.il ("ספרינקלרים" OR "גילוי אש" OR "כיבוי אש" OR "בטיחות") "צור קשר" -alljobs -drushim' },
  { sector: "אנרגיה וסולארי", q: 'site:co.il ("אנרגיה סולארית" OR "מערכות סולאריות" OR "גנרטורים") "צור קשר" -alljobs -drushim' },
  { sector: "מים ומשאבות", q: 'site:co.il ("משאבות" OR "טיהור מים" OR "צנרת" OR "אינסטלציה תעשייתית") "צור קשר" -alljobs -drushim' },
  { sector: "קמעונאות ורשתות", q: 'site:co.il ("רשת חנויות" OR "סניפים" OR "קמעונאות") "קריירה" -alljobs -drushim -manpower' },
  { sector: "יבוא וסיטונאות", q: 'site:co.il ("יבוא ושיווק" OR "סיטונאות" OR "ספקים") "צור קשר" "אזור תעשייה" -alljobs -drushim' },
  { sector: "אבטחה ומיגון", q: 'site:co.il ("מיגון ומצלמות" OR "שירותי אבטחה" OR "שירותי ניקיון") "צור קשר" -alljobs -drushim -manpower' },
  { sector: "קייטרינג והסעדה", q: 'site:co.il ("קייטרינג" OR "הסעדה" OR "רשת מסעדות" OR "מלונות") "צור קשר" -alljobs -drushim' },
  { sector: "חקלאות ובתי אריזה", q: 'site:co.il ("חקלאות" OR "בית אריזה" OR "משתלה" OR "השקיה") "צור קשר" -alljobs -drushim' },
  { sector: "ציוד רפואי ומעבדות", q: 'site:co.il ("ציוד רפואי" OR "מעבדה" OR "מכשור רפואי") "צור קשר" -alljobs -drushim -clalit -maccabi' },
  { sector: "תקשורת ו-IT", q: 'site:co.il ("שירותי IT" OR "אינטגרציה" OR "מערכות מידע" OR "תקשורת") "צור קשר" -alljobs -drushim -manpower' },
  { sector: "אשדוד וכנות", q: 'site:co.il ("אזור תעשייה אשדוד" OR "עד הלום" OR "פארק תעשיות כנות") "צור קשר" -alljobs -drushim' },
  { sector: "אשקלון וקריית גת", q: 'site:co.il ("אזור תעשייה אשקלון" OR "קריית גת" OR "שדרות") "צור קשר" "מפעל" -alljobs -drushim' },
  { sector: "יבנה ורחובות", q: 'site:co.il ("אזור תעשייה יבנה" OR "רחובות" OR "נס ציונה") "צור קשר" "חברה" -alljobs -drushim' },
  { sector: "באר שבע והדרום", q: 'site:co.il ("עמק שרה" OR "עומר" OR "באר שבע" OR "נתיבות") "צור קשר" "מפעל" -alljobs -drushim' },
  { sector: "חולון וראשון לציון", q: 'site:co.il ("אזור תעשייה חולון" OR "אזור תעשייה ראשון לציון" OR "אזור") "צור קשר" -alljobs -drushim' },
  { sector: "פתח תקווה וראש העין", q: 'site:co.il ("קריית אריה" OR "סגולה פתח תקווה" OR "פארק אפק") "צור קשר" -alljobs -drushim' },
  { sector: "מודיעין, שוהם ולוד", q: 'site:co.il ("איירפורט סיטי" OR "אזור תעשייה שוהם" OR "אזור תעשייה מודיעין" OR "לוד") "צור קשר" -alljobs -drushim' },
  { sector: "רמלה ובאר יעקב", q: 'site:co.il ("אזור תעשייה רמלה" OR "צריפין" OR "באר יעקב") "צור קשר" -alljobs -drushim' },
  { sector: "נתניה ועמק חפר", q: 'site:co.il ("אזור תעשייה פולג" OR "אזור תעשייה נתניה" OR "פארק תעשיות עמק חפר") "צור קשר" -alljobs -drushim' },
  { sector: "קיסריה וחדרה", q: 'site:co.il ("פארק תעשייה קיסריה" OR "אזור תעשייה חדרה" OR "פרדס חנה") "צור קשר" -alljobs -drushim' },
  { sector: "חיפה והקריות", q: 'site:co.il ("מפרץ חיפה" OR "צ\'ק פוסט" OR "קריית ביאליק" OR "קריית אתא") "צור קשר" "מפעל" -alljobs -drushim' },
  { sector: "יקנעם והעמקים", q: 'site:co.il ("יקנעם" OR "מגדל העמק" OR "אלון תבור" OR "עפולה") "צור קשר" "מפעל" -alljobs -drushim' },
  { sector: "כרמיאל, תפן וצפון", q: 'site:co.il ("פארק תעשייה תפן" OR "בר לב" OR "כרמיאל" OR "קריית שמונה") "צור קשר" -alljobs -drushim' },
  { sector: "ירושלים ובית שמש", q: 'site:co.il ("הר חוצבים" OR "תלפיות" OR "אזור תעשייה בית שמש" OR "מישור אדומים") "צור קשר" -alljobs -drushim' },
  { sector: "ברקן, כפר סבא ורעננה", q: 'site:co.il ("אזור תעשייה ברקן" OR "אריאל" OR "כפר סבא" OR "רעננה") "צור קשר" "חברה" -alljobs -drushim' },
  { sector: "גיוס ישיר (HR)", q: 'site:co.il "hr@" "קורות חיים" -alljobs -drushim -manpower -danel -tigbur' },
  { sector: "גיוס ישיר (Jobs)", q: 'site:co.il "jobs@" "קורות חיים" -alljobs -drushim -manpower -danel -tigbur' },
  { sector: "גיוס ישיר (CV)", q: 'site:co.il "cv@" "קורות חיים" -alljobs -drushim -manpower -danel -tigbur' },
  { sector: "גיוס ישיר (Giyus)", q: 'site:co.il "giyus@" -alljobs -drushim -manpower -danel -tigbur' },
]

const HIRING_SIGNALS = ["דרושים", "משרות פתוחות", "קורות חיים", 'קו"ח', "מגייסים", "קריירה", "careers"]

const EXTRA_EXCLUDED_DOMAINS = new Set([
  "clalit.co.il", "maccabi4u.co.il", "meuhedet.co.il", "leumit.co.il",
  "sheba.co.il", "tasmc.org.il", "hadassah.org.il", "rambam.org.il",
  "checkid.co.il", "guidestar.org.il", "bizportal.co.il", "ice.co.il",
  "maariv.co.il", "israelhayom.co.il", "haaretz.co.il", "sababajobs.co.il", "mojob.co.il",
])

function extractWebsiteFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null
  const match = notes.match(/אתר:\s*(https?:\/\/\S+)/i)
  return match ? match[1].replace(/[|,]+$/, "") : null
}

function cleanCompanyTitle(title: string, fallback: string): string {
  const cleaned = title
    .replace(/\s*[-|–—]\s*(צור קשר|יצירת קשר|דרושים|קריירה|אודות|ראשי).*$/i, "")
    .split(/[|\-–—]/)[0]
    .trim()
  return cleaned.length >= 2 ? cleaned.slice(0, 120) : fallback
}

async function fetchSiteContactsFast(
  sourceUrl: string,
  domain: string
): Promise<{ email: string | null; phone: string | null; secondaryPhone: string | null; hiringSignal: boolean; excluded: boolean }> {
  const urls = [sourceUrl, `https://${domain}`, `https://${domain}/צור-קשר/`, `https://${domain}/contact/`]
  const uniqueUrls = Array.from(new Set(urls))
  const chunks: string[] = []
  let fetched = 0

  for (const url of uniqueUrls) {
    if (fetched >= 2) break
    if (!isSafePublicHttpUrl(url)) continue
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(4500),
      })
      if (!res.ok) continue
      const ct = (res.headers.get("content-type") || "").toLowerCase()
      if (!ct.includes("text/html")) continue

      const html = (await res.text()).slice(0, 160000)
      fetched += 1

      const hrefTokens: string[] = []
      for (const m of html.matchAll(/mailto:([^"'\s?<>&#]+)/gi)) {
        if (m[1]) {
          try { hrefTokens.push(decodeURIComponent(m[1])) } catch { hrefTokens.push(m[1]) }
        }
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

      chunks.push(`${hrefTokens.join(" ")} ${text.slice(0, 20000)}`)
      const quick = extractContactsFromText(chunks.join(" "), domain)
      if (quick.email && quick.phone) break
    } catch {
      // single page timeout/error — continue
    }
  }

  const fullText = chunks.join(" ")
  if (fullText && isExcludedText(fullText.slice(0, 4000))) {
    return { email: null, phone: null, secondaryPhone: null, hiringSignal: false, excluded: true }
  }
  const contacts = extractContactsFromText(fullText, domain)
  const lowered = fullText.toLowerCase()
  const hiringSignal = HIRING_SIGNALS.some((s) => lowered.includes(s))
  return { ...contacts, hiringSignal, excluded: false }
}

export async function GET() {
  const { session, error, status } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status })
  }
  const totalLeadsInDb = await prisma.clientLead.count()
  return NextResponse.json({
    totalQueries: NATIONWIDE_QUERIES.length,
    serperConfigured: Boolean(process.env.SERPER_API_KEY?.trim()),
    totalLeadsInDb,
  })
}

/**
 * POST /api/client-leads/batch-collect
 * מריץ עמוד אחד מתוך 50 שאילתות ארציות דרך Serper, מעשיר במקביל עד 20 חברות פרטיות
 * (ללא כוח אדם, ממשלה וסיעוד) ושומר מיד ל-ClientLead ללא כפילויות.
 */
export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const serperKey = (process.env.SERPER_API_KEY || "").trim()
    if (!serperKey) {
      return NextResponse.json({ error: "חסר SERPER_API_KEY בשרת" }, { status: 400 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      body = {}
    }

    const parsed = BATCH_SCHEMA.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "פרמטרים לא תקינים" }, { status: 400 })
    }

    const { queryIndex, page } = parsed.data
    if (queryIndex >= NATIONWIDE_QUERIES.length) {
      const totalLeadsInDb = await prisma.clientLead.count()
      return NextResponse.json({
        done: true,
        queryIndex,
        totalQueries: NATIONWIDE_QUERIES.length,
        created: 0,
        totalLeadsInDb,
      })
    }

    const { sector, q } = NATIONWIDE_QUERIES[queryIndex]

    const serperBody: Record<string, unknown> = { q, gl: "il", hl: "he", num: 10 }
    if (page > 1) serperBody.page = page

    const serperRes = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "X-API-KEY": serperKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(serperBody),
      signal: AbortSignal.timeout(15000),
    })

    if (!serperRes.ok) {
      const errText = (await serperRes.text().catch(() => "")).slice(0, 200)
      return NextResponse.json(
        { error: `שגיאת Serper (HTTP ${serperRes.status})`, detail: errText },
        { status: 502 }
      )
    }

    const serperJson = await serperRes.json()
    const organic: Array<{ link?: string; title?: string; snippet?: string }> = Array.isArray(serperJson?.organic)
      ? serperJson.organic
      : []

    // טעינת כל הלידים והמעסיקים הקיימים לדה-דופליקציה
    const [existingLeads, existingEmployers] = await Promise.all([
      prisma.clientLead.findMany({ select: { email: true, phone: true, notes: true } }),
      prisma.employer.findMany({ select: { email: true, website: true, phone: true } }),
    ])

    const existingEmails = new Set<string>()
    const existingDomains = new Set<string>()
    const existingPhones = new Set<string>()

    for (const emp of existingEmployers) {
      if (emp.email) existingEmails.add(emp.email.toLowerCase())
      const d = getBusinessDomain({ email: emp.email, website: emp.website }) || normalizeDomain(emp.website)
      if (d) existingDomains.add(d)
      const p = normalizePhoneForDedupe(emp.phone)
      if (p) existingPhones.add(p)
    }
    for (const lead of existingLeads) {
      if (lead.email) existingEmails.add(lead.email.toLowerCase())
      const d = getBusinessDomain({ email: lead.email, website: extractWebsiteFromNotes(lead.notes) })
      if (d) existingDomains.add(d)
      const p = normalizePhoneForDedupe(lead.phone)
      if (p) existingPhones.add(p)
    }

    // סינון ראשוני של דומיינים חדשים בעמוד הזה
    const candidates: Array<{ domain: string; link: string; title: string; snippet: string }> = []
    const seenInBatch = new Set<string>()
    let skippedDuplicates = 0
    let skippedExcluded = 0

    for (const item of organic) {
      const link = typeof item.link === "string" ? item.link.trim() : ""
      const title = typeof item.title === "string" ? item.title : ""
      const snippet = typeof item.snippet === "string" ? item.snippet : ""
      const domain = normalizeDomain(link)
      if (!domain || seenInBatch.has(domain)) continue
      seenInBatch.add(domain)

      if (
        domain.endsWith(".org.il") ||
        EXTRA_EXCLUDED_DOMAINS.has(domain) ||
        isExcludedDomain(domain) ||
        isExcludedText(`${title} ${snippet}`)
      ) {
        skippedExcluded += 1
        continue
      }
      if (existingDomains.has(domain)) {
        skippedDuplicates += 1
        continue
      }
      candidates.push({ domain, link, title, snippet })
    }

    // העשרה מקבילית מהירה (10 במקביל)
    const enriched: Array<{
      companyName: string
      domain: string
      email: string | null
      phone: string | null
      secondaryPhone: string | null
      hiringSignal: boolean
      sourceUrl: string
    }> = []

    const concurrency = 10
    for (let i = 0; i < candidates.length; i += concurrency) {
      const slice = candidates.slice(i, i + concurrency)
      const batchRes = await Promise.all(
        slice.map(async (c) => {
          const snippetContacts = extractContactsFromText(`${c.title} ${c.snippet}`, c.domain)
          const siteContacts = await fetchSiteContactsFast(c.link, c.domain)
          if (siteContacts.excluded) return null

          const email = siteContacts.email || snippetContacts.email
          const phone = siteContacts.phone || snippetContacts.phone
          if (!email && !phone) return null

          const companyName = cleanCompanyTitle(c.title, c.domain)
          const excl = evaluateLeadExclusion({
            name: companyName,
            email,
            domain: c.domain,
            website: `https://${c.domain}`,
          })
          if (excl.excluded) return null

          return {
            companyName,
            domain: c.domain,
            email,
            phone,
            secondaryPhone: siteContacts.secondaryPhone || snippetContacts.secondaryPhone,
            hiringSignal: siteContacts.hiringSignal,
            sourceUrl: c.link,
          }
        })
      )
      for (const item of batchRes) {
        if (item) enriched.push(item)
      }
    }

    let created = 0
    const savedNames: string[] = []

    for (const item of enriched) {
      const email = item.email?.toLowerCase() || null
      const phone = item.phone || null
      const phoneKey = normalizePhoneForDedupe(phone)
      if (
        (email && existingEmails.has(email)) ||
        existingDomains.has(item.domain) ||
        (phoneKey && existingPhones.has(phoneKey))
      ) {
        skippedDuplicates += 1
        continue
      }

      const notes = formatEnrichedLeadNotes({
        hiringSignal: item.hiringSignal,
        sectorHint: sector,
        website: `https://${item.domain}`,
        secondaryPhone: item.secondaryPhone || undefined,
      })

      try {
        await prisma.clientLead.create({
          data: {
            name: item.companyName,
            email,
            phone,
            notes,
            source: "discovery",
          },
        })
        created += 1
        savedNames.push(item.companyName)
        if (email) existingEmails.add(email)
        existingDomains.add(item.domain)
        if (phoneKey) existingPhones.add(phoneKey)
      } catch {
        skippedDuplicates += 1
      }
    }

    const totalLeadsInDb = await prisma.clientLead.count()
    const hasMorePages = organic.length >= 6 && page < 10

    return NextResponse.json({
      done: false,
      queryIndex,
      totalQueries: NATIONWIDE_QUERIES.length,
      sector,
      page,
      hasMorePages,
      rawDomains: organic.length,
      created,
      skippedDuplicates,
      skippedExcluded,
      totalLeadsInDb,
      savedNames: savedNames.slice(0, 10),
    })
  } catch (err) {
    console.error("[client-leads/batch-collect] error:", err)
    return NextResponse.json({ error: "שגיאה באיסוף המנה" }, { status: 500 })
  }
}
