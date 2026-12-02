import { NextResponse } from "next/server"
import { requireAdminSession } from "@/lib/require-admin"
import { getClientOutreachStats } from "@/lib/client-outreach-stats"

export const runtime = "nodejs"

// GET /api/client-leads/stats - כל המספרים של לוח גיוס הלקוחות (משותף עם לוח הבקרה הראשי)
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const stats = await getClientOutreachStats()
    return NextResponse.json(stats)
  } catch (error) {
    console.error("[client-leads/stats] error", error)
    return NextResponse.json({ error: "טעינת הנתונים נכשלה" }, { status: 500 })
  }
}