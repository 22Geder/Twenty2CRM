import { NextResponse } from "next/server"
import { requireFacebookUser } from "@/lib/facebook-auth"
import { buildBoard, pauseLegacyAutopilotBacklog, pauseStalePositionFacebookSchedules } from "@/lib/facebook-publish-board"

const headers = { "Cache-Control": "private, no-store" }

// לוח פרסום: כל המשרות הפעילות מקובצות לפי מעסיק, עם קבוצות היעד של כל משרה (לפי עיר+תחום) ומצב הפרסום שלה.
export async function GET() {
  const authorization = await requireFacebookUser()
  if ("response" in authorization) return authorization.response

  try {
    await pauseLegacyAutopilotBacklog().catch(() => {})
    await pauseStalePositionFacebookSchedules().catch(() => {})
    const board = await buildBoard(authorization.user.id)
    return NextResponse.json(board, { headers })
  } catch {
    console.error("[facebook-board] Failed to build board")
    return NextResponse.json({ error: "טעינת לוח הפרסום נכשלה" }, { status: 500, headers })
  }
}
