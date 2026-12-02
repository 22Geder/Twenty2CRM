import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireApiUser } from "@/lib/api-authorization"
import { prisma } from "@/lib/prisma"

const headers = { "Cache-Control": "private, no-store" }

const querySchema = z.object({
  postId: z.string().uuid().optional(),
  status: z.enum(["SUCCESS", "FAILED", "PENDING", "SKIPPED"]).optional(),
  q: z.string().trim().max(120).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  take: z.coerce.number().int().min(1).max(500).optional(),
})

// לוג פרסום עם חיפוש וסינון: טקסט חופשי (שם קבוצה / עיר / שם פוסט), סטטוס, טווח תאריכים.
// תואם לאחור: מחזיר `logs` באותו מבנה (עם שדות נוספים) + `summary` לספירות KPI.
export async function GET(request: NextRequest) {
  const authorization = await requireApiUser("ADMIN")
  if ("response" in authorization) return authorization.response

  try {
    const sp = request.nextUrl.searchParams
    const parsed = querySchema.safeParse({
      postId: sp.get("postId") || undefined,
      status: sp.get("status") || undefined,
      q: sp.get("q") || undefined,
      from: sp.get("from") || undefined,
      to: sp.get("to") || undefined,
      take: sp.get("take") || undefined,
    })
    if (!parsed.success) return NextResponse.json({ error: "פרמטרים לא תקינים" }, { status: 400, headers })
    const { postId, status, q, from, to, take } = parsed.data

    const where = {
      post: { createdById: authorization.user.id },
      ...(postId ? { postId } : {}),
      ...(status ? { status } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
      ...(q
        ? {
            OR: [
              { group: { name: { contains: q, mode: "insensitive" as const } } },
              { group: { city: { contains: q, mode: "insensitive" as const } } },
              { post: { label: { contains: q, mode: "insensitive" as const } } },
              { post: { targetCity: { contains: q, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    }

    const [logs, grouped] = await Promise.all([
      prisma.facebookPublishLog.findMany({
        where,
        include: {
          post: { select: { id: true, label: true, positionId: true, targetCity: true } },
          group: { select: { id: true, name: true, city: true, url: true, imageUrl: true } },
        },
        orderBy: { createdAt: "desc" },
        take: take ?? 200,
      }),
      prisma.facebookPublishLog.groupBy({ by: ["status"], where, _count: { _all: true } }),
    ])

    const summary = { total: 0, success: 0, failed: 0, pending: 0, skipped: 0 }
    for (const row of grouped) {
      const n = row._count._all
      summary.total += n
      if (row.status === "SUCCESS") summary.success = n
      else if (row.status === "FAILED") summary.failed = n
      else if (row.status === "PENDING") summary.pending = n
      else if (row.status === "SKIPPED") summary.skipped = n
    }

    return NextResponse.json({ logs, summary }, { headers })
  } catch {
    console.error("[facebook-publish-log] Failed")
    return NextResponse.json({ error: "טעינת הלוג נכשלה" }, { status: 500, headers })
  }
}
