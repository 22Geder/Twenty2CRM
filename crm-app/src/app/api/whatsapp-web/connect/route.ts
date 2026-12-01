import { NextResponse } from "next/server"
import { requireAdminSession } from "@/lib/require-admin"
import { connectWhatsAppWeb, getWhatsAppWebStatus } from "@/lib/whatsapp-web-client"

export const runtime = "nodejs"

// POST /api/whatsapp-web/connect - מפעיל ידנית ניסיון חיבור (למשל אחרי שגיאה)
export async function POST() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    await connectWhatsAppWeb()
    return NextResponse.json(getWhatsAppWebStatus())
  } catch (error) {
    console.error("[whatsapp-web/connect] error", error)
    return NextResponse.json({ error: "Failed to connect" }, { status: 500 })
  }
}
