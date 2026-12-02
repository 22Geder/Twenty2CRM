import { NextResponse } from "next/server"
import { requireAdminSession } from "@/lib/require-admin"
import { sendOutreachReport } from "@/lib/client-outreach-report"

export const runtime = "nodejs"

// POST /api/client-leads/report - שולח עכשיו את דוח ההתקדמות למייל (כפתור "שלח לי דוח עכשיו")
export async function POST() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const result = await sendOutreachReport("manual")
    return NextResponse.json(result)
  } catch (error) {
    console.error("[client-leads/report] error", error instanceof Error ? error.message : "unknown")
    const message = error instanceof Error && error.message.includes("לא מחוברת") ? error.message : "שליחת הדוח נכשלה"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}