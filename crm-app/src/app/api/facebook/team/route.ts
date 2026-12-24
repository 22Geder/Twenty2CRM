import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { generateTeamDay, listTeamTasks, teamDay } from "@/lib/facebook-team"
import { MAX_PER_WORKER } from "@/lib/facebook-team-plan"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const generateSchema = z.object({ workerIds: z.array(z.string().min(1)).min(1).max(20), perWorker: z.number().int().min(1).max(MAX_PER_WORKER) })

// לוח החלוקה: עובד רואה את המשימות שלו; מנהל רואה את כולם ומחלק את היום.
export async function GET(request: NextRequest) {
  const authorization = await requireApiUser()
  if ("response" in authorization) return authorization.response
  const isAdmin = authorization.user.role === "ADMIN"

  try {
    const day = daySchema.safeParse(request.nextUrl.searchParams.get("day") || teamDay())
    if (!day.success) return NextResponse.json({ error: "תאריך לא תקין" }, { status: 400, headers })
    const tasks = await listTeamTasks(day.data, isAdmin ? undefined : authorization.user.id)
    const workers = isAdmin ? await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : []
    return NextResponse.json({ tasks, workers, isAdmin, userId: authorization.user.id, today: teamDay() }, { headers })
  } catch {
    console.error("[facebook-team] Load failed")
    return NextResponse.json({ error: "טעינת הלוח נכשלה" }, { status: 500, headers })
  }
}

export async function POST(request: NextRequest) {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response
  if (isRateLimited(`facebook-team:${authorization.user.id}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות" }, { status: 429, headers })
  }

  try {
    const parsed = generateSchema.safeParse(await request.json())
    if (!parsed.success) return NextResponse.json({ error: "נתונים לא תקינים" }, { status: 400, headers })
    const result = await generateTeamDay(parsed.data.workerIds, parsed.data.perWorker)
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: 409, headers })
    return NextResponse.json(result, { status: 201, headers })
  } catch {
    console.error("[facebook-team] Generate failed")
    return NextResponse.json({ error: "החלוקה נכשלה" }, { status: 500, headers })
  }
}
