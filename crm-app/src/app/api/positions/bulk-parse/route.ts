import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { parseJobTextDetailed, type ParsedJob } from "@/lib/job-import-parser"
import { findDuplicatePosition } from "@/lib/job-position-save"
import { assessMatchingReadiness } from "@/lib/matching-engine"
import {
  enrichJobsFromEmployerHistory,
  mergeUploadRoleProfiles,
  type HistoricalEmployerPosition,
} from "@/lib/job-enrichment"

export type { ParsedJob }

export interface JobReadinessSummary {
  ready: boolean
  role: {
    ok: boolean
    labels: string[]
  }
  geography: {
    ok: boolean
    cities: string[]
    measurableCities: string[]
    shuttleCities: string[]
    nationwide: boolean
    remote: boolean
    radiusKm: number
  }
  requirements: {
    ok: boolean
    total: number
    marked: number
  }
  issues: string[]
}

export interface BulkParsedJobResponse extends ParsedJob {
  duplicate: { id: string; title: string; active: boolean } | null
  readiness: JobReadinessSummary
}

function summarizeReadiness(job: ParsedJob): JobReadinessSummary {
  const readiness = assessMatchingReadiness({
    title: job.title,
    location: job.location || null,
    description: job.description || null,
    requirements: job.requirements || null,
    workHours: job.workHours || null,
    transportation: job.transportation || null,
    tags: (job.tags || []).map((name) => ({ name })),
  })

  return {
    ready: readiness.ready,
    role: {
      ok: readiness.roleRecognized,
      labels: readiness.roleLabels,
    },
    geography: {
      ok: readiness.geography.ok,
      cities: readiness.geography.cities,
      measurableCities: readiness.geography.measurableCities,
      shuttleCities: readiness.geography.shuttleCities,
      nationwide: readiness.geography.nationwide,
      remote: readiness.geography.remote,
      radiusKm: readiness.geography.radiusKm,
    },
    requirements: {
      ok: readiness.requirementsTotal > 0,
      total: readiness.requirementsTotal,
      marked: readiness.requirementsMarked,
    },
    issues: readiness.issues,
  }
}

// ═══════════════════════════════════════════════════════
//  POST /api/positions/bulk-parse
//  מקבל טקסט עם עד 50 משרות → מחזיר מערך משרות מנותחות
//  על בסיס דטרמיניסטי + העשרת Gemini מבוקרת + זיהוי כפילויות ומוכנות התאמה
// ═══════════════════════════════════════════════════════
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json()
    const {
      text,
      employerId,
      singleBlock,
    }: {
      text?: unknown
      employerId?: unknown
      singleBlock?: unknown
    } = body ?? {}

    if (!text || typeof text !== "string" || text.trim().length < 10) {
      return NextResponse.json({ error: "יש לספק טקסט עם תיאורי משרות" }, { status: 400 })
    }

    if (text.length > 200_000) {
      return NextResponse.json({ error: "הטקסט ארוך מדי (מקסימום 200,000 תווים)" }, { status: 400 })
    }

    const tagRows = await prisma.tag.findMany({
      select: { name: true },
      take: 500,
      orderBy: { name: "asc" },
    }).catch(() => [])

    const existingTags = tagRows.map((row) => row.name)

    const parseResult = await parseJobTextDetailed(text, {
      existingTags,
      singleBlock: Boolean(singleBlock),
      maxBlocks: 120,
    })

    if (parseResult.jobs.length === 0) {
      return NextResponse.json({ error: "לא נמצאו משרות בטקסט" }, { status: 400 })
    }

    const cleanEmployerId = typeof employerId === "string" && employerId.trim() ? employerId.trim() : ""

    // שלב א': מיזוג חכם של שורות אקסל רזות עם תיאורי תפקיד עשירים מקובץ Word/טקסט באותה העלאה
    const uploadMerged = Boolean(singleBlock)
      ? { jobs: parseResult.jobs, mergedCount: 0, absorbedTemplateCount: 0 }
      : mergeUploadRoleProfiles(parseResult.jobs)

    let workingJobs = uploadMerged.jobs
    const warnings = [...parseResult.warnings]
    if (uploadMerged.mergedCount > 0) {
      warnings.push(
        `שולבו אוטומטית פרטים ותיאור תפקיד מהמסמך עבור ${uploadMerged.mergedCount} משרות מהטבלה`,
      )
    }

    // שלב ב': השלמת תיאור/דרישות/שכר/תגיות ממשרות קודמות דומות של אותו לקוח בלבד (ללא מיקום!)
    let employerActivePositions: Array<{ id: string; title: string; location: string | null; active: boolean }> = []
    if (cleanEmployerId) {
      const employerPositions = await prisma.position
        .findMany({
          where: { employerId: cleanEmployerId },
          select: {
            id: true,
            title: true,
            location: true,
            active: true,
            description: true,
            requirements: true,
            salaryRange: true,
            workHours: true,
            benefits: true,
            employmentType: true,
            tags: { select: { name: true } },
          },
          orderBy: [{ active: "desc" }, { updatedAt: "desc" }],
          take: 250,
        })
        .catch(() => [])

      employerActivePositions = employerPositions
        .filter((p) => p.active)
        .map((p) => ({ id: p.id, title: p.title, location: p.location, active: p.active }))
        .sort((a, b) => a.title.localeCompare(b.title, "he"))

      const historyEnriched = enrichJobsFromEmployerHistory(
        workingJobs,
        employerPositions as HistoricalEmployerPosition[],
      )
      workingJobs = historyEnriched.jobs
      if (historyEnriched.enrichedCount > 0) {
        warnings.push(
          `הושלמו אוטומטית תיאור, דרישות ותגיות ל-${historyEnriched.enrichedCount} משרות ממשרות דומות קודמות של הלקוח (ללא שינוי מיקום)`,
        )
      }
    }

    const enrichedJobs: BulkParsedJobResponse[] = []
    for (const job of workingJobs.slice(0, 100)) {
      let duplicate: { id: string; title: string; active: boolean } | null = null
      if (cleanEmployerId) {
        duplicate = await findDuplicatePosition(cleanEmployerId, job.title, job.location).catch(() => null)
      }

      enrichedJobs.push({
        ...job,
        duplicate,
        readiness: summarizeReadiness(job),
      })
    }

    return NextResponse.json({
      success: true,
      total: enrichedJobs.length,
      detectedBlocks: parseResult.detectedBlocks,
      warnings,
      jobs: enrichedJobs,
      employerActivePositions,
    })
  } catch (error) {
    console.error("bulk-parse error:", error)
    return NextResponse.json(
      { error: "שגיאה בניתוח המשרות" },
      { status: 500 }
    )
  }
}
