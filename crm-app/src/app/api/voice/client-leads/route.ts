import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { z } from "zod"
import { maskPhone } from "@/lib/client-outreach"
import { notifyHotLead } from "@/lib/client-outreach-alerts"
import type { VoiceCallResult } from "@/lib/client-lead-calls"

export const runtime = "nodejs"

// 🔒 Endpoint מאובטח לבוט הקולי (Twenty2 Voice Bot).
// מוגן ב-API key ייעודי (VOICE_API_KEY, אותו אחד כמו /api/voice/positions) - לא דורש session.
// מעדכן ליד מעסיק (ClientLead) אחרי שיחת מכירות יזומה: סטטוס + הערות מצטברות + תיעוד בלוג.
// בנוסף מקבל את סטטוס השיחה מ-Twilio (דרך הבוט) כדי לרשום במפורש "אין מענה"/"תפוס"/"נכשל".

/** שיחה "שהושלמה" קצרה מזה נחשבת כאין מענה (תא קולי/ניתוק מיידי). */
const MIN_ANSWERED_DURATION_SEC = 5

const bodySchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["new", "contacted", "responded", "not_relevant"]).optional(),
  // עד 4000: כולל תמלול שיחה מלא מהבוט (עד 3000 תווים + כותרת)
  notesAppend: z.string().trim().max(4000).optional(),
  interested: z.enum(["yes", "no", "maybe"]).optional(),
  callStatus: z.enum(["no-answer", "busy", "failed", "canceled", "completed", "voicemail"]).optional(),
  durationSec: z.number().int().min(0).optional(),
})

type IncomingCallStatus = NonNullable<z.infer<typeof bodySchema>["callStatus"]>

/** ממפה סטטוס Twilio לתוצאת חיוג + טקסט בעברית לתיעוד. */
function mapCallStatus(
  callStatus: IncomingCallStatus,
  durationSec: number | undefined
): { result: VoiceCallResult; label: string } {
  switch (callStatus) {
    case "busy":
      return { result: "busy", label: "תפוס" }
    case "failed":
    case "canceled":
      return { result: "failed", label: "שיחה נכשלה" }
    case "no-answer":
      return { result: "no_answer", label: "אין מענה" }
    // זיהוי משיבון (Twilio AMD) מהבוט - לא הייתה שיחה עם בן אדם
    case "voicemail":
      return { result: "voicemail", label: "תא קולי" }
    case "completed":
      return durationSec !== undefined && durationSec < MIN_ANSWERED_DURATION_SEC
        ? { result: "no_answer", label: "אין מענה" }
        : { result: "answered", label: "נענה" }
  }
}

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
    const { id, status, notesAppend, interested, callStatus, durationSec } = parsed.data

    const existing = await prisma.clientLead.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 })
    }

    const now = new Date()
    const timestamp = now.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })
    const notesToAppend: string[] = []
    if (notesAppend) notesToAppend.push(`[${timestamp} - שיחת מכירות קולית] ${notesAppend}`)

    // תוצאת חיוג מ-Twilio: "נענה" לעולם לא נדרס ע"י "אין מענה" (למשל callback מאוחר אחרי שהבוט כבר דיווח)
    const alreadyAnswered = existing.voiceCallResult === "answered" || Boolean(existing.voiceCallAt)
    const mapped = callStatus ? mapCallStatus(callStatus, durationSec) : null
    let voiceCallResult: VoiceCallResult | undefined
    if (mapped) {
      if (mapped.result === "answered") {
        if (!existing.voiceCallResult) voiceCallResult = "answered"
      } else if (!alreadyAnswered) {
        // "תא קולי" (זיהוי משיבון) מדויק יותר מ"אין מענה" שמגיע אחריו מה-status callback - לא דורסים אותו
        const keepVoicemail = existing.voiceCallResult === "voicemail" && mapped.result !== "voicemail"
        if (!keepVoicemail) {
          voiceCallResult = mapped.result
          notesToAppend.push(`${mapped.label} – ${now.toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" })}`)
        }
      }
    }
    // דיווח עניין מהבוט = הייתה שיחה אמיתית
    if (interested !== undefined) voiceCallResult = "answered"

    const combinedNotes =
      notesToAppend.length > 0
        ? [existing.notes, ...notesToAppend].filter(Boolean).join("\n")
        : existing.notes

    const updated = await prisma.clientLead.update({
      where: { id },
      data: {
        status: status ?? existing.status,
        notes: combinedNotes,
        lastContactedAt: now,
        ...(voiceCallResult ? { voiceCallResult } : {}),
        ...(interested !== undefined
          ? { voiceCallInterested: interested === "yes", voiceCallAt: now }
          : {}),
      },
    })

    await prisma.clientOutreachLog
      .create({
        data: {
          channel: "voice-call",
          targetName: existing.name,
          targetValue: existing.phone ? maskPhone(existing.phone) : existing.email ?? "unknown",
          status: mapped ? mapped.result : "sent",
          messageSnapshot: notesAppend || (mapped ? mapped.label : null),
        },
      })
      .catch(() => {})

    if (interested === "yes" && !existing.voiceCallInterested) {
      await notifyHotLead({
        leadId: updated.id,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        channel: "voice",
        summary: notesAppend || "הליד הביע עניין בגיוס עובדים בשיחה",
      })
    }

    return NextResponse.json({ lead: updated })
  } catch (error) {
    console.error("[voice/client-leads] update error", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
