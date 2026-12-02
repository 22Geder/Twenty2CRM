import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireAdminSession } from "@/lib/require-admin"
import { normalizeLeadJobType } from "@/lib/client-lead-job-types"

export const runtime = "nodejs"

// POST /api/client-leads/normalize-job-types - מאחד ומנקה שמות תחומים קיימים לקטגוריות בעברית
export async function POST() {
  try {
    const { session, error, status } = await requireAdminSession()
    if (!session) {
      return NextResponse.json({ error }, { status })
    }

    const groups = await prisma.clientLead.groupBy({
      by: ["jobType"],
      where: { jobType: { not: null } },
    })

    let updated = 0
    for (const row of groups) {
      if (!row.jobType) continue
      const normalized = normalizeLeadJobType(row.jobType)
      if (normalized && normalized !== row.jobType) {
        const res = await prisma.clientLead.updateMany({
          where: { jobType: row.jobType },
          data: { jobType: normalized },
        })
        updated += res.count
      }
    }

    return NextResponse.json({ updated, distinctBefore: groups.length })
  } catch (error) {
    console.error("[client-leads/normalize-job-types] error", error)
    return NextResponse.json({ error: "ניקוי התחומים נכשל" }, { status: 500 })
  }
}