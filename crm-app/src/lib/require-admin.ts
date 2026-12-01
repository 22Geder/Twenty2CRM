/**
 * שומר גישה לאדמינים בלבד - לשימוש בכל ה-API routes של "גיוס לקוחות חדשים"
 * (וואטסאפ עסקי/אוטומטי, מייל, לידים). תואם לבדיקת role==='ADMIN' הקיימת
 * ברוב ה-routes האחרים תחת /api/admin/*.
 */
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import type { Session } from "next-auth"

export type AdminGuardResult =
  | { session: Session; error: null; status: 200 }
  | { session: null; error: string; status: 401 | 403 }

export async function requireAdminSession(): Promise<AdminGuardResult> {
  const session = await getServerSession(authOptions)
  if (!session?.user) {
    return { session: null, error: "Unauthorized", status: 401 }
  }
  if (session.user.role !== "ADMIN") {
    return { session: null, error: "אין הרשאה - מותר רק לאדמין", status: 403 }
  }
  return { session, error: null, status: 200 }
}
