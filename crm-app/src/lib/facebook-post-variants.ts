// נוסחים שונים לאותה משרה (כלל 23.12.2026): 5 כותרות, 3 גופים, 4 צורות קשר וסדר שורות אקראי.
// בלי שם מעסיק (רק 22JOBS, תחום ועיר) ובלי מילים שמסמנות ספאם. טהור.

import { detectIsraeliCityInText } from "./facebook-city-match"
import { detectGroupCategory, GROUP_CATEGORIES } from "./facebook-group-category"
import { descriptionLines, stripPersonalContacts, withoutEmployer, RECRUITER_PHONE, RECRUITER_WHATSAPP_URL, type JobPostSourceFields } from "./facebook-job-post"

export const TITLE_VARIANTS = 5
export const BODY_VARIANTS = 3
export const CONTACT_VARIANTS = 4

export type PostVariant = { title: number; body: number; contact: number; shuffle: number }

export const variantKey = (v: PostVariant) => `t${v.title}-b${v.body}-c${v.contact}`

export function cleanSpam(text: string): string {
  return (text || "")
    .replace(/[🚨🔥💥❗‼⚠️]/gu, "")
    .replace(/(?:^|\s)(?:דחוף(?:ה)?(?:\s+ביותר)?|בדחיפות)(?=[\s!.,:-]|$)/gmu, "")
    .replace(/\bJB-?\d+\b/gi, "")
    .replace(/!+/g, "")
    .replace(/[ \t]+(?:מטורף|מעולה|ענק|חלומי|פצצה|גבוה מאוד)(?=[\s,.]|$)/gmu, "")
    .replace(/\b[A-Z]{5,}\b/g, (w) => w[0] + w.slice(1).toLowerCase())
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]*[-–|]+[ \t]*$/gm, "")
    .trim()
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const out = [...items]
  let s = (seed >>> 0) || 1
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const j = s % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export function fieldLabel(position: Pick<JobPostSourceFields, "title" | "description">): string {
  let category = detectGroupCategory(position.title)
  if (category === "GENERAL") category = detectGroupCategory(position.description ?? "")
  return GROUP_CATEGORIES.find((c) => c.id === category)?.label ?? "כללי"
}

/** שדה נקי: בלי מעסיק, אנשי קשר, לינקים ומילות ספאם */
function clean(value: string | null | undefined, employer?: string | null): string {
  return cleanSpam(stripPersonalContacts(withoutEmployer(value ?? "", employer))).replace(/\s+/g, " ")
}

export function cleanJobTitle(position: Pick<JobPostSourceFields, "title" | "location" | "employerName">): string {
  const city = detectIsraeliCityInText(position.location)
  let title = clean(position.title, position.employerName).replace(/חברה מגייסת/g, "")
  if (city) title = title.replace(new RegExp(`\\s*[-–·|]\\s*${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`), "")
  return title.replace(/^[\s\-–|:]+|[\s\-–|:]+$/g, "").replace(/\s{2,}/g, " ") || "משרה"
}

const CONTACT_LINES = [
  `📲 לפרטים התקשרו או שלחו הודעה: ${RECRUITER_PHONE}`,
  "לפרטים בוואטסאפ – השאירו תגובה ונשלח הודעה",
  `לפרטים ולהגשה: ${RECRUITER_WHATSAPP_URL}`,
  "כתבו בתגובות ואחזור אליכם",
]

export function buildJobPostVariant(position: JobPostSourceFields, v: PostVariant): string {
  const emp = position.employerName
  const location = clean(position.location, emp)
  const city = detectIsraeliCityInText(location) ?? (location && location.length <= 20 ? location : "")
  const title = cleanJobTitle(position)
  const field = fieldLabel(position)

  const titles = city
    ? [`דרושים/ות ב${city}: ${title}`, `${title} באזור ${city}`, `משרה פתוחה ב${city} – ${title}`, `מחפשים ${title} ב${city}`, `עבודה ב${city}: ${title}`]
    : [`דרושים/ות: ${title}`, `${title} – משרה פתוחה`, `משרה פתוחה – ${title}`, `מחפשים ${title}`, `עבודה: ${title}`]

  const hours = [clean(position.employmentType, emp).replace(/^full[-_ ]?time$/i, "משרה מלאה").replace(/^part[-_ ]?time$/i, "משרה חלקית"), clean(position.workHours, emp)].filter(Boolean).join(", ")
  const values = {
    location: location.slice(0, 80),
    hours: hours.slice(0, 80),
    salary: clean(position.salaryRange, emp).slice(0, 80),
    transport: clean(position.transportation, emp).slice(0, 80),
    benefits: clean(position.benefits, emp).slice(0, 120),
  }
  const labels = [
    { location: "📍", hours: "🕐", salary: "💰", transport: "🚌 הסעה:", benefits: "🎁" },
    { location: "מיקום:", hours: "שעות:", salary: "שכר:", transport: "הסעות:", benefits: "תנאים:" },
    { location: "איפה:", hours: "מתי:", salary: "כמה:", transport: "איך מגיעים:", benefits: "ועוד:" },
  ][v.body % BODY_VARIANTS]
  const facts = seededShuffle(
    (Object.keys(values) as (keyof typeof values)[]).filter((k) => values[k]).map((k) => `${labels[k]} ${values[k]}`),
    v.shuffle + 7
  )

  const lines = descriptionLines(withoutEmployer(position.description ?? "", emp)).map(cleanSpam).filter(Boolean)
  const desc = seededShuffle(lines, v.shuffle).slice(0, v.body % BODY_VARIANTS === 1 ? 3 : 4)

  const body = [
    () => [`22JOBS · תחום: ${field}`, facts.join("\n"), desc.map((l) => `✅ ${l}`).join("\n")],
    () => [`ב-22JOBS נפתחה משרה בתחום ${field}${city ? ` באזור ${city}` : ""}.`, desc.map((l) => `• ${l}`).join("\n"), facts.join(" | ")],
    () => [`${field} | צוות הגיוס של 22JOBS`, desc.length ? `מה בתפקיד:\n${desc.map((l) => `- ${l}`).join("\n")}` : "", facts.length ? `מה מציעים:\n${facts.map((l) => `- ${l}`).join("\n")}` : ""],
  ][v.body % BODY_VARIANTS]()

  return [titles[v.title % TITLE_VARIANTS], ...body, CONTACT_LINES[v.contact % CONTACT_VARIANTS], "#דרושים #22JOBS"]
    .filter(Boolean)
    .join("\n\n")
}

/** כל השילובים של כותרת × גוף × קשר, בסדר אקראי. */
export function variantCandidates(rng: () => number = Math.random): PostVariant[] {
  const all: PostVariant[] = []
  for (let title = 0; title < TITLE_VARIANTS; title++) {
    for (let body = 0; body < BODY_VARIANTS; body++) {
      for (let contact = 0; contact < CONTACT_VARIANTS; contact++) all.push({ title, body, contact, shuffle: Math.floor(rng() * 1_000_000) })
    }
  }
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[all[i], all[j]] = [all[j], all[i]]
  }
  return all
}
