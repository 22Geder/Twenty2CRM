import { NextResponse } from "next/server"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"

const headers = { "Cache-Control": "private, no-store" }

// POST /api/facebook/group-templates/auto-generate-by-city
// בונה (או מעדכן) תבנית קבוצות מוכנה אחת לכל עיר שיש בה קבוצות "דרושים" פעילות - "דרושים - {עיר}" -
// כך שמגייס יכול לבחור בלחיצה אחת את כל קבוצות הדרושים הפעילות בעיר נתונה, בלי לסמן אחת-אחת.
// ניתן להריץ שוב בכל רגע (אחרי סנכרון) - התבניות מתעדכנות (לא נוצרות כפולות) לפי השם הייחודי.
export async function POST() {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-group-templates-autogen:${authorization.user.id}`, 10, 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות" }, { status: 429, headers })
  }

  try {
    const groups = await prisma.facebookGroup.findMany({
      where: { active: true, isJobRelated: true, city: { not: null } },
      select: { id: true, city: true },
    })

    const groupIdsByCity = new Map<string, string[]>()
    for (const group of groups) {
      if (!group.city) continue
      const list = groupIdsByCity.get(group.city) ?? []
      list.push(group.id)
      groupIdsByCity.set(group.city, list)
    }

    const results: Array<{ city: string; name: string; groupCount: number }> = []
    for (const [city, groupIds] of groupIdsByCity) {
      const name = `דרושים - ${city}`
      const existing = await prisma.facebookGroupTemplate.findUnique({
        where: { createdById_name: { createdById: authorization.user.id, name } },
        select: { id: true },
      })
      if (existing) {
        await prisma.facebookGroupTemplate.update({
          where: { id: existing.id },
          data: { groups: { set: groupIds.map((id) => ({ id })) } },
        })
      } else {
        await prisma.facebookGroupTemplate.create({
          data: {
            name,
            description: `כל קבוצות הדרושים הפעילות שתויגו לעיר ${city} - מתעדכנת אוטומטית`,
            createdById: authorization.user.id,
            groups: { connect: groupIds.map((id) => ({ id })) },
          },
        })
      }
      results.push({ city, name, groupCount: groupIds.length })
    }

    return NextResponse.json({ templates: results.sort((a, b) => b.groupCount - a.groupCount) }, { headers })
  } catch {
    console.error("[facebook-group-templates-autogen] Failed")
    return NextResponse.json({ error: "יצירת תבניות העיר נכשלה" }, { status: 500, headers })
  }
}
