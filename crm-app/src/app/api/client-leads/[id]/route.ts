import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { z } from "zod"
import { requireAdminSession } from "@/lib/require-admin"

export const runtime = "nodejs"

const PATCH_SCHEMA = z.object({
  status: z.enum(["new", "contacted", "responded", "not_relevant"]).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  voiceCallFollowedUp: z.boolean().optional(),
})

// PATCH /api/client-leads/[id] - עדכון סטטוס/הערות לליד שמור (new/contacted/responded/not_relevant),
// וגם סימון "טופל" עבור לידים שאמרו "כן" בשיחת הבוט הקולי (voiceCallFollowedUp).
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { session, error, status: authStatus } = await requireAdminSession()
  if (!session) {
    return NextResponse.json({ error }, { status: authStatus })
  }

  const { id } = await params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const parsed = PATCH_SCHEMA.safeParse(body)
  if (
    !parsed.success ||
    (!parsed.data.status && parsed.data.notes === undefined && parsed.data.voiceCallFollowedUp === undefined)
  ) {
    return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
  }

  try {
    const { voiceCallFollowedUp, ...rest } = parsed.data
    const lead = await prisma.clientLead.update({
      where: { id },
      data: {
        ...rest,
        ...(voiceCallFollowedUp !== undefined
          ? { voiceCallFollowedUp, voiceCallFollowedUpAt: voiceCallFollowedUp ? new Date() : null }
          : {}),
      },
    })
    return NextResponse.json({ lead })
  } catch (error) {
    console.error("[client-leads/[id]] update error", error)
    return NextResponse.json({ error: "ליד לא נמצא" }, { status: 404 })
  }
}
