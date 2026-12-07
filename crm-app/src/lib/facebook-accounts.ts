// ריבוי חשבונות פייסבוק (07.12.2026). עד היום הייתה במערכת שורת חשבון אחת; עכשיו כל חשבון שייך למשתמש ה-CRM
// שחיבר אותו (connectedById), ויש לו קבוצות, תור פרסום, מכסה יומית ומצב הגבלה משלו.
//   - "החשבון הראשי" = החשבון הוותיק ביותר. הוא משרת את כל המשתמשים שאין להם חשבון משלהם (התנהגות קודמת).
//   - חשבון נוסף משרת רק את הבעלים שלו, ועולה בהדרגה במכסה (secondaryAccountDailyCeiling).
//   - קבוצה ששני חשבונות חברים בה מפורסמת אוטומטית רק מהחשבון הוותיק - שלא ייצא אותו פוסט פעמיים באותה קבוצה.
// בלי שינוי סכמה: הכל נגזר מ-FacebookAccount.connectedById / createdAt ומ-FacebookGroup.accountId.

import { prisma } from "@/lib/prisma"
import { dailyLimitForDate, secondaryAccountDailyCeiling, MAX_POSTS_PER_DAY } from "@/lib/facebook-limits"

export type AccountRef = { id: string; connectedById?: string | null; createdAt?: Date | null }

export type AccountContext = {
  accountId: string
  isPrimary: boolean
  ownerId: string | null
  createdAt: Date | null
  /** סינון הפוסטים (ודרכם התזמונים) שהחשבון הזה אחראי לפרסם */
  postFilter: { createdById?: string | { notIn: string[] } }
  /** חשבונות ותיקים יותר - קבוצות משותפות איתם לא מפורסמות אוטומטית מהחשבון הזה */
  olderAccountIds: string[]
}

/** טהור: `accounts` ממוינים מהוותיק לחדש. */
export function buildAccountContext(accounts: AccountRef[], accountId: string): AccountContext | null {
  const index = accounts.findIndex((a) => a.id === accountId)
  if (index === -1) return null
  const account = accounts[index]
  const isPrimary = index === 0
  const secondaryOwnerIds = accounts.slice(1).map((a) => a.connectedById).filter((id): id is string => Boolean(id))
  const postFilter = isPrimary
    ? secondaryOwnerIds.length > 0 ? { createdById: { notIn: secondaryOwnerIds } } : {}
    : { createdById: account.connectedById ?? "__no_owner__" }
  return {
    accountId: account.id,
    isPrimary,
    ownerId: account.connectedById ?? null,
    createdAt: account.createdAt ?? null,
    postFilter,
    olderAccountIds: accounts.slice(0, index).map((a) => a.id),
  }
}

export async function listAccountRefs(): Promise<AccountRef[]> {
  const rows = await prisma.facebookAccount.findMany({ select: { id: true, connectedById: true, createdAt: true }, orderBy: { createdAt: "asc" } })
  return rows ?? []
}

/** הקשר של חשבון לפי מזהה; בלי מזהה - החשבון הראשי. */
export async function getAccountContext(accountId?: string | null): Promise<AccountContext | null> {
  const accounts = await listAccountRefs()
  if (accounts.length === 0) return null
  return buildAccountContext(accounts, accountId ?? accounts[0].id)
}

/** החשבון שמשתמש עובד מולו: החשבון שהוא עצמו חיבר, ואם אין לו - החשבון הראשי. */
export async function getAccountContextForUser(userId: string): Promise<AccountContext | null> {
  const accounts = await listAccountRefs()
  if (accounts.length === 0) return null
  const own = accounts.find((a, i) => i > 0 && a.connectedById === userId) ?? accounts.find((a) => a.connectedById === userId)
  return buildAccountContext(accounts, (own ?? accounts[0]).id)
}

/** היעד היומי של חשבון: הראשי לפי ההגדרות (עד 120); חשבון נוסף גם לפי מדרגות הוותק. משתנה מיום ליום ולא עגול. */
export function accountDailyLimit(account: Pick<AccountContext, "isPrimary" | "createdAt">, settingsLimit: number | null | undefined, now: Date = new Date()): number {
  const base = settingsLimit ?? MAX_POSTS_PER_DAY
  return dailyLimitForDate(now, account.isPrimary ? base : Math.min(base, secondaryAccountDailyCeiling(account.createdAt, now)))
}

/** תנאי Prisma לקבוצות שהחשבון מפרסם בהן אוטומטית: הקבוצות שלו, בלי קבוצות שחשבון ותיק יותר כבר חבר בהן. */
export async function publishGroupWhere(account: Pick<AccountContext, "accountId" | "olderAccountIds">): Promise<{ accountId: string; facebookGroupId?: { notIn: string[] } }> {
  if (account.olderAccountIds.length === 0) return { accountId: account.accountId }
  const shared = await prisma.facebookGroup.findMany({ where: { accountId: { in: account.olderAccountIds }, active: true }, select: { facebookGroupId: true } })
  const sharedIds = [...new Set((shared ?? []).map((g) => g.facebookGroupId))]
  return sharedIds.length > 0 ? { accountId: account.accountId, facebookGroupId: { notIn: sharedIds } } : { accountId: account.accountId }
}
