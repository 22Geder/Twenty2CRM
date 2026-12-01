import { NextResponse } from "next/server"
import { requireAdminSession } from "@/lib/require-admin"
import { logoutWhatsAppWeb } from "@/lib/whatsapp-web-client"

export const runtime = "nodejs"

// POST /api/whatsapp-web/logout - מנתק את המספר ומוחק את מצב ההתחברות (נדרשת סריקת QR חדשה)
export async function POST() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    await logoutWhatsAppWeb()
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[whatsapp-web/logout] error", error)
    return NextResponse.json({ error: "Failed to logout" }, { status: 500 })
  }
}
