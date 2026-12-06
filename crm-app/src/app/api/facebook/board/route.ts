import { NextResponse } from "next/server"
import { requireApiUser } from "@/lib/api-authorization"
import { buildBoard, pauseStalePositionFacebookSchedules } from "@/lib/facebook-publish-board"

const headers = { "Cache-Control": "private, no-store" }

// לוח פרסום: כל המשרות הפעילות מקובצות לפי מעסיק, עם קבוצות היעד של כל משרה (לפי עיר+תחום) ומצב הפרסום שלה.
export async function GET() {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  try {
    await pauseStalePositionFacebookSchedules().catch(() => {})
    const board = await buildBoard(authorization.user.id)
    return NextResponse.json(board, { headers })
  } catch {
    console.error("[facebook-board] Failed to build board")
    return NextResponse.json({ error: "טעינת לוח הפרסום נכשלה" }, { status: 500, headers })
  }
}
