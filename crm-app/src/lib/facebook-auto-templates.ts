// בניית/רענון תבניות קבוצות מוכנות אוטומטית - אחת לכל עיר, אחת לכל תחום עיסוק, עיר×תחום (כשיש מספיק קבוצות)
// ו"כל קבוצות הדרושים". נקרא אחרי כל סנכרון (וגם ידנית מהמסך) כדי שהתבניות תמיד ישקפו את המצב העדכני -
// מתעדכנות לפי שם ייחודי, לא נוצרות כפולות. כך מגייס לא צריך לבחור קבוצות אחת-אחת - הכל כבר מסודר במקום שלו.

import { prisma } from "@/lib/prisma"
import { getAccountContextForUser } from "@/lib/facebook-accounts"
import { categoryLabel } from "@/lib/facebook-group-category"

export const AUTO_TEMPLATE_PREFIX_CITY = "דרושים - "
export const AUTO_TEMPLATE_PREFIX_CATEGORY = "תחום - "
export const AUTO_TEMPLATE_ALL_NAME = "כל קבוצות הדרושים"
const MIN_GROUPS_FOR_CITY_CATEGORY_TEMPLATE = 3

export type AutoTemplateResult = { kind: "city" | "category" | "cityCategory" | "all"; name: string; groupCount: number }

export async function refreshAutoGroupTemplates(createdById: string): Promise<AutoTemplateResult[]> {
  // תבניות של משתמש נבנות רק מהקבוצות של חשבון הפייסבוק שלו
  const account = await getAccountContextForUser(createdById)
  const groups = await prisma.facebookGroup.findMany({
    where: { active: true, isJobRelated: true, ...(account ? { accountId: account.accountId } : {}) },
    select: { id: true, city: true, category: true },
  })

  const byCity = new Map<string, string[]>()
  const byCategory = new Map<string, string[]>()
  const byCityCategory = new Map<string, { city: string; category: string; ids: string[] }>()
  for (const group of groups) {
    const category = group.category ?? "GENERAL"
    byCategory.set(category, [...(byCategory.get(category) ?? []), group.id])
    if (group.city) {
      byCity.set(group.city, [...(byCity.get(group.city) ?? []), group.id])
      const key = `${group.city}::${category}`
      const entry = byCityCategory.get(key) ?? { city: group.city, category, ids: [] }
      entry.ids.push(group.id)
      byCityCategory.set(key, entry)
    }
  }

  const plans: Array<AutoTemplateResult & { description: string; groupIds: string[] }> = []
  for (const [city, ids] of byCity) {
    plans.push({ kind: "city", name: `${AUTO_TEMPLATE_PREFIX_CITY}${city}`, groupCount: ids.length, groupIds: ids, description: `כל קבוצות הדרושים הפעילות שתויגו לעיר ${city} - מתעדכנת אוטומטית בכל סנכרון` })
  }
  for (const [category, ids] of byCategory) {
    const label = categoryLabel(category)
    plans.push({ kind: "category", name: `${AUTO_TEMPLATE_PREFIX_CATEGORY}${label}`, groupCount: ids.length, groupIds: ids, description: `כל קבוצות הדרושים בתחום ${label} (בכל הארץ) - מתעדכנת אוטומטית בכל סנכרון` })
  }
  for (const { city, category, ids } of byCityCategory.values()) {
    if (category === "GENERAL" || ids.length < MIN_GROUPS_FOR_CITY_CATEGORY_TEMPLATE) continue
    const label = categoryLabel(category)
    plans.push({ kind: "cityCategory", name: `${label} - ${city}`, groupCount: ids.length, groupIds: ids, description: `קבוצות דרושים בתחום ${label} בעיר ${city} - מתעדכנת אוטומטית בכל סנכרון` })
  }
  if (groups.length > 0) {
    plans.push({ kind: "all", name: AUTO_TEMPLATE_ALL_NAME, groupCount: groups.length, groupIds: groups.map((g) => g.id), description: "כל קבוצות הדרושים הפעילות - בחר הכל בלחיצה אחת (יפוצל אוטומטית לפוסטים של עד 10 קבוצות)" })
  }

  for (const plan of plans) {
    const existing = await prisma.facebookGroupTemplate.findUnique({
      where: { createdById_name: { createdById, name: plan.name } },
      select: { id: true },
    })
    if (existing) {
      await prisma.facebookGroupTemplate.update({
        where: { id: existing.id },
        data: { description: plan.description, groups: { set: plan.groupIds.map((id) => ({ id })) } },
      })
    } else {
      await prisma.facebookGroupTemplate.create({
        data: { name: plan.name, description: plan.description, createdById, groups: { connect: plan.groupIds.map((id) => ({ id })) } },
      })
    }
  }

  return plans.map(({ kind, name, groupCount }) => ({ kind, name, groupCount })).sort((a, b) => b.groupCount - a.groupCount)
}
