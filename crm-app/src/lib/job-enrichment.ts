import type { ParsedJob } from "@/lib/job-import-parser"
import { cleanTagName, isMeaningfulJobTag } from "@/lib/job-text-extractors"
import { MATCHING_CONCEPTS, extractMatchingConcepts, normalizeMatchingText } from "@/lib/matching-text"
import { describePositionGeography, extractMentionedCities } from "@/lib/matching-location"
import { assessMatchingReadiness } from "@/lib/matching-engine"

export interface HistoricalEmployerPosition {
  id: string
  title: string
  location: string | null
  description: string | null
  requirements: string | null
  salaryRange: string | null
  workHours: string | null
  benefits: string | null
  employmentType: string | null
  tags: Array<{ name: string }>
}

const CONCEPTS_BY_ID = new Map(MATCHING_CONCEPTS.map((c) => [c.id, c]))

// קיצורי כותרות נפוצים בטבלאות אקסל של לקוחות (ממופים למושג תפקיד תקני רק לצורך השלמה מתבנית תואמת של אותו לקוח)
const TABULAR_ROLE_SHORTHANDS: Array<{ pattern: RegExp; conceptId: string; canonicalTitle: string }> = [
  { pattern: /^אינטרנט$/u, conceptId: "online_orders", canonicalTitle: "עובד/ת אינטרנט (אונליין)" },
  { pattern: /^סגן(?:\s*\/\s*ת|\s*\.\s*ת)?$/u, conceptId: "deputy_store_manager", canonicalTitle: "סגן/ת מנהל/ת" },
  { pattern: /^מוכר(?:\s*\/\s*ית|\s*\.\s*ית|\s*\/\s*ת|\s*\.\s*ת)$/u, conceptId: "sales_clerk", canonicalTitle: "מוכרן/ית" },
]

// שורות מטא-דאטה של גיליון אקסל שאינן מהוות הסבר אמיתי על מהות העבודה
const METADATA_LINE_RE =
  /^(?:מיקום(?:\s*סניף)?|סניף|אייס|מותג|רשת|מגייס(?:ת|\/ת)?|תאריך(?:\s*פתיחת\s*ה?משרה)?|שבת|הערות|תקנים|סטטוס|קוד(?:\s*משרה)?)\s*[:：]/iu

const KNOWN_BRANDS: Array<{ key: string; re: RegExp; label: string }> = [
  { key: "autodepot", re: /אוטו\s*דיפו|אוטודיפו|(?<!אופיס\s)דיפו/iu, label: "אוטודיפו" },
  { key: "beitili", re: /ביתילי/iu, label: "ביתילי" },
  { key: "urban", re: /אורבן|urban/iu, label: "אורבן" },
  { key: "dobla", re: /דובל['׳]?ה|דובלה/iu, label: "דובל'ה" },
  { key: "ace", re: /\bace\b|אייס\s*:\s*אייס|רשת\s+אייס|סניף\s+אייס|–\s*ace\b/iu, label: "ACE אייס" },
]

function detectBrandKey(title: string, description?: string | null): { key: string; label: string } | null {
  const combined = `${title || ""}\n${description || ""}`
  // נבדוק תחילה מותגים ספציפיים (כמו "אייס: דיפו" = אוטודיפו, "דובלה", "ביתילי") לפני אייס כללי
  for (const brand of KNOWN_BRANDS) {
    if (brand.re.test(combined)) return { key: brand.key, label: brand.label }
  }
  if (/אייס/u.test(combined)) return { key: "ace", label: "ACE אייס" }
  return null
}

function cleanBaseRoleTitle(title: string): string {
  return (title || "")
    .split(/\s+[–—-]\s+/)[0]
    .replace(/\b(?:ace|אייס|אוטודיפו|ביתילי|אורבן|דובל['׳]?ה|דובלה)\b/giu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function extractRoleConceptsForMatching(title: string): Set<string> {
  const trimmed = (title || "").trim()
  const concepts = new Set<string>()

  for (const ev of extractMatchingConcepts(trimmed)) {
    const concept = CONCEPTS_BY_ID.get(ev.concept)
    if (ev.assertion === "positive" && concept?.kind === "role") {
      concepts.add(concept.id)
    }
  }

  const base = cleanBaseRoleTitle(trimmed)
  for (const shorthand of TABULAR_ROLE_SHORTHANDS) {
    if (shorthand.pattern.test(trimmed) || shorthand.pattern.test(base)) {
      concepts.add(shorthand.conceptId)
    }
  }

  return concepts
}

function expandTabularShorthandTitle(title: string): string {
  const trimmed = (title || "").trim()
  for (const shorthand of TABULAR_ROLE_SHORTHANDS) {
    if (shorthand.pattern.test(trimmed)) {
      return shorthand.canonicalTitle
    }
  }
  return trimmed
}

/**
 * בודק האם תיאור המשרה הוא "רזה" (ריק או מכיל רק שורות מטא-דאטה של אקסל ללא הסבר אמיתי על התפקיד).
 */
export function hasMeaningfulJobDescription(description: string | null | undefined): boolean {
  const raw = (description || "").trim()
  if (!raw) return false
  const substantiveLines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !METADATA_LINE_RE.test(line))
  const joined = substantiveLines.join(" ").trim()
  return joined.length >= 35
}

export function isThinJobRow(job: Pick<ParsedJob, "description" | "requirements">): boolean {
  const hasReq = (job.requirements || "").trim().length >= 12
  const hasDesc = hasMeaningfulJobDescription(job.description)
  return !hasReq || !hasDesc
}

export function isRichTemplateCandidate(candidate: {
  description?: string | null
  requirements?: string | null
}): boolean {
  const hasReq = (candidate.requirements || "").trim().length >= 12
  const hasDesc = hasMeaningfulJobDescription(candidate.description)
  return hasReq && hasDesc
}

function extractPreservedRowNotes(rawDescription: string): string[] {
  if (!rawDescription) return []
  const notes: string[] = []
  for (const rawLine of rawDescription.split("\n")) {
    const line = rawLine.trim()
    if (!line) continue
    // שומרים הערות תפעוליות מועילות מהשורה (כגון "שבת: לא כולל"), אך מסירים שורות מטא-דאטה טכניות כפולות
    if (/^שבת\s*[:：]/iu.test(line)) {
      notes.push(line)
    }
  }
  return notes
}

/**
 * מסיר אזכורי עיר ספציפית של משרת המקור מתוך טקסט תיאור/הטבות כדי שלעולם לא ידלוף מיקום זר למשרה החדשה.
 */
export function sanitizeTemplateTextLocation(
  text: string | null | undefined,
  templateLocation: string | null | undefined,
  templateTitle?: string | null,
): string {
  if (!text) return ""
  const templateCities = new Set<string>([
    ...extractMentionedCities(templateLocation || ""),
    ...extractMentionedCities(templateTitle || ""),
  ])
  if (templateCities.size === 0) return text.trim()

  const cleanedLines: string[] = []
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim()
    if (!line) {
      cleanedLines.push("")
      continue
    }
    // מסירים שורות מיקום מפורשות או הסעות ספציפיות לעיר אחרת
    if (/^(?:📍\s*)?(?:מיקום|מקום\s*ה?עבודה|עיר|סניף)\s*[:：]/iu.test(line)) {
      continue
    }
    const lineCities = extractMentionedCities(line)
    const mentionsTemplateCity = lineCities.some((c) => templateCities.has(c))
    if (mentionsTemplateCity && /הסעה|הסעות/u.test(line)) {
      continue
    }
    let sanitizedLine = rawLine
    if (mentionsTemplateCity) {
      for (const city of templateCities) {
        const escaped = city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        sanitizedLine = sanitizedLine
          .replace(new RegExp(`\\s+לסניף\\s+${escaped}(?=[!.,:\\s]|$)`, "gu"), "")
          .replace(new RegExp(`\\s+בסניף\\s+${escaped}(?=[!.,:\\s]|$)`, "gu"), "")
          .replace(new RegExp(`((?:לסניף|בסניף)\\s+[^\\n,!.:]{1,25}?)\\s+${escaped}(?=[!.,:\\s]|$)`, "gu"), "$1")
          .replace(new RegExp(`\\s+[–—-]\\s*${escaped}$`, "gu"), "")
      }
    }
    cleanedLines.push(sanitizedLine)
  }

  return cleanedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function sanitizeBenefitsWithoutForeignCity(
  benefits: string | null | undefined,
  templateLocation: string | null | undefined,
): string {
  if (!benefits) return ""
  const templateCities = new Set(extractMentionedCities(templateLocation || ""))
  const parts = benefits
    .split(/\s*\|\s*|\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((part) => {
      const cities = extractMentionedCities(part)
      if (cities.length === 0) return true
      if (templateCities.size === 0) return false
      return !cities.some((c) => templateCities.has(c)) && !/הסעה|הסעות/u.test(part)
    })
  return parts.join(" | ")
}

function normalizeBareSalary(rawSalary: string, templateSalary?: string | null): string {
  const clean = (rawSalary || "").trim()
  if (!clean) return (templateSalary || "").trim()

  // אם כתוב מספר בלבד כמו "50" או "עד 45" ללא מטבע/יחידה, משלימים בעדינות יחידת מטבע ברורה
  if (/^(?:עד\s*)?\d{2}(?:\s*[-–]\s*\d{2})?$/u.test(clean)) {
    const num = Number((clean.match(/\d{2}/) || ["0"])[0])
    if (num >= 30 && num <= 95) {
      return `${clean} ₪ לשעה`
    }
  }
  if (/^(?:עד\s*)?\d{1,2},?\d{3}$/u.test(clean) && !clean.includes("₪")) {
    return `${clean} ₪`
  }
  return clean
}

interface TemplateShape {
  title: string
  location: string | null
  description: string
  requirements: string
  salaryRange: string
  workHours: string
  benefits: string
  employmentType: string
  tags: string[]
  markedRequirementsCount: number
}

function isSupervisorTitle(title: string): boolean {
  return /(?:^|\s)(?:אחראי|אחראית|אחראי\.ת|מנהל|מנהלת|ראש\s+צוות|סגן|סגנית|סגנ\.ית|סגנ\.ת)(?:\s|$|\/)/u.test(title)
}

function scoreTemplateMatch(target: ParsedJob, candidate: TemplateShape): number {
  const targetConcepts = extractRoleConceptsForMatching(target.title)
  const candidateConcepts = extractRoleConceptsForMatching(candidate.title)

  const targetNorm = normalizeMatchingText(cleanBaseRoleTitle(expandTabularShorthandTitle(target.title)))
  const candNorm = normalizeMatchingText(cleanBaseRoleTitle(candidate.title))

  let sharedConcepts = 0
  for (const c of targetConcepts) {
    if (candidateConcepts.has(c)) sharedConcepts++
  }

  const exactBaseTitle = Boolean(targetNorm && candNorm && targetNorm === candNorm)
  if (sharedConcepts === 0 && !exactBaseTitle) {
    return -1
  }

  // מניעת ערבוב דרג ניהולי/אחראי עם עובד רגיל באותו תחום (למשל "אחראי און ליין" מול "נציג און ליין")
  const targetSup = isSupervisorTitle(target.title)
  const candSup = isSupervisorTitle(candidate.title)
  if (targetSup !== candSup) {
    return -1
  }

  // אם יש מושגי תפקיד שונים לחלוטין ללא חפיפה מלאה על המקצוע העיקרי — פוסלים
  let score = sharedConcepts * 40
  if (exactBaseTitle) score += 35
  else if (targetNorm && candNorm && (candNorm.includes(targetNorm) || targetNorm.includes(candNorm))) {
    score += 18
  }

  const targetBrand = detectBrandKey(target.title, target.description)
  const candBrand = detectBrandKey(candidate.title, candidate.description)
  if (targetBrand && candBrand) {
    if (targetBrand.key === candBrand.key) score += 25
    else score -= 12
  }

  // עדיפות לתבניות שבהן הדרישות כבר מסומנות חובה/יתרון (למוכנות התאמה מלאה)
  if (candidate.markedRequirementsCount > 0) score += 15
  if (candidate.requirements.length >= 25) score += 8
  if (hasMeaningfulJobDescription(candidate.description)) score += 8
  if (candidate.tags.length >= 4) score += 4

  return score
}

function buildCleanRoleAndSkillTags(
  existingTags: string[],
  templateTags: string[],
  jobTitle: string,
  jobDescription: string,
  jobRequirements: string,
  templateLocation?: string | null,
): string[] {
  const forbiddenCities = new Set(
    [
      ...extractMentionedCities(templateLocation || ""),
      ...extractMentionedCities(jobDescription),
    ].map((c) => c.toLowerCase()),
  )

  const seen = new Set<string>()
  const out: string[] = []

  const pushTag = (raw: string) => {
    const clean = cleanTagName(raw)
    if (!isMeaningfulJobTag(clean)) return
    const lower = clean.toLowerCase()
    if (seen.has(lower)) return
    if (forbiddenCities.has(lower)) return
    const mentionedCities = extractMentionedCities(clean)
    if (mentionedCities.length > 0) return
    seen.add(lower)
    out.push(clean)
  }

  // 1. תגיות קיימות נקיות מהמשרה עצמה (ללא ערים זרות וללא מספרי זבל)
  for (const tag of existingTags) pushTag(tag)

  // 2. מושגי מקצוע וכישורים מזוהים מתוך המשרה המועשרת (עוזר ישירות למנוע ההתאמה)
  const fullText = `${jobTitle}\n${jobDescription}\n${jobRequirements}`
  for (const ev of extractMatchingConcepts(fullText)) {
    if (ev.assertion !== "positive") continue
    const concept = CONCEPTS_BY_ID.get(ev.concept)
    if (concept && (concept.kind === "role" || concept.kind === "skill")) {
      pushTag(concept.label)
    }
  }

  // 3. תגיות כישורים מתבנית המשרה הדומה של אותו לקוח
  for (const tag of templateTags) pushTag(tag)

  return out.slice(0, 12)
}

function applyTemplateToJob(
  job: ParsedJob,
  template: TemplateShape,
  sourceKind: "upload-doc" | "employer-history",
): ParsedJob {
  const enrichedFields: string[] = []
  const next: ParsedJob = {
    ...job,
    // לעולם לא נוגעים ב-location של המשרה!
    location: job.location,
    tags: [...(job.tags || [])],
  }

  // הרחבת קיצור כותרת טבלאי עמום (כמו "אינטרנט" או "סגן") כדי שמנוע ההתאמה יזהה את המקצוע
  const expandedTitle = expandTabularShorthandTitle(next.title)
  if (expandedTitle !== next.title) {
    next.title = expandedTitle
    enrichedFields.push("שם משרה")
  }

  // 1. תיאור התפקיד ("הסבר עליה ומה העבודה")
  if (!hasMeaningfulJobDescription(next.description) && hasMeaningfulJobDescription(template.description)) {
    const cleanTemplateDesc = sanitizeTemplateTextLocation(
      template.description,
      template.location,
      template.title,
    )
    if (cleanTemplateDesc) {
      const rowNotes = extractPreservedRowNotes(next.description)
      const brand = detectBrandKey(next.title, job.description)
      const headerPrefix =
        brand && !cleanTemplateDesc.includes(brand.label) ? `רשת / מותג: ${brand.label}` : ""
      next.description = [headerPrefix, cleanTemplateDesc, ...rowNotes].filter(Boolean).join("\n")
      enrichedFields.push("תיאור תפקיד")
    }
  }

  // 2. דרישות התפקיד
  if (!(next.requirements || "").trim() && (template.requirements || "").trim()) {
    next.requirements = sanitizeTemplateTextLocation(template.requirements, template.location, template.title)
    if (next.requirements) enrichedFields.push("דרישות")
  }

  // 3. שכר (משלים רק אם חסר בשורת האקסל, או מפרמט מספר חשוף כמו "50" ל-"50 ₪ לשעה")
  const prevSalary = (next.salaryRange || "").trim()
  const normalizedSalary = normalizeBareSalary(prevSalary, template.salaryRange)
  if (normalizedSalary && normalizedSalary !== prevSalary) {
    next.salaryRange = normalizedSalary
    if (!prevSalary) enrichedFields.push("שכר")
  }

  // 4. שעות עבודה, תנאים נלווים וסוג העסקה (ללא העתקת הסעות של עיר אחרת)
  if (!(next.workHours || "").trim() && (template.workHours || "").trim()) {
    next.workHours = template.workHours.trim()
    enrichedFields.push("שעות עבודה")
  }

  if (!(next.benefits || "").trim() && (template.benefits || "").trim()) {
    const cleanBenefits = sanitizeBenefitsWithoutForeignCity(template.benefits, template.location)
    if (cleanBenefits) {
      next.benefits = cleanBenefits
      enrichedFields.push("תנאים נלווים")
    }
  }

  if ((!next.employmentType || next.employmentType === "לא צוין") && template.employmentType && template.employmentType !== "לא צוין") {
    next.employmentType = template.employmentType
  }

  // 5. תגיות נקיות ומקצועיות (ללא עיר זרה וללא מספרים כמו 2026 / 000)
  const beforeTagsKey = next.tags.join("|")
  next.tags = buildCleanRoleAndSkillTags(
    next.tags,
    template.tags,
    next.title,
    next.description,
    next.requirements,
    template.location,
  )
  if (next.tags.join("|") !== beforeTagsKey) {
    enrichedFields.push("תגיות")
  }

  if (enrichedFields.length > 0) {
    const prevFields = next.enrichedFrom?.fields || []
    next.enrichedFrom = {
      source: next.enrichedFrom?.source === "upload-doc" ? "upload-doc" : sourceKind,
      sourceTitle: next.enrichedFrom?.sourceTitle || template.title,
      fields: [...new Set([...prevFields, ...enrichedFields])],
    }
    next.confidence = Math.min(95, Math.max(next.confidence, 82))
  }

  return next
}

function toTemplateShapeFromParsed(job: ParsedJob): TemplateShape {
  const readiness = assessMatchingReadiness({
    title: job.title,
    location: job.location || null,
    description: job.description || null,
    requirements: job.requirements || null,
    tags: (job.tags || []).map((name) => ({ name })),
  })
  return {
    title: job.title,
    location: job.location || null,
    description: job.description || "",
    requirements: job.requirements || "",
    salaryRange: job.salaryRange || "",
    workHours: job.workHours || "",
    benefits: job.benefits || "",
    employmentType: job.employmentType || "לא צוין",
    tags: job.tags || [],
    markedRequirementsCount: readiness.requirementsMarked,
  }
}

function toTemplateShapeFromDb(pos: HistoricalEmployerPosition): TemplateShape {
  const readiness = assessMatchingReadiness({
    title: pos.title,
    location: pos.location,
    description: pos.description,
    requirements: pos.requirements,
    tags: pos.tags,
  })
  return {
    title: pos.title,
    location: pos.location,
    description: pos.description || "",
    requirements: pos.requirements || "",
    salaryRange: pos.salaryRange || "",
    workHours: pos.workHours || "",
    benefits: pos.benefits || "",
    employmentType: pos.employmentType || "לא צוין",
    tags: (pos.tags || []).map((t) => t.name),
    markedRequirementsCount: readiness.requirementsMarked,
  }
}

/**
 * שלב א': מיזוג חכם בתוך אותה העלאה — כשמעלים יחד קובץ אקסל (שורות סניפים רזות) + קובץ Word (תיאורי תפקיד ודרישות).
 * פרופיל תפקיד מ-Word שאין לו עיר סניף ספציפית (או שהוא ארצי) וששימש להעשרת שורות אקסל נספג לתוכן ולא נוצר כמשרה כפולה חסרת עיר.
 */
export function mergeUploadRoleProfiles(jobs: ParsedJob[]): {
  jobs: ParsedJob[]
  mergedCount: number
  absorbedTemplateCount: number
} {
  if (jobs.length < 2) {
    return { jobs, mergedCount: 0, absorbedTemplateCount: 0 }
  }

  const richIndices = new Set<number>()
  const thinIndices = new Set<number>()

  jobs.forEach((job, idx) => {
    if (isRichTemplateCandidate(job)) richIndices.add(idx)
    else if (isThinJobRow(job)) thinIndices.add(idx)
  })

  if (richIndices.size === 0 || thinIndices.size === 0) {
    return { jobs, mergedCount: 0, absorbedTemplateCount: 0 }
  }

  const richTemplates = [...richIndices].map((idx) => ({
    idx,
    job: jobs[idx],
    shape: toTemplateShapeFromParsed(jobs[idx]),
  }))

  const usedTemplateIndices = new Set<number>()
  let mergedCount = 0

  const updatedJobs = jobs.map((job, idx) => {
    if (!thinIndices.has(idx)) return job

    let best: (typeof richTemplates)[number] | null = null
    let bestScore = 34 // סף דמיון מינימלי מחייב
    for (const candidate of richTemplates) {
      const score = scoreTemplateMatch(job, candidate.shape)
      if (score > bestScore) {
        bestScore = score
        best = candidate
      }
    }

    if (!best) return job
    usedTemplateIndices.add(best.idx)
    mergedCount++
    return applyTemplateToJob(job, best.shape, "upload-doc")
  })

  // מסננים החוצה בלוק תבנית מ-Word רק אם הוא שימש להעשרת שורות אקסל ואין לו עיר ספציפית משלו (או שהוא מוגדר "בפריסה ארצית")
  let absorbedTemplateCount = 0
  const finalJobs = updatedJobs.filter((job, idx) => {
    if (!usedTemplateIndices.has(idx)) return true
    const geo = describePositionGeography({
      positionLocation: job.location || null,
      positionTitle: job.title,
      positionDescription: job.description || null,
    })
    const isGenericRoleSheet = geo.nationwide || geo.measurableCities.length === 0
    if (isGenericRoleSheet) {
      absorbedTemplateCount++
      return false
    }
    return true
  })

  return { jobs: finalJobs, mergedCount, absorbedTemplateCount }
}

/**
 * שלב ב': השלמת חוסרים (תיאור, דרישות, שכר חסר, שעות, הטבות ותגיות — לעולם לא מיקום!)
 * מתוך משרות קודמות/פעילות דומות של **אותו לקוח בלבד**.
 */
export function enrichJobsFromEmployerHistory(
  jobs: ParsedJob[],
  employerHistory: HistoricalEmployerPosition[],
): { jobs: ParsedJob[]; enrichedCount: number } {
  const richHistory = employerHistory
    .filter((pos) => isRichTemplateCandidate(pos))
    .map(toTemplateShapeFromDb)

  let enrichedCount = 0

  const result = jobs.map((job) => {
    // גם אם לא נמצאה תבנית, תמיד ננקה תגיות זבל מספריות ונוסיף תגיות מקצוע מזוהות
    if (!isThinJobRow(job) && (job.salaryRange || "").trim() && (job.tags || []).length >= 3) {
      const cleanedTags = buildCleanRoleAndSkillTags(
        job.tags || [],
        [],
        job.title,
        job.description,
        job.requirements,
      )
      return { ...job, tags: cleanedTags }
    }

    let best: TemplateShape | null = null
    let bestScore = 34 // סף דמיון מינימלי מחייב — לעולם לא משלימים ממשרה לא דומה
    for (const candidate of richHistory) {
      const score = scoreTemplateMatch(job, candidate)
      if (score > bestScore) {
        bestScore = score
        best = candidate
      }
    }

    if (!best) {
      const cleanedTags = buildCleanRoleAndSkillTags(
        job.tags || [],
        [],
        job.title,
        job.description,
        job.requirements,
      )
      return { ...job, tags: cleanedTags }
    }

    const enriched = applyTemplateToJob(job, best, "employer-history")
    if (enriched.enrichedFrom) enrichedCount++
    return enriched
  })

  return { jobs: result, enrichedCount }
}
