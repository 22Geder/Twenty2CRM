/**
 * תור חיוג אוטומטי (בוט קולי) ללידים של מעסיקים: במקום ללחוץ "התקשר" על כל ליד
 * בנפרד, האדמין טוען רשימה והמערכת מחייגת ליד אחד אחרי השני - שיחה אחת בלבד בכל
 * רגע נתון, רק בימים א׳-ה׳ בין 09:00 ל-15:30 שעון ישראל, עד 50 שיחות ביום, עם
 * הפסקה מינימלית של 30 שניות בין שיחות. מה שלא נכנס היום ממשיך אוטומטית במחרת.
 *
 * מבוסס על אותו דפוס כמו client-email-outreach-queue.ts (קרון כל דקה, תפיסה אטומית
 * של פריט, תקרה יומית). פריט עובר ל-DONE כשה-voice-bot מדווח סיום שיחה
 * (PATCH /api/voice/client-leads -> markVoiceCallFinished) או אחרי timeout.
 */
import { prisma } from './prisma'
import { maskPhone } from './client-outreach'
import { getIsraelParts, startOfIsraelDay } from './israel-time'
import { getCooldownBlockMessage, toE164Israel, triggerVoiceCall } from './voice-call-trigger'

export const DAILY_START_HOUR = 9
export const DAILY_END_HOUR = 15
export const DAILY_END_MINUTE = 30
/** ימים מותרים לחיוג (0=ראשון ... 6=שבת, לפי תאריך בישראל) - א׳ עד ה׳ בלבד. */
export const ALLOWED_WEEKDAYS: ReadonlyArray<number> = [0, 1, 2, 3, 4]
export const DAILY_CALL_LIMIT = 50
export const MIN_GAP_SECONDS = 30
/** אם הבוט לא דיווח סיום שיחה תוך זמן זה - הפריט נסגר כדי לא לתקוע את התור. */
export const CALL_TIMEOUT_MINUTES = 3
export const MAX_QUEUE_TARGETS = 2000

export const SCHEDULE_DAYS_LABEL = 'א׳–ה׳'

const pad2 = (n: number) => String(n).padStart(2, '0')
export const SCHEDULE_WINDOW_LABEL = `${SCHEDULE_DAYS_LABEL} ${pad2(DAILY_START_HOUR)}:00–${pad2(DAILY_END_HOUR)}:${pad2(DAILY_END_MINUTE)}`

/** האם הרגע הנתון בתוך חלון החיוג (יום + שעה בשעון ישראל). */
export function isWithinCallingWindow(now: Date = new Date()): boolean {
  const { hour, minute, weekday } = getIsraelParts(now)
  if (!ALLOWED_WEEKDAYS.includes(weekday)) return false
  const minutesOfDay = hour * 60 + minute
  const start = DAILY_START_HOUR * 60
  const end = DAILY_END_HOUR * 60 + DAILY_END_MINUTE
  return minutesOfDay >= start && minutesOfDay < end
}

export type VoiceQueueSkipReason =
  | 'no_phone'
  | 'invalid_phone'
  | 'not_relevant'
  | 'cooldown'
  | 'already_queued'
  | 'duplicate_phone'
  | 'not_found'

export const SKIP_REASON_LABELS: Record<VoiceQueueSkipReason, string> = {
  no_phone: 'אין טלפון',
  invalid_phone: 'טלפון לא תקין',
  not_relevant: 'מסומן כלא רלוונטי',
  cooldown: 'כבר יצרנו קשר (צינון 450 יום)',
  already_queued: 'כבר בתור',
  duplicate_phone: 'מספר כפול ברשימה',
  not_found: 'ליד לא נמצא',
}

/**
 * מוסיף לידים לתור החיוג. מדלג (בלי להכניס) על לידים ללא טלפון / טלפון לא תקין /
 * "לא רלוונטי" / בתוך תקופת הצינון / שכבר ממתינים או מחויגים כרגע, ומסיר כפילויות
 * לפי מספר טלפון (גם מול מה שכבר בתור).
 */
export async function enqueueVoiceCallLeads(leadIds: string[]): Promise<{
  queued: number
  skipped: number
  skippedReasons: Partial<Record<VoiceQueueSkipReason, number>>
}> {
  const uniqueIds = Array.from(new Set(leadIds)).slice(0, MAX_QUEUE_TARGETS)
  const skippedReasons: Partial<Record<VoiceQueueSkipReason, number>> = {}
  const skip = (reason: VoiceQueueSkipReason) => {
    skippedReasons[reason] = (skippedReasons[reason] ?? 0) + 1
  }

  if (uniqueIds.length === 0) return { queued: 0, skipped: 0, skippedReasons }

  const [leads, activeItems] = await Promise.all([
    prisma.clientLead.findMany({ where: { id: { in: uniqueIds } } }),
    prisma.clientVoiceCallQueueItem.findMany({
      where: { status: { in: ['QUEUED', 'CALLING'] } },
      select: { leadId: true, phone: true },
    }),
  ])

  const leadById = new Map(leads.map((l) => [l.id, l]))
  const activeLeadIds = new Set(activeItems.map((i) => i.leadId))
  const seenPhones = new Set(activeItems.map((i) => i.phone))

  const toInsert: Array<{ leadId: string; targetName: string | null; phone: string }> = []

  for (const id of uniqueIds) {
    const lead = leadById.get(id)
    if (!lead) {
      skip('not_found')
      continue
    }
    if (!lead.phone) {
      skip('no_phone')
      continue
    }
    const e164 = toE164Israel(lead.phone)
    if (!e164 || !/^\+\d{9,15}$/.test(e164)) {
      skip('invalid_phone')
      continue
    }
    if (lead.status === 'not_relevant') {
      skip('not_relevant')
      continue
    }
    if (getCooldownBlockMessage(lead)) {
      skip('cooldown')
      continue
    }
    if (activeLeadIds.has(lead.id)) {
      skip('already_queued')
      continue
    }
    if (seenPhones.has(e164)) {
      skip('duplicate_phone')
      continue
    }
    seenPhones.add(e164)
    toInsert.push({ leadId: lead.id, targetName: lead.name, phone: e164 })
  }

  if (toInsert.length > 0) {
    await prisma.clientVoiceCallQueueItem.createMany({
      data: toInsert.map((t) => ({ ...t, status: 'QUEUED' })),
    })
  }

  const skipped = Object.values(skippedReasons).reduce((sum, n) => sum + (n ?? 0), 0)
  return { queued: toInsert.length, skipped, skippedReasons }
}

/** מבטל את כל הפריטים שעדיין ממתינים (QUEUED -> CANCELLED). שיחה שכבר יצאה לא מופסקת. */
export async function cancelPendingVoiceCalls(): Promise<number> {
  const result = await prisma.clientVoiceCallQueueItem.updateMany({
    where: { status: 'QUEUED' },
    data: { status: 'CANCELLED', finishedAt: new Date() },
  })
  return result.count
}

export interface VoiceCallQueueSummary {
  pending: number
  callingNow: number
  doneToday: number
  failedToday: number
  skippedToday: number
  dailyLimit: number
  nextItem: { targetName: string | null; phone: string } | null
  withinWorkingHours: boolean
  nextWindowLabel: string
}

export async function getVoiceCallQueueSummary(now: Date = new Date()): Promise<VoiceCallQueueSummary> {
  const todayStart = startOfIsraelDay(now)
  const [pending, callingNow, doneToday, failedToday, skippedToday, nextItem] = await Promise.all([
    prisma.clientVoiceCallQueueItem.count({ where: { status: 'QUEUED' } }),
    prisma.clientVoiceCallQueueItem.count({ where: { status: 'CALLING' } }),
    prisma.clientVoiceCallQueueItem.count({ where: { status: 'DONE', startedAt: { gte: todayStart } } }),
    prisma.clientVoiceCallQueueItem.count({ where: { status: 'FAILED', startedAt: { gte: todayStart } } }),
    prisma.clientVoiceCallQueueItem.count({ where: { status: 'SKIPPED', startedAt: { gte: todayStart } } }),
    prisma.clientVoiceCallQueueItem.findFirst({
      where: { status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      select: { targetName: true, phone: true },
    }),
  ])

  return {
    pending,
    callingNow,
    doneToday,
    failedToday,
    skippedToday,
    dailyLimit: DAILY_CALL_LIMIT,
    nextItem: nextItem ? { targetName: nextItem.targetName, phone: maskPhone(nextItem.phone) } : null,
    withinWorkingHours: isWithinCallingWindow(now),
    nextWindowLabel: SCHEDULE_WINDOW_LABEL,
  }
}

export interface VoiceCallQueueListItem {
  id: string
  leadId: string
  targetName: string | null
  phone: string // ממוסך
  status: string
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  errorReason: string | null
}

/** פריטים אחרונים בתור לתצוגה (טלפון ממוסך - 4 ספרות אחרונות בלבד). */
export async function listVoiceCallQueueItems(limit = 100): Promise<VoiceCallQueueListItem[]> {
  const items = await prisma.clientVoiceCallQueueItem.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 500),
  })
  return items.map((i) => ({
    id: i.id,
    leadId: i.leadId,
    targetName: i.targetName,
    phone: maskPhone(i.phone),
    status: i.status,
    createdAt: i.createdAt,
    startedAt: i.startedAt,
    finishedAt: i.finishedAt,
    errorReason: i.errorReason,
  }))
}

export interface ProcessVoiceQueueResult {
  processed: number
  called: number
  failed: number
  skipped: number
  skippedReason?: string
}

/**
 * מריץ מה-cron (כל דקה): מחייג לכל היותר ליד אחד בכל ריצה, ורק אם אין שיחה פעילה
 * כרגע, אנחנו בתוך חלון החיוג (א׳-ה׳ 09:00-15:30), לא הגענו לתקרה היומית ועברו
 * לפחות MIN_GAP_SECONDS מהשיחה הקודמת. תפיסה אטומית (QUEUED->CALLING) מונעת חיוג כפול.
 */
export async function processDueVoiceCallQueue(now: Date = new Date()): Promise<ProcessVoiceQueueResult> {
  const idle: ProcessVoiceQueueResult = { processed: 0, called: 0, failed: 0, skipped: 0 }

  // (a) שיחה שלא קיבלה דיווח סיום מהבוט תוך CALL_TIMEOUT_MINUTES - סוגרים כדי לא לתקוע את התור
  const timeoutCutoff = new Date(now.getTime() - CALL_TIMEOUT_MINUTES * 60 * 1000)
  await prisma.clientVoiceCallQueueItem.updateMany({
    where: { status: 'CALLING', startedAt: { lte: timeoutCutoff } },
    data: { status: 'DONE', finishedAt: now, errorReason: 'timeout - no callback' },
  })

  // (b) שיחה אחת בלבד בכל רגע נתון
  const callingNow = await prisma.clientVoiceCallQueueItem.count({ where: { status: 'CALLING' } })
  if (callingNow > 0) {
    return { ...idle, skippedReason: 'call in progress' }
  }

  // (c) חלון חיוג
  if (!isWithinCallingWindow(now)) {
    return { ...idle, skippedReason: 'outside working hours' }
  }

  // (d) תקרה יומית
  const todayStart = startOfIsraelDay(now)
  const usedToday = await prisma.clientVoiceCallQueueItem.count({
    where: { status: { in: ['DONE', 'FAILED'] }, startedAt: { gte: todayStart } },
  })
  if (usedToday >= DAILY_CALL_LIMIT) {
    return { ...idle, skippedReason: 'daily limit reached' }
  }

  // (e) הפסקה מינימלית מהשיחה הקודמת
  const lastItem = await prisma.clientVoiceCallQueueItem.findFirst({
    where: { startedAt: { not: null } },
    orderBy: { startedAt: 'desc' },
    select: { startedAt: true, finishedAt: true },
  })
  if (lastItem) {
    const lastMs = Math.max(lastItem.startedAt?.getTime() ?? 0, lastItem.finishedAt?.getTime() ?? 0)
    if (now.getTime() - lastMs < MIN_GAP_SECONDS * 1000) {
      return { ...idle, skippedReason: 'min gap not elapsed' }
    }
  }

  // (f) תפיסה אטומית של הפריט הוותיק ביותר שממתין
  const candidate = await prisma.clientVoiceCallQueueItem.findFirst({
    where: { status: 'QUEUED' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  if (!candidate) return idle

  const claimed = await prisma.clientVoiceCallQueueItem.updateMany({
    where: { id: candidate.id, status: 'QUEUED' },
    data: { status: 'CALLING', startedAt: now },
  })
  if (claimed.count === 0) return idle

  const item = await prisma.clientVoiceCallQueueItem.findUnique({ where: { id: candidate.id } })
  if (!item || item.status !== 'CALLING') return idle

  // (g) בדיקה חוזרת של הליד רגע לפני החיוג - ייתכן שהשתנה מאז שנכנס לתור
  const lead = await prisma.clientLead.findUnique({ where: { id: item.leadId } })
  const skipReason = !lead
    ? SKIP_REASON_LABELS.not_found
    : lead.status === 'not_relevant'
      ? SKIP_REASON_LABELS.not_relevant
      : getCooldownBlockMessage(lead)
  if (!lead || skipReason) {
    await prisma.clientVoiceCallQueueItem.update({
      where: { id: item.id },
      data: { status: 'SKIPPED', finishedAt: new Date(), errorReason: skipReason ?? SKIP_REASON_LABELS.not_found },
    })
    return { ...idle, processed: 1, skipped: 1 }
  }

  // (h) חיוג בפועל דרך ה-voice-bot
  const result = await triggerVoiceCall({ leadId: lead.id, phone: item.phone, companyName: lead.name })

  if (!result.ok) {
    await prisma.clientVoiceCallQueueItem.update({
      where: { id: item.id },
      data: { status: 'FAILED', finishedAt: new Date(), errorReason: result.error },
    })
    return { ...idle, processed: 1, failed: 1 }
  }

  await prisma.clientVoiceCallQueueItem.update({
    where: { id: item.id },
    data: { callSid: result.callSid ?? null },
  })
  // זהה למה שעושה כפתור "התקשר" הידני אחרי חיוג מוצלח
  await prisma.clientLead
    .update({ where: { id: lead.id }, data: { status: 'contacted', lastContactedAt: new Date() } })
    .catch(() => {})

  return { ...idle, processed: 1, called: 1 }
}

/**
 * נקרא כשה-voice-bot מדווח על סיום שיחה לליד (PATCH /api/voice/client-leads):
 * סוגר את פריט התור הפעיל של אותו ליד (CALLING -> DONE) כדי שהתור יתקדם לבא.
 */
export async function markVoiceCallFinished(leadId: string): Promise<number> {
  const result = await prisma.clientVoiceCallQueueItem.updateMany({
    where: { leadId, status: 'CALLING' },
    data: { status: 'DONE', finishedAt: new Date() },
  })
  return result.count
}
