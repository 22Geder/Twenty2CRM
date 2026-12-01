import { NextResponse } from "next/server"
import QRCode from "qrcode"
import { requireAdminSession } from "@/lib/require-admin"
import { connectWhatsAppWeb, getWhatsAppWebStatus } from "@/lib/whatsapp-web-client"

export const runtime = "nodejs"

// GET /api/whatsapp-web/status - מצב חיבור + QR (אם ממתינים לסריקה). מתחיל חיבור אוטומטית אם מנותק.
export async function GET() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const current = getWhatsAppWebStatus()
    if (current.status === "disconnected") {
      // לא ממתינים לסיום - ה-QR יופיע בפולינג הבא דרך connection.update
      void connectWhatsAppWeb()
    }

    const state = getWhatsAppWebStatus()
    const qrDataUrl = state.qr ? await QRCode.toDataURL(state.qr) : null

    return NextResponse.json({
      status: state.status,
      qrDataUrl,
      phoneNumber: state.phoneNumber,
      lastError: state.lastError,
    })
  } catch (error) {
    console.error("[whatsapp-web/status] error", error)
    return NextResponse.json({ error: "Failed to load status" }, { status: 500 })
  }
}
