import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"

export const runtime = "nodejs"

// GET /api/client-outreach-log - היסטוריית פניות יזומות ללקוחות חדשים (וואטסאפ + מייל)
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const logs = await prisma.clientOutreachLog.findMany({
      orderBy: { sentAt: "desc" },
      take: 200,
    })

    return NextResponse.json({ logs })
  } catch (error) {
    console.error("[client-outreach-log] error", error)
    return NextResponse.json({ error: "Failed to load outreach log" }, { status: 500 })
  }
}
