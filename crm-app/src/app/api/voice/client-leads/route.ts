import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { z } from "zod"
import { maskPhone } from "@/lib/client-outreach"
import { markVoiceCallFinished } from "@/lib/client-voice-call-queue"

export const runtime = "nodejs"

// 🔒 Endpoint מאובטח לבוט הקולי (Twenty2 Voice Bot).
// מוגן ב-API key ייעודי (VOICE_API_KEY, אותו אחד כמו /api/voice/positions) - לא דורש session.
// מעדכן ליד מעסיק (ClientLead) אחרי שיחת מכירות יזומה: סטטוס + הערות מצטברות + תיעוד בלוג.

const bodySchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["new", "contacted", "responded", "not_relevant"]).optional(),
  notesAppend: z.string().trim().max(1000).optional(),
  interested: z.enum(["yes", "no", "maybe"]).optional(),
})

export async function PATCH(request: NextRequest) {
  try {
    const apiKey = request.headers.get("x-api-key")
    const expected = process.env.VOICE_API_KEY
    if (!expected) {
      console.error("[voice/client-leads] VOICE_API_KEY not configured")
      return NextResponse.json({ error: "Service unavailable" }, { status: 503 })
    }
    if (!apiKey || apiKey !== expected) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    let json: unknown
    try {
      json = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = bodySchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid input", details: parsed.error.flatten() },
        { status: 400 }
      )
    }
    const { id, status, notesAppend, interested } = parsed.data

    const existing = await prisma.clientLead.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 })
    }

    const timestamp = new Date().toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })
    const note = notesAppend ? `[${timestamp} - שיחת מכירות קולית] ${notesAppend}` : null
    const combinedNotes = note ? (existing.notes ? `${existing.notes}\n${note}` : note) : existing.notes

    const updated = await prisma.clientLead.update({
      where: { id },
      data: {
        status: status ?? existing.status,
        notes: combinedNotes,
        lastContactedAt: new Date(),
        ...(interested !== undefined
          ? { voiceCallInterested: interested === "yes", voiceCallAt: new Date() }
          : {}),
      },
    })

    await prisma.clientOutreachLog
      .create({
        data: {
          channel: "voice-call",
          targetName: existing.name,
          targetValue: existing.phone ? maskPhone(existing.phone) : existing.email ?? "unknown",
          status: "sent",
          messageSnapshot: notesAppend || null,
        },
      })
      .catch(() => {})

    // אם הליד חויג מתור החיוג האוטומטי - סוגרים את הפריט כדי שהתור יתקדם לבא.
    // לעולם לא שובר את הקולבק של הבוט (גם אם טבלת התור לא זמינה).
    try {
      await markVoiceCallFinished(id)
    } catch (queueError) {
      console.error("[voice/client-leads] markVoiceCallFinished failed", queueError)
    }

    return NextResponse.json({ lead: updated })
  } catch (error) {
    console.error("[voice/client-leads] update error", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
