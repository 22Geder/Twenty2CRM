import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireApiUser } from "@/lib/api-authorization"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { updateReadyPost } from "@/lib/facebook-publish-board"

const headers = { "Cache-Control": "private, no-store" }

const patchSchema = z.object({
  content: z.string().min(1).max(8000).optional(),
  groupIds: z.array(z.string().uuid()).max(300).nullable().optional(),
  resetContent: z.boolean().optional(),
}).refine((d) => d.content !== undefined || d.groupIds !== undefined || d.resetContent, { message: "empty patch" })

// עריכת הפוסט המוכן של משרה מתוך הלוח: טקסט ו/או קבוצות יעד ידניות (null/[] = חזרה לבחירה אוטומטית לפי עיר).
export async function PATCH(request: NextRequest, context: { params: Promise<{ positionId: string }> }) {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  if (isRateLimited(`facebook-board-patch:${authorization.user.id}`, 120, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות - נסה שוב מאוחר יותר" }, { status: 429, headers })
  }

  try {
    const { positionId } = await context.params
    if (!z.string().uuid().safeParse(positionId).success) {
      return NextResponse.json({ error: "מזהה משרה לא תקין" }, { status: 400, headers })
    }
    const parsed = patchSchema.safeParse(await request.json())
    if (!parsed.success) return NextResponse.json({ error: "נתונים לא תקינים" }, { status: 400, headers })

    const result = await updateReadyPost(authorization.user.id, positionId, parsed.data)
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status, headers })
    return NextResponse.json({ success: true }, { headers })
  } catch {
    console.error("[facebook-board-patch] Failed")
    return NextResponse.json({ error: "העדכון נכשל" }, { status: 500, headers })
  }
}
