import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import type { ParsedJob } from "@/lib/job-import-parser"
import { saveParsedJob, type DuplicateHandlingMode } from "@/lib/job-position-save"
import { pauseFacebookPublishingForPositions } from "@/lib/facebook-publish-board"
import { syncPositionToWebsite, deactivatePositionOnWebsite } from "@/lib/twenty2jobs-sync"

interface JobSavePayload extends Partial<ParsedJob> {
  title: string
  duplicateAction?: DuplicateHandlingMode
}

export interface BulkSaveItemResult {
  id: string
  title: string
  status: "saved" | "updated" | "duplicate" | "error"
  error?: string
}

export interface DeactivatedPositionSummary {
  id: string
  title: string
  location: string | null
}

// ═══════════════════════════════════════════════════════
//  POST /api/positions/bulk-save
//  מקבל מערך של משרות ושומר / מעדכן אותן ב-DB תחת הלקוח הנבחר
//  ומעביר אוטומטית לאופליין משרות פעילות של הלקוח שלא הופיעו בעדכון
// ═══════════════════════════════════════════════════════
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json()
    const {
      jobs,
      employerId,
      recruiterId,
      active = false,
      onDuplicate = "update",
      deactivateMissing,
      keepActivePositionIds,
    }: {
      jobs?: JobSavePayload[]
      employerId?: string
      recruiterId?: string
      active?: boolean
      onDuplicate?: DuplicateHandlingMode
      deactivateMissing?: boolean
      keepActivePositionIds?: unknown
    } = body ?? {}

    const isActive = Boolean(active)
    const effectiveDeactivateMissing =
      typeof deactivateMissing === "boolean" ? deactivateMissing : isActive

    const rawKeepIds = Array.isArray(keepActivePositionIds)
      ? [
          ...new Set(
            keepActivePositionIds
              .filter((id): id is string => typeof id === "string")
              .map((id) => id.trim())
              .filter(Boolean)
          ),
        ]
      : []

    const jobList = Array.isArray(jobs) ? jobs : null
    if (!jobList || (jobList.length === 0 && (!effectiveDeactivateMissing || rawKeepIds.length === 0))) {
      return NextResponse.json({ error: "יש לספק מערך משרות" }, { status: 400 })
    }

    if (jobList.length > 100) {
      return NextResponse.json({ error: "מקסימום 100 משרות בפעם אחת" }, { status: 400 })
    }

    if (!employerId || typeof employerId !== "string") {
      return NextResponse.json({ error: "חובה לבחור לקוח / מעסיק" }, { status: 400 })
    }

    const employer = await prisma.employer.findUnique({ where: { id: employerId } })
    if (!employer) {
      return NextResponse.json({ error: "הלקוח לא נמצא במערכת" }, { status: 404 })
    }

    let resolvedRecruiterId: string | null = typeof recruiterId === "string" && recruiterId.trim()
      ? recruiterId.trim()
      : typeof session.user?.id === "string" && session.user.id.trim()
        ? session.user.id.trim()
        : null

    if (!resolvedRecruiterId && session.user?.email) {
      const sessionUser = await prisma.user.findUnique({
        where: { email: session.user.email },
        select: { id: true },
      }).catch(() => null)
      resolvedRecruiterId = sessionUser?.id ?? null
    }

    const defaultDupMode: DuplicateHandlingMode =
      onDuplicate === "skip" || onDuplicate === "create" || onDuplicate === "update"
        ? onDuplicate
        : "update"

    const presentPositionIds = new Set<string>()
    if (rawKeepIds.length > 0) {
      const validKeptPositions = await prisma.position
        .findMany({
          where: { employerId, id: { in: rawKeepIds } },
          select: { id: true },
        })
        .catch(() => [])
      for (const kept of validKeptPositions) {
        presentPositionIds.add(kept.id)
      }
    }

    const results: BulkSaveItemResult[] = []

    for (const rawJob of jobList) {
      const title = typeof rawJob?.title === "string" ? rawJob.title.trim() : ""
      if (!title) {
        results.push({ id: "", title: "(ללא שם)", status: "error", error: "חסר שם משרה" })
        continue
      }

      const duplicateAction: DuplicateHandlingMode =
        rawJob.duplicateAction === "skip" || rawJob.duplicateAction === "create" || rawJob.duplicateAction === "update"
          ? rawJob.duplicateAction
          : defaultDupMode

      const parsedJob: ParsedJob = {
        title,
        location: typeof rawJob.location === "string" ? rawJob.location : "",
        description: typeof rawJob.description === "string" ? rawJob.description : "",
        requirements: typeof rawJob.requirements === "string" ? rawJob.requirements : "",
        employmentType: typeof rawJob.employmentType === "string" ? rawJob.employmentType : "לא צוין",
        salaryRange: typeof rawJob.salaryRange === "string" ? rawJob.salaryRange : "",
        workHours: typeof rawJob.workHours === "string" ? rawJob.workHours : "",
        benefits: typeof rawJob.benefits === "string" ? rawJob.benefits : "",
        transportation: typeof rawJob.transportation === "string" ? rawJob.transportation : "",
        contactName: typeof rawJob.contactName === "string" ? rawJob.contactName : "",
        contactEmail: typeof rawJob.contactEmail === "string" ? rawJob.contactEmail : "",
        tags: Array.isArray(rawJob.tags) ? rawJob.tags.filter((t): t is string => typeof t === "string") : [],
        suggestedTags: Array.isArray(rawJob.suggestedTags)
          ? rawJob.suggestedTags.filter((t): t is string => typeof t === "string")
          : [],
        openings: typeof rawJob.openings === "number" && rawJob.openings > 0 ? rawJob.openings : 1,
        originalText: typeof rawJob.originalText === "string" ? rawJob.originalText : "",
        confidence: typeof rawJob.confidence === "number" ? rawJob.confidence : 80,
      }

      const saveResult = await saveParsedJob(parsedJob, {
        employerId,
        recruiterId: resolvedRecruiterId,
        active: isActive,
        onDuplicate: duplicateAction,
      })

      if (saveResult.status === "error") {
        results.push({
          id: "",
          title,
          status: "error",
          error: saveResult.error,
        })
        continue
      }

      presentPositionIds.add(saveResult.id)

      if (
        (saveResult.status === "saved" || saveResult.status === "updated") &&
        process.env.TWENTY2JOBS_AUTO_SYNC === "true" &&
        isActive
      ) {
        syncPositionToWebsite(saveResult.id).catch((err: unknown) => {
          console.log("Sync warning:", err instanceof Error ? err.message : "unknown")
        })
      }

      results.push({
        id: saveResult.id,
        title: saveResult.title,
        status: saveResult.status,
      })
    }

    const saved = results.filter((r) => r.status === "saved").length
    const updated = results.filter((r) => r.status === "updated").length
    const duplicates = results.filter((r) => r.status === "duplicate").length
    const failed = results.filter((r) => r.status === "error").length

    // כלל ברזל לבטיחות: אם נשלחו משרות לשמירה וכולן נכשלו, או שאין אף משרה נוכחת תקפה — לא מכבים שום משרה קיימת
    const allSubmittedFailed = jobList.length > 0 && saved === 0 && updated === 0 && duplicates === 0
    const shouldDeactivateMissing =
      effectiveDeactivateMissing && !allSubmittedFailed && presentPositionIds.size > 0

    let deactivatedPositions: DeactivatedPositionSummary[] = []
    let pausedFacebookSchedules = 0

    if (shouldDeactivateMissing) {
      const missingActivePositions = await prisma.position.findMany({
        where: {
          employerId,
          active: true,
          id: { notIn: [...presentPositionIds] },
        },
        select: { id: true, title: true, location: true },
        orderBy: { title: "asc" },
      })

      if (missingActivePositions.length > 0) {
        const deactivatedIds = missingActivePositions.map((p) => p.id)
        await prisma.position.updateMany({
          where: { id: { in: deactivatedIds } },
          data: { active: false, closedAt: new Date() },
        })
        deactivatedPositions = missingActivePositions

        try {
          const fbRes = await pauseFacebookPublishingForPositions(deactivatedIds)
          pausedFacebookSchedules = fbRes.pausedSchedules
        } catch (fbErr) {
          console.error("[bulk-save] עצירת תזמוני פייסבוק למשרות שעברו לאופליין נכשלה:", fbErr)
        }

        if (process.env.TWENTY2JOBS_AUTO_SYNC === "true") {
          for (const posId of deactivatedIds) {
            deactivatePositionOnWebsite(posId).catch((err: unknown) => {
              console.log("Deactivate sync warning:", err instanceof Error ? err.message : "unknown")
            })
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      saved,
      updated,
      duplicates,
      failed,
      deactivated: deactivatedPositions.length,
      deactivatedPositions,
      pausedFacebookSchedules,
      results,
    })
  } catch (error) {
    console.error("bulk-save error:", error)
    return NextResponse.json({ error: "שגיאה בשמירת המשרות" }, { status: 500 })
  }
}
