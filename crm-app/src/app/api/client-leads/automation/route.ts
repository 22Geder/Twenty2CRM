import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireAdminSession } from "@/lib/require-admin"
import { setOutreachAutomationSettings } from "@/lib/client-outreach-settings"

export const runtime = "nodejs"

const SCHEMA = z
  .object({
    emailPaused: z.boolean().optional(),
    callPaused: z.boolean().optional(),
  })
  .refine((value) => value.emailPaused !== undefined || value.callPaused !== undefined)

// POST /api/client-leads/automation - השהיה/הפעלה של שליחת המיילים האוטומטית ושל החיוג האוטומטי
export async function POST(request: NextRequest) {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = SCHEMA.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 })
    }

    const settings = await setOutreachAutomationSettings(parsed.data)
    return NextResponse.json(settings)
  } catch (error) {
    console.error("[client-leads/automation] error", error)
    return NextResponse.json({ error: "עדכון ההגדרה נכשל" }, { status: 500 })
  }
}
