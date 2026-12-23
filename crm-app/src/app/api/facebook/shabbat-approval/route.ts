import { NextResponse } from "next/server"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"
import { SHABBAT_APPROVAL_TYPE, isShabbatApproved } from "@/lib/facebook-publish-history"

const headers = { "Cache-Control": "private, no-store" }
const APPROVAL_HOURS = 48

export async function GET() {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response
  return NextResponse.json({ approved: await isShabbatApproved() }, { headers })
}

// אישור מפורש של מנהל לפרסום בשבת/חג ל-48 השעות הקרובות.
export async function POST() {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  try {
    const until = new Date(Date.now() + APPROVAL_HOURS * 60 * 60 * 1000)
    await prisma.notification.create({
      data: {
        title: "אושר פרסום בשבת/חג",
        message: `פרסום בקבוצות בשבת/חג אושר עד ${until.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}`,
        type: SHABBAT_APPROVAL_TYPE,
        data: JSON.stringify({ until: until.toISOString() }),
        userId: authorization.user.id,
      },
    })
    return NextResponse.json({ approved: true, until: until.toISOString() }, { headers })
  } catch {
    console.error("[facebook-shabbat] Approval failed")
    return NextResponse.json({ error: "האישור נכשל" }, { status: 500, headers })
  }
}
