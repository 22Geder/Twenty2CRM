import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"

const headers = { "Cache-Control": "private, no-store" }

// city: מחרוזת ריקה "" מתפרשת כניקוי התג (null) - ולא כעיר בשם ריק.
const patchSchema = z.object({
  city: z.string().trim().max(100).nullable().optional(),
  active: z.boolean().optional(),
})

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-group-patch:${authorization.user.id}`, 60, 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות" }, { status: 429, headers })
  }

  const { id } = await params
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: "נתונים לא תקינים" }, { status: 400, headers })
  }

  const { city, active } = parsed.data
  if (city === undefined && active === undefined) {
    return NextResponse.json({ error: "לא סופק שדה לעדכון" }, { status: 400, headers })
  }

  try {
    const group = await prisma.facebookGroup.update({
      where: { id },
      data: {
        // קביעת city ידנית מסמנת cityManuallySet=true (לא יידרס בסנכרון הבא); ניקוי ל-null מחזיר למצב אוטומטי.
        ...(city !== undefined ? { city: city === "" ? null : city, cityManuallySet: city !== "" } : {}),
        ...(active !== undefined ? { active } : {}),
      },
      select: { id: true, facebookGroupId: true, name: true, url: true, memberCount: true, imageUrl: true, city: true, cityManuallySet: true, isJobRelated: true, active: true, lastSyncedAt: true },
    })
    return NextResponse.json({ group }, { headers })
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as { code: string }).code === "P2025") {
      return NextResponse.json({ error: "הקבוצה לא נמצאה" }, { status: 404, headers })
    }
    console.error("[facebook-groups] Patch failed")
    return NextResponse.json({ error: "עדכון הקבוצה נכשל" }, { status: 500, headers })
  }
}
