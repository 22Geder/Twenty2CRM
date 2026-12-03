/**
 * שיחות מכירה יזומות ללידים דרך הבוט הקולי: פונקציית חיוג משותפת (לכפתור הידני
 * ולהרצה האוטומטית) + התור האוטומטי - רץ רציף כל יום 12:00-19:00 שעון ישראל,
 * ימים א'-ה', שיחה אחר שיחה (עד 420 שיחות ביום - כל חלון השעות ללא עצירה מוקדמת).
 * קודם כל מסיים את כל הלידים החדשים, ורק כשאין לידים חדשים בתור - חוזר אוטומטית
 * ללידים שלא ענו (אחרי 4 שעות המתנה, ניסיון חוזר אחד בלבד לליד).
 */
import { prisma } from './prisma'
import { maskPhone } from './client-outreach'
import { getIsraelParts, isIsraelWorkDay, startOfIsraelDay } from './client-email-outreach-queue'
import { getOutreachAutomationSettings } from './client-outreach-settings'
import { evaluateLeadRelevance } from './client-lead-filter'

export const CALL_START_HOUR = 12
export const CALL_END_HOUR = 19
export const CALL_DAILY_LIMIT = 420
export const CALL_RETRY_COOLDOWN_HOURS = 4
export const CALL_MAX_UNANSWERED_RETRIES = 1
/** תקרת תקציב חודשית לשיחות בוט בדולרים (אפשר לשנות דרך VOICE_CALL_MONTHLY_BUDGET_USD). */
export const DEFAULT_CALL_MONTHLY_BUDGET_USD = 40
/** אומדן שמרני לעלות שיחה שנענתה בישראל (Twilio + AI קולי ~דקה): $0.10. */
export const CALL_ESTIMATED_COST_PER_ANSWERED_USD = 0.10
/** אומדן שמרני לשיחה שנענתה ע"י תא קולי / בעיצומה: $0.05. */
export const CALL_ESTIMATED_COST_PER_VOICEMAIL_USD = 0.05

export function getCallMonthlyBudgetUsd(): number {
  const raw = Number(process.env.VOICE_CALL_MONTHLY_BUDGET_USD)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CALL_MONTHLY_BUDGET_USD
}

/** תחילת החודש הקלנדרי הנוכחי בשעון ישראל (00:00 ב-1 לחודש). */
export function startOfIsraelMonth(now: Date): Date {
  const { year, month } = getIsraelParts(now)
  const approx = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0))
  return startOfIsraelDay(approx)
}

/** מחשב עלות חודשית משוערת בדולרים בצורה שמרנית כדי שלא נעבור לעולם את התקציב. */
export function estimateMonthlyCallSpendUsd(counts: {
  answered: number
  voicemail: number
  inProgress: number
}): number {
  const total =
    counts.answered * CALL_ESTIMATED_COST_PER_ANSWERED_USD +
    (counts.voicemail + counts.inProgress) * CALL_ESTIMATED_COST_PER_VOICEMAIL_USD
  return Math.round(total * 100) / 100
}

/** בודק כמה מהתקציב החודשי ($40) כבר נוצל החודש לפי השיחות שבוצעו. */
export async function getMonthlyVoiceCallBudgetStatus(now: Date = new Date()): Promise<{
  monthlySpendUsd: number
  monthlyBudgetUsd: number
  monthlyBudgetReached: boolean
  answeredThisMonth: number
}> {
  const monthStart = startOfIsraelMonth(now)
  const [answeredThisMonth, voicemailThisMonth, inProgressThisMonth] = await Promise.all([
    prisma.clientLead.count({
      where: {
        OR: [
          { voiceCallAt: { gte: monthStart } },
          { voiceCallAttemptedAt: { gte: monthStart }, voiceCallResult: 'answered' },
        ],
      },
    }),
    prisma.clientLead.count({
      where: { voiceCallAttemptedAt: { gte: monthStart }, voiceCallResult: 'voicemail' },
    }),
    prisma.clientLead.count({
      where: { voiceCallAttemptedAt: { gte: monthStart }, voiceCallAt: null, voiceCallResult: null },
    }),
  ])

  const monthlyBudgetUsd = getCallMonthlyBudgetUsd()
  const monthlySpendUsd = estimateMonthlyCallSpendUsd({
    answered: answeredThisMonth,
    voicemail: voicemailThisMonth,
    inProgress: inProgressThisMonth,
  })
  return {
    monthlySpendUsd,
    monthlyBudgetUsd,
    monthlyBudgetReached: monthlySpendUsd >= monthlyBudgetUsd,
    answeredThisMonth,
  }
}
/**
 * רצפת המרווח בין חיוגים: ה-cron רץ כל דקה, כך שבפועל השיחה הבאה יוצאת בטיק הבא אחרי
 * שהקודמת דווחה כהסתיימה (Twilio status callback / הבוט). החיוג עצמו נחסם כל עוד יש
 * שיחה "בעיצומה" (ראה decideAutoCall.callInProgress).
 */
export const CALL_MIN_GAP_MINUTES = 1
/**
 * אחרי כמה דקות בלי תוצאה מהבוט/Twilio מסמנים את השיחה כ"אין מענה" ומשחררים את התור.
 * שיחות המכירה קצרות (≤60 שניות) וה-callback של Twilio כמעט מיידי, לכן 5 דקות מספיקות.
 */
export const CALL_RESULT_GRACE_MINUTES = 5

/** תוצאת חיוג שנשמרת על הליד (voiceCallResult). */
export type VoiceCallResult = 'answered' | 'no_answer' | 'busy' | 'failed' | 'voicemail'
export const VOICE_CALL_RESULTS: readonly VoiceCallResult[] = ['answered', 'no_answer', 'busy', 'failed', 'voicemail']
/** תוצאות שמשמעותן "לא הייתה שיחה בפועל" - משמש לתצוגת "לא היה מענה". */
export const UNANSWERED_CALL_RESULTS: readonly VoiceCallResult[] = ['no_answer', 'busy', 'failed', 'voicemail']
/** תוצאות שמתאימות לחיוג חוזר אוטומטי (לא חוזרים על failed או answered). */
export const UNANSWERED_RETRY_RESULTS: readonly VoiceCallResult[] = ['no_answer', 'busy', 'voicemail']

/** סופר כמה ניסיונות חיוג חוזר אוטומטי כבר בוצעו על הליד לפי תגיות ההערות. */
export function countUnansweredRetries(notes: string | null | undefined): number {
  if (!notes) return 0
  const matches = notes.match(/\[חיוג חוזר #\d+\]/g)
  return matches ? matches.length : 0
}

/** בודק אם ליד שלא ענה זכאי לחיוג חוזר (אחרי cooldown ומתחת לתקרת הניסיונות). */
export function isEligibleForUnansweredRetry(
  lead: {
    autoCallEnabled: boolean
    phone: string | null
    status: string
    voiceCallAt: Date | null
    voiceCallAttemptedAt: Date | null
    voiceCallResult: string | null
    notes: string | null
  },
  now: Date
): boolean {
  if (!lead.autoCallEnabled || !lead.phone || lead.status === 'not_relevant') return false
  if (lead.voiceCallAt) return false
  if (!lead.voiceCallResult || !(UNANSWERED_RETRY_RESULTS as readonly string[]).includes(lead.voiceCallResult)) {
    return false
  }
  if (!lead.voiceCallAttemptedAt) return false
  const cooldownMs = CALL_RETRY_COOLDOWN_HOURS * 60 * 60 * 1000
  if (now.getTime() - lead.voiceCallAttemptedAt.getTime() < cooldownMs) return false
  return countUnansweredRetries(lead.notes) < CALL_MAX_UNANSWERED_RETRIES
}

/** ממיר מספר ישראלי לפורמט E.164 (+972...) הנדרש לשיחה יוצאת. */
export function toE164Israel(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '')
  if (digits.startsWith('+')) return digits.length >= 9 ? digits : null
  if (digits.startsWith('972')) return `+${digits}`
  if (digits.startsWith('0') && digits.length >= 9) return `+972${digits.slice(1)}`
  return null
}

export type CallTriggerResult =
  | { ok: true; callSid?: string }
  | { ok: false; error: string; code: 'not_configured' | 'invalid_phone' | 'bot_error' }

/** מבקש מהבוט הקולי להתחיל שיחה יוצאת לליד. לא מעדכן את מסד הנתונים. */
export async function triggerLeadVoiceCall(lead: {
  id: string
  name: string | null
  phone: string | null
}): Promise<CallTriggerResult> {
  const voiceBotBaseUrl = process.env.VOICE_BOT_BASE_URL
  const voiceApiKey = process.env.VOICE_API_KEY
  if (!voiceBotBaseUrl || !voiceApiKey) {
    return {
      ok: false,
      code: 'not_configured',
      error: 'שיחות מכירה אוטומטיות לא מוגדרות (VOICE_BOT_BASE_URL/VOICE_API_KEY)',
    }
  }

  const e164Phone = lead.phone ? toE164Israel(lead.phone) : null
  if (!e164Phone) {
    return { ok: false, code: 'invalid_phone', error: 'מספר הטלפון של הליד חסר או לא תקין' }
  }

  try {
    const url = new URL('/outbound-calls/trigger', voiceBotBaseUrl)
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': voiceApiKey },
      body: JSON.stringify({ leadId: lead.id, phone: e164Phone, companyName: lead.name }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return { ok: false, code: 'bot_error', error: data.error || 'שגיאה בהתחלת השיחה' }
    }
    return { ok: true, callSid: data.callSid }
  } catch {
    return { ok: false, code: 'bot_error', error: 'שגיאה בחיבור לשרת הבוט הקולי' }
  }
}

/** מתי חויג לליד בפעם האחרונה (לפי חיוג המערכת או תוצאה שהבוט דיווח). */
export function getLastCallAt(lead: {
  voiceCallAttemptedAt: Date | null
  voiceCallAt: Date | null
}): Date | null {
  const times = [lead.voiceCallAttemptedAt, lead.voiceCallAt].filter((d): d is Date => Boolean(d))
  if (times.length === 0) return null
  return new Date(Math.max(...times.map((d) => d.getTime())))
}

export type AutoCallSkipReason =
  | 'paused'
  | 'not a work day'
  | 'outside working hours'
  | 'daily limit reached'
  | 'monthly budget reached'
  | 'waiting for interval'
  | 'call in progress'

/** החלטה טהורה: האם מותר לחייג עכשיו שיחה אוטומטית נוספת. */
export function decideAutoCall(input: {
  now: Date
  paused: boolean
  callsToday: number
  lastAttemptAt: Date | null
  /** יש שיחה שחויגה לאחרונה ועדיין לא התקבלה עליה תוצאה - כנראה עדיין בעיצומה. */
  callInProgress?: boolean
  /** הוצאה חודשית משוערת עד כה בדולרים. */
  monthlySpendUsd?: number
  /** תקרת תקציב חודשית בדולרים (ברירת מחדל: $40). */
  monthlyBudgetUsd?: number
}): { allowed: true } | { allowed: false; reason: AutoCallSkipReason } {
  if (input.paused) return { allowed: false, reason: 'paused' }
  if (!isIsraelWorkDay(input.now)) return { allowed: false, reason: 'not a work day' }
  const { hour } = getIsraelParts(input.now)
  if (hour < CALL_START_HOUR || hour >= CALL_END_HOUR) {
    return { allowed: false, reason: 'outside working hours' }
  }
  const budgetCap = input.monthlyBudgetUsd ?? DEFAULT_CALL_MONTHLY_BUDGET_USD
  if (input.monthlySpendUsd !== undefined && input.monthlySpendUsd >= budgetCap) {
    return { allowed: false, reason: 'monthly budget reached' }
  }
  if (input.callsToday >= CALL_DAILY_LIMIT) return { allowed: false, reason: 'daily limit reached' }
  if (
    input.lastAttemptAt &&
    input.now.getTime() - input.lastAttemptAt.getTime() < CALL_MIN_GAP_MINUTES * 60000
  ) {
    return { allowed: false, reason: 'waiting for interval' }
  }
  if (input.callInProgress) return { allowed: false, reason: 'call in progress' }
  return { allowed: true }
}

/**
 * תנאי "שיחה בעיצומה": חויגה בתוך חלון ה-grace האחרון ועדיין אין עליה שום דיווח
 * (לא תוצאה מ-Twilio ולא דיווח עניין מהבוט). כל עוד יש ליד כזה - לא מחייגים את הבא.
 */
export function callInProgressWhere(now: Date) {
  const cutoff = new Date(now.getTime() - CALL_RESULT_GRACE_MINUTES * 60000)
  return { voiceCallAttemptedAt: { gte: cutoff }, voiceCallAt: null, voiceCallResult: null }
}

/**
 * תנאי הסינון של לידים שממתינים בתור החיוג האוטומטי. התור "רץ חופשי": כל ליד עם
 * טלפון שעוד לא חויג אליו נכנס, בלי תלות בשליחת מייל. ההגנה מפני חיוג חוזר היא
 * voiceCallAttemptedAt/voiceCallAt (פעם אחת לליד) + בדיקת מספר כפול בזמן החיוג.
 */
export const AUTO_CALL_QUEUE_WHERE = {
  autoCallEnabled: true,
  phone: { not: null },
  voiceCallAttemptedAt: null,
  voiceCallAt: null,
  status: { not: 'not_relevant' },
}

/** מפתח השוואה למספר טלפון: 8 הספרות האחרונות, כך שפורמטים שונים של אותו מספר מזוהים. */
export function phoneMatchKey(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 8 ? digits.slice(-8) : null
}

/**
 * רשת ביטחון: שיחות שחויגו לפני יותר מ-CALL_RESULT_GRACE_MINUTES ולא התקבל עליהן שום
 * דיווח (לא מהבוט ולא מ-Twilio) נרשמות כ"אין מענה". אידמפוטנטי - רק voiceCallResult=null.
 */
export async function settleUnreportedCalls(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - CALL_RESULT_GRACE_MINUTES * 60000)
  const stale = await prisma.clientLead.findMany({
    where: { voiceCallAttemptedAt: { not: null, lt: cutoff }, voiceCallAt: null, voiceCallResult: null },
    select: { id: true, notes: true },
    take: 50,
  })
  if (stale.length === 0) return 0

  const stamp = now.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
  const note = `[${stamp}] אין מענה (לא התקבל דיווח)`
  let settled = 0
  for (const lead of stale) {
    const res = await prisma.clientLead
      .updateMany({
        where: { id: lead.id, voiceCallResult: null, voiceCallAt: null },
        data: { voiceCallResult: 'no_answer', notes: lead.notes ? `${lead.notes}\n${note}` : note },
      })
      .catch(() => ({ count: 0 }))
    settled += res.count
  }
  return settled
}

/**
 * מריץ מה-cron (כל דקה): מחייג לכל היותר לליד אחד בכל ריצה. כל ליד מקבל ניסיון
 * חיוג אוטומטי אחד בלבד - גם אם הניסיון נכשל הוא לא חוזר לתור, כדי שלעולם לא
 * תיווצר לולאת חיוג חוזר לאותו מספר.
 */
export async function processAutoCallQueue(now: Date = new Date()): Promise<{
  processed: number
  called: number
  failed: number
  settled: number
  skippedReason?: string
}> {
  const settled = await settleUnreportedCalls(now).catch(() => 0)
  const idle = { processed: 0, called: 0, failed: 0, settled }

  const settings = await getOutreachAutomationSettings()
  const todayStart = startOfIsraelDay(now)
  const [callsToday, lastAttempt, inProgress, budgetStatus] = await Promise.all([
    prisma.clientLead.count({ where: { voiceCallAttemptedAt: { gte: todayStart } } }),
    prisma.clientLead.findFirst({
      where: { voiceCallAttemptedAt: { not: null } },
      orderBy: { voiceCallAttemptedAt: 'desc' },
      select: { voiceCallAttemptedAt: true },
    }),
    prisma.clientLead.count({ where: callInProgressWhere(now) }),
    getMonthlyVoiceCallBudgetStatus(now),
  ])

  const decision = decideAutoCall({
    now,
    paused: settings.callPaused,
    callsToday,
    lastAttemptAt: lastAttempt?.voiceCallAttemptedAt ?? null,
    callInProgress: inProgress > 0,
    monthlySpendUsd: budgetStatus.monthlySpendUsd,
    monthlyBudgetUsd: budgetStatus.monthlyBudgetUsd,
  })
  if (!decision.allowed) return { ...idle, skippedReason: decision.reason }

  // עדיפות 1: כל הלידים החדשים שעוד לא חויגו מעולם — בוחרים את בעל העדיפות הגבוהה ביותר ומסננים לא רלוונטיים
  const markLeadNotRelevant = async (
    lead: { id: string; notes: string | null },
    reason: string | undefined
  ) => {
    const filterNote = `סונן אוטומטית: ${reason || 'לא רלוונטי'}`
    const updatedNotes = lead.notes
      ? lead.notes.includes(filterNote)
        ? lead.notes
        : `${lead.notes}\n${filterNote}`
      : filterNote
    await prisma.clientLead
      .updateMany({
        where: { id: lead.id, status: { not: 'not_relevant' } },
        data: { autoCallEnabled: false, status: 'not_relevant', notes: updatedNotes },
      })
      .catch(() => {})
  }

  const newCandidates = await prisma.clientLead.findMany({
    where: AUTO_CALL_QUEUE_WHERE,
    orderBy: { createdAt: 'asc' },
    take: 25,
  })

  const relevantNew: Array<{ lead: (typeof newCandidates)[number]; priority: number }> = []
  for (const candidate of newCandidates) {
    const rel = evaluateLeadRelevance({
      name: candidate.name,
      email: candidate.email,
      jobType: candidate.jobType,
      notes: candidate.notes,
    })
    if (!rel.relevant) {
      await markLeadNotRelevant(candidate, rel.reason)
      continue
    }
    relevantNew.push({ lead: candidate, priority: rel.priority })
  }
  relevantNew.sort((a, b) => a.priority - b.priority)

  let next = relevantNew[0]?.lead ?? null
  let isRetry = false
  let prevAttemptAt: Date | null = null
  let prevResult: string | null = null
  let prevNotes: string | null = null

  if (next) {
    // תפיסה אטומית לליד חדש: רק ריצה אחת מצליחה לסמן את הליד
    const claimed = await prisma.clientLead.updateMany({
      where: { id: next.id, voiceCallAttemptedAt: null },
      data: { voiceCallAttemptedAt: now },
    })
    if (claimed.count !== 1) return idle
  } else {
    // עדיפות 2: רק כשכל הלידים החדשים הסתיימו — חוזר אוטומטית ללידים שלא ענו (ניסיון חוזר אחד בלבד, אחרי 4 שעות)
    const cooldownCutoff = new Date(now.getTime() - CALL_RETRY_COOLDOWN_HOURS * 60 * 60 * 1000)
    const retryCandidates = await prisma.clientLead.findMany({
      where: {
        autoCallEnabled: true,
        phone: { not: null },
        status: { not: 'not_relevant' },
        voiceCallAt: null,
        voiceCallResult: { in: [...UNANSWERED_RETRY_RESULTS] },
        voiceCallAttemptedAt: { not: null, lt: cooldownCutoff },
      },
      orderBy: { voiceCallAttemptedAt: 'asc' },
      take: 25,
    })

    const relevantRetries: Array<{ lead: (typeof retryCandidates)[number]; priority: number }> = []
    for (const candidate of retryCandidates) {
      if (!isEligibleForUnansweredRetry(candidate, now)) continue
      const rel = evaluateLeadRelevance({
        name: candidate.name,
        email: candidate.email,
        jobType: candidate.jobType,
        notes: candidate.notes,
      })
      if (!rel.relevant) {
        await markLeadNotRelevant(candidate, rel.reason)
        continue
      }
      relevantRetries.push({ lead: candidate, priority: rel.priority })
    }
    relevantRetries.sort((a, b) => a.priority - b.priority)

    const eligible = relevantRetries[0]?.lead
    if (!eligible) return idle

    const retryNum = countUnansweredRetries(eligible.notes) + 1
    const stamp = now.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
    const retryNote = `[${stamp}] [חיוג חוזר #${retryNum}] חיוג חוזר לליד שלא ענה`
    const updatedNotes = eligible.notes ? `${eligible.notes}\n${retryNote}` : retryNote

    const claimed = await prisma.clientLead.updateMany({
      where: {
        id: eligible.id,
        voiceCallAttemptedAt: eligible.voiceCallAttemptedAt,
        voiceCallAt: null,
      },
      data: {
        voiceCallAttemptedAt: now,
        voiceCallResult: null,
        notes: updatedNotes,
      },
    })
    if (claimed.count !== 1) return idle

    next = { ...eligible, notes: updatedNotes }
    isRetry = true
    prevAttemptAt = eligible.voiceCallAttemptedAt
    prevResult = eligible.voiceCallResult
    prevNotes = eligible.notes
  }

  // בדיקת מספר כפול רק בחיוג ראשון (לא בחיוג חוזר מכוון)
  const key = !isRetry && next.phone ? phoneMatchKey(next.phone) : null
  if (key) {
    const alreadyCalled = await prisma.clientLead.findFirst({
      where: {
        id: { not: next.id },
        phone: { endsWith: key },
        OR: [{ voiceCallAttemptedAt: { not: null } }, { voiceCallAt: { not: null } }],
      },
      select: { id: true },
    })
    if (alreadyCalled) {
      const stamp = now.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
      const skipNote = `[${stamp}] לא חויג: למספר הזה כבר חויג דרך ליד אחר`
      await prisma.clientLead
        .update({
          where: { id: next.id },
          data: {
            voiceCallAttemptedAt: null,
            autoCallEnabled: false,
            notes: next.notes ? `${next.notes}\n${skipNote}` : skipNote,
          },
        })
        .catch(() => {})
      return { ...idle, skippedReason: 'duplicate phone' }
    }
  }

  const result = await triggerLeadVoiceCall(next)
  if (result.ok) {
    await prisma.clientLead
      .update({
        where: { id: next.id },
        data: { status: next.status === 'new' ? 'contacted' : next.status, lastContactedAt: now },
      })
      .catch(() => {})
    return { processed: 1, called: 1, failed: 0, settled }
  }

  // אם הבוט בכלל לא מוגדר, לא "שורפים" את הליד - מחזירים אותו למצבו הקודם ועוצרים.
  if (result.code === 'not_configured') {
    await prisma.clientLead
      .update({
        where: { id: next.id },
        data: isRetry
          ? { voiceCallAttemptedAt: prevAttemptAt, voiceCallResult: prevResult, notes: prevNotes }
          : { voiceCallAttemptedAt: null },
      })
      .catch(() => {})
    return { ...idle, skippedReason: 'voice bot not configured' }
  }

  const timestamp = now.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
  const note = `[${timestamp} - חיוג אוטומטי נכשל] ${result.error}`
  await prisma.clientLead
    .update({
      where: { id: next.id },
      data: { voiceCallResult: 'failed', notes: next.notes ? `${next.notes}\n${note}` : note },
    })
    .catch(() => {})
  await prisma.clientOutreachLog
    .create({
      data: {
        channel: 'voice-call',
        targetName: next.name,
        targetValue: next.phone ? maskPhone(next.phone) : 'unknown',
        status: 'failed',
        errorReason: result.error,
      },
    })
    .catch(() => {})

  return { processed: 1, called: 0, failed: 1, settled }
}
