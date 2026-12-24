import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"
import { updateTeamTask, replaceTeamGroup } from "@/lib/facebook-team"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }
const count = z.number().int().min(0).max(10_000).nullable().optional()
const schema = z.object({
  replace: z.boolean().optional(),
  status: z.enum(["PLANNED", "PUBLISHED", "SKIPPED", "POST_REMOVED", "GROUP_BLOCKED", "GROUP_BANNED", "ACCOUNT_BLOCKED"]).optional(),
  postUrl: z.string().url().max(500).regex(/^https:\/\/([a-z]+\.)?(facebook\.com|fb\.com)\//i).nullable().optional(),
  comments: count,
  inquiries: count,
  suitable: count,
  note: z.string().trim().max(500).nullable().optional(),
})

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authorization = await requireApiUser()
  if ("response" in authorization) return authorization.response

  try {
    const { id } = await context.params
    const parsed = schema.safeParse(await request.json())
    if (!parsed.success) return NextResponse.json({ error: "נתונים לא תקינים (קישור לפוסט חייב להיות מפייסבוק)" }, { status: 400, headers })

    const task = await prisma.facebookTeamTask.findUnique({ where: { id } })
    if (!task || (authorization.user.role !== "ADMIN" && task.workerId !== authorization.user.id)) {
      return NextResponse.json({ error: "המשימה לא נמצאה" }, { status: 404, headers })
    }

    const { replace, ...patch } = parsed.data
    if (replace) {
      if (task.status !== "PLANNED") return NextResponse.json({ error: "אפשר להחליף קבוצה רק לפני פרסום" }, { status: 409, headers })
      const created = await replaceTeamGroup(task)
      return NextResponse.json({ ok: true, replaced: Boolean(created) }, { headers })
    }

    const worker = await prisma.user.findUnique({ where: { id: task.workerId }, select: { name: true } })
    await updateTeamTask(task, patch, worker?.name ?? "עובד")
    return NextResponse.json({ ok: true }, { headers })
  } catch {
    console.error("[facebook-team] Update failed")
    return NextResponse.json({ error: "העדכון נכשל" }, { status: 500, headers })
  }
}
