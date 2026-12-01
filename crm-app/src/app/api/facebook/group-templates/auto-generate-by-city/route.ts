import { NextResponse } from "next/server"
import { requireApiUser } from "@/lib/api-authorization"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { refreshAutoGroupTemplates } from "@/lib/facebook-auto-templates"

const headers = { "Cache-Control": "private, no-store" }

// POST /api/facebook/group-templates/auto-generate-by-city
// בונה (או מעדכן) את כל התבניות המוכנות: לפי עיר, לפי תחום עיסוק, עיר×תחום ו"כל קבוצות הדרושים" -
// כך שמגייס בוחר בלחיצה אחת, בלי לסמן אחת-אחת. רץ גם אוטומטית בסוף כל סנכרון (ראה groups/sync), כאן - רענון ידני.
// ניתן להריץ שוב בכל רגע - התבניות מתעדכנות (לא נוצרות כפולות) לפי השם הייחודי.
export async function POST() {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-group-templates-autogen:${authorization.user.id}`, 10, 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות" }, { status: 429, headers })
  }

  try {
    const templates = await refreshAutoGroupTemplates(authorization.user.id)
    return NextResponse.json({ templates, count: templates.length, message: `${templates.length} תבניות מוכנות עודכנו` }, { headers })
  } catch {
    console.error("[facebook-group-templates-autogen] Failed")
    return NextResponse.json({ error: "יצירת התבניות המוכנות נכשלה" }, { status: 500, headers })
  }
}
