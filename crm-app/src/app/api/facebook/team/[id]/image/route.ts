import { NextRequest, NextResponse } from "next/server"
import { readFile, unlink } from "node:fs/promises"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"
import { isRateLimited } from "@/lib/facebook-rate-limit"
import { launchFacebookBrowser } from "@/lib/facebook-playwright"
import { renderPostImage, IMAGE_TEMPLATES, type ImageTemplate } from "@/lib/facebook-post-image"
import { fieldLabel } from "@/lib/facebook-post-variants"
import { detectIsraeliCityInText } from "@/lib/facebook-city-match"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }

// תמונת המשימה להורדה (העובד מצרף אותה לפוסט בעצמו).
export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const authorization = await requireApiUser()
  if ("response" in authorization) return authorization.response
  if (isRateLimited(`facebook-team-image:${authorization.user.id}`, 60, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "יותר מדי בקשות" }, { status: 429, headers })
  }

  try {
    const { id } = await context.params
    const task = await prisma.facebookTeamTask.findUnique({ where: { id } })
    if (!task || (authorization.user.role !== "ADMIN" && task.workerId !== authorization.user.id)) {
      return NextResponse.json({ error: "המשימה לא נמצאה" }, { status: 404, headers })
    }
    const template = IMAGE_TEMPLATES.find((t) => t === task.imageTemplate) as ImageTemplate | undefined
    const position = await prisma.position.findUnique({
      where: { id: task.positionId },
      select: { title: true, description: true, location: true, employer: { select: { name: true } } },
    })
    if (!template || !position) return NextResponse.json({ error: "אין תמונה למשימה הזו" }, { status: 404, headers })

    const browser = await launchFacebookBrowser()
    try {
      const file = await renderPostImage(
        await browser.newContext(),
        { title: position.title, city: detectIsraeliCityInText(position.location) ?? task.city ?? "", field: fieldLabel(position), employerName: position.employer.name },
        template
      )
      const image = await readFile(file)
      await unlink(file).catch(() => {})
      return new NextResponse(new Uint8Array(image), {
        headers: { ...headers, "Content-Type": "image/png", "Content-Disposition": `attachment; filename="22jobs-${task.id.slice(0, 8)}.png"` },
      })
    } finally {
      await browser.close().catch(() => {})
    }
  } catch {
    console.error("[facebook-team] Image failed")
    return NextResponse.json({ error: "יצירת התמונה נכשלה" }, { status: 500, headers })
  }
}
