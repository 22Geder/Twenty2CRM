// סנכרון קבוצות פייסבוק + הכנת משרות (פוסטים מוכנים לכל משרה פעילה) — משותף לכפתור הידני
// ב-/api/facebook/groups/sync ולריצת הבוקר האוטומטית ב-/api/cron/facebook-morning-sync.
// כללי זהב:
// 1. לעולם לא דורסים תיוג עיר ידני (cityManuallySet=true) ולא דורסים תוכן פוסט שנערך ידנית.
// 2. מרעננים תבניות קבוצות אוטומטיות (לפי עיר / תחום / הכל) מיד אחרי סנכרון הקבוצות.
// 3. מכינים פוסט מוכן (ensureReadyPost) לכל משרה פעילה שעדיין אין לה פוסט מוכן,
//    ומעדכנים פוסטים אוטומטיים שלא נגעו בהם ידנית אם פרטי המשרה השתנו.

import type { Browser } from "playwright"
import { prisma } from "@/lib/prisma"
import { decryptFacebookSession } from "@/lib/facebook-session-crypto"
import { launchFacebookBrowser, createFacebookContext, scrapeJoinedGroups, isBlockedIndicatorUrl } from "@/lib/facebook-playwright"
import { detectIsraeliCityInText, looksLikeJobRelatedGroup } from "@/lib/facebook-city-match"
import { detectGroupCategory } from "@/lib/facebook-group-category"
import { refreshAutoGroupTemplates } from "@/lib/facebook-auto-templates"
import { syncPositionPostsWithActivePositions } from "@/lib/facebook-publish-board"
import { getAccountContext, getAccountContextForUser, listAccountRefs } from "@/lib/facebook-accounts"

export type FacebookMorningSyncResult =
  | {
      ok: true
      syncedGroupsCount: number
      autoTemplatesCount: number
      positionsSynced: {
        activePositions: number
        createdPosts: number
        refreshedPosts: number
        readyWithGroups: number
      }
      syncedAt: string
    }
  | {
      ok: false
      reason: "NOT_CONNECTED" | "BLOCKED" | "FAILED"
      error: string
    }

async function resolveFacebookOwnerUserId(connectedById: string | null): Promise<string | null> {
  if (connectedById) return connectedById
  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN", active: true },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  })
  return admin?.id ?? null
}

/**
 * מסנכרן את כל הקבוצות מחשבון הפייסבוק המחובר, מרענן תבניות קבוצות לפי עיר/תחום,
 * ומכין/מסנכרן פוסט מוכן לכל משרה פעילה במערכת.
 */
// ריבוי חשבונות: accountId מפורש (ריצת הבוקר עוברת על כל החשבונות), אחרת החשבון של המשתמש, אחרת החשבון הראשי.
export async function syncFacebookGroupsAndPositions(explicitUserId?: string, accountId?: string): Promise<FacebookMorningSyncResult> {
  const accountContext = accountId ? await getAccountContext(accountId) : explicitUserId ? await getAccountContextForUser(explicitUserId) : await getAccountContext()
  const account = await prisma.facebookAccount.findFirst({
    where: accountContext ? { id: accountContext.accountId } : undefined,
    select: { id: true, encryptedSession: true, status: true, connectedById: true },
    orderBy: { createdAt: "asc" },
  })
  if (!account || account.status !== "CONNECTED" || !account.encryptedSession) {
    return { ok: false, reason: "NOT_CONNECTED", error: "אין חשבון פייסבוק מחובר" }
  }

  const ownerId = explicitUserId ?? (await resolveFacebookOwnerUserId(account.connectedById))

  let browser: Browser | undefined
  try {
    const storageStateJson = decryptFacebookSession(account.encryptedSession)
    browser = await launchFacebookBrowser()
    const context = await createFacebookContext(browser, storageStateJson)

    const scraped = await scrapeJoinedGroups(context)

    const now = new Date()
    const scrapedIds = new Set(scraped.map((g) => g.facebookGroupId))

    // שימור תיוג עיר שהוגדר ידנית בלבד (cityManuallySet) - תיוג אוטומטי מחושב מחדש בכל סנכרון
    const existingStateByGroupId = new Map(
      (
        await prisma.facebookGroup.findMany({
          where: { accountId: account.id, facebookGroupId: { in: [...scrapedIds] } },
          select: { facebookGroupId: true, city: true, cityManuallySet: true },
        })
      ).map((g) => [g.facebookGroupId, g])
    )

    await prisma.$transaction([
      ...scraped.map((group) => {
        const detectedCity = detectIsraeliCityInText(group.name)
        const isJobRelated = looksLikeJobRelatedGroup(group.name)
        const category = detectGroupCategory(group.name)
        const existing = existingStateByGroupId.get(group.facebookGroupId)
        const nextCity = existing?.cityManuallySet ? existing.city : detectedCity
        return prisma.facebookGroup.upsert({
          where: { accountId_facebookGroupId: { accountId: account.id, facebookGroupId: group.facebookGroupId } },
          update: {
            name: group.name,
            url: group.url,
            memberCount: group.memberCount,
            city: nextCity,
            isJobRelated,
            category,
            active: true,
            missedSyncCount: 0,
            lastSeenAt: now,
            lastSyncedAt: now,
            ...(group.imageUrl ? { imageUrl: group.imageUrl } : {}),
          },
          create: {
            accountId: account.id,
            facebookGroupId: group.facebookGroupId,
            name: group.name,
            url: group.url,
            memberCount: group.memberCount,
            imageUrl: group.imageUrl,
            city: detectedCity,
            isJobRelated,
            category,
            lastSeenAt: now,
            lastSyncedAt: now,
          },
        })
      }),
      prisma.facebookAccount.update({ where: { id: account.id }, data: { lastSyncedGroupsAt: now, lastUsedAt: now } }),
    ])

    // קבוצות שלא הופיעו בגלילה הנוכחית: מתקנים תיוג עיר/תחום אוטומטי ומעלים missedSyncCount
    const existingGroups = await prisma.facebookGroup.findMany({
      where: { accountId: account.id, facebookGroupId: { notIn: [...scrapedIds] } },
      select: { id: true, name: true, missedSyncCount: true, cityManuallySet: true },
    })
    await Promise.all(
      existingGroups.map((group) =>
        prisma.facebookGroup.update({
          where: { id: group.id },
          data: {
            missedSyncCount: group.missedSyncCount + 1,
            active: group.missedSyncCount + 1 < 2,
            ...(group.cityManuallySet ? {} : { city: detectIsraeliCityInText(group.name) }),
            isJobRelated: looksLikeJobRelatedGroup(group.name),
            category: detectGroupCategory(group.name),
          },
        })
      )
    )

    let autoTemplatesCount = 0
    if (ownerId) {
      try {
        autoTemplatesCount = (await refreshAutoGroupTemplates(ownerId)).length
      } catch {
        console.error("[facebook-morning-sync] Auto templates refresh failed")
      }
    }

    let positionsSynced = { activePositions: 0, createdPosts: 0, refreshedPosts: 0, readyWithGroups: 0 }
    if (ownerId) {
      try {
        positionsSynced = await syncPositionPostsWithActivePositions(ownerId)
      } catch {
        console.error("[facebook-morning-sync] Positions post sync failed")
      }
    }

    return {
      ok: true,
      syncedGroupsCount: scraped.length,
      autoTemplatesCount,
      positionsSynced,
      syncedAt: now.toISOString(),
    }
  } catch (error) {
    const blocked = error instanceof Error && (error.message === "BLOCKED_INDICATOR" || isBlockedIndicatorUrl(error.message))
    if (blocked) {
      await prisma.facebookAccount.update({ where: { id: account.id }, data: { status: "SUSPECTED_BLOCKED" } })
      await prisma.facebookSchedule.updateMany({ where: { active: true, post: accountContext?.postFilter ?? {} }, data: { active: false, blockedReason: "SUSPECTED_BLOCK" } })
      const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, select: { id: true } })
      if (admin) {
        await prisma.notification
          .create({
            data: {
              title: "חשד לחסימת חשבון פייסבוק",
              message: "זוהה סימן חסימה (checkpoint/captcha) בזמן סנכרון קבוצות. הפרסום הושבת אוטומטית.",
              type: "SYSTEM",
              userId: admin.id,
            },
          })
          .catch(() => {})
      }
      return { ok: false, reason: "BLOCKED", error: "זוהה סימן חסימה בחשבון הפייסבוק" }
    }
    console.error("[facebook-morning-sync] Sync failed")
    return { ok: false, reason: "FAILED", error: "סנכרון הקבוצות נכשל" }
  } finally {
    await browser?.close().catch(() => {})
  }
}

/** ריצת הבוקר: מסנכרן כל חשבון פייסבוק מחובר בתורו. מחזיר את תוצאת החשבון הראשי + סיכום לכל חשבון. */
export async function syncAllFacebookAccounts(): Promise<{ primary: FacebookMorningSyncResult; accounts: { accountId: string; ok: boolean; syncedGroupsCount?: number; reason?: string }[] }> {
  const refs = await listAccountRefs()
  if (refs.length === 0) return { primary: { ok: false, reason: "NOT_CONNECTED", error: "אין חשבון פייסבוק מחובר" }, accounts: [] }
  let primary: FacebookMorningSyncResult | null = null
  const accounts: { accountId: string; ok: boolean; syncedGroupsCount?: number; reason?: string }[] = []
  for (const ref of refs) {
    const result = await syncFacebookGroupsAndPositions(undefined, ref.id)
    if (!primary) primary = result
    accounts.push(result.ok ? { accountId: ref.id, ok: true, syncedGroupsCount: result.syncedGroupsCount } : { accountId: ref.id, ok: false, reason: result.reason })
  }
  return { primary: primary!, accounts }
}
