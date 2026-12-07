// הרשאה למודול פרסום בקבוצות פייסבוק: מנהל מערכת (ADMIN), או משתמש שיש לו חשבון פייסבוק משלו במערכת
// (FacebookAccount.connectedById) - הוא רואה ומפעיל רק את החשבון, הקבוצות, הפוסטים והתזמונים שלו.
import { NextResponse } from "next/server"
import { requireApiUser, type ApiAuthorization } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"

export async function requireFacebookUser(): Promise<ApiAuthorization> {
  const authorization = await requireApiUser()
  if ("response" in authorization) return authorization
  if (authorization.user.role === "ADMIN") return authorization
  try {
    const own = await prisma.facebookAccount.findFirst({ where: { connectedById: authorization.user.id }, select: { id: true } })
    if (own) return authorization
  } catch {
    console.error("[facebook-auth] Account ownership check failed")
  }
  return { response: NextResponse.json({ error: "Forbidden" }, { status: 403, headers: { "Cache-Control": "private, no-store" } }) }
}
