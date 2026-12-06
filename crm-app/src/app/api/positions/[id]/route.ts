import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { syncPositionToWebsite, deactivatePositionOnWebsite } from "@/lib/twenty2jobs-sync"
import { pauseFacebookPublishingForPositions } from "@/lib/facebook-publish-board"
import { assessMatchingReadiness } from "@/lib/matching-engine"

// GET /api/positions/[id] - קבלת משרה ספציפית
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { id } = await params
    const position = await prisma.position.findUnique({
      where: { id },
      include: {
        employer: true,
        department: true,
        recruiter: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
          },
        },
        applications: {
          include: {
            candidate: {
              select: {
                id: true,
                name: true,
                email: true,
              }
            },
          },
          orderBy: { appliedAt: "desc" },
        },
        _count: {
          select: { interviews: true },
        },
        tags: true,
      },
    })

    if (!position) {
      return NextResponse.json(
        { error: "Position not found" },
        { status: 404 }
      )
    }

    // מוכנות להתאמה מחושבת בכל קריאה; לא נשמרת ולא משנה את המשרה.
    let matchingReadiness = null
    try { matchingReadiness = assessMatchingReadiness(position) } catch { console.error("[positions] readiness failed") }
    return NextResponse.json({ ...position, matchingReadiness })
  } catch (error) {
    console.error("Error fetching position:", error)
    return NextResponse.json(
      { error: "Failed to fetch position" },
      { status: 500 }
    )
  }
}

// PUT /api/positions/[id] - עדכון משרה
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { id } = await params

    const body = await request.json()
    const {
      title,
      description,
      requirements,
      location,
      salaryRange,
      employmentType,
      departmentId,
      employerId,
      recruiterId,
      imageUrl,
      active,
      ruTitle,
      ruDescription,
      openings,
      priority,
      closedAt,
      keywords,
      contactEmail,
      contactName,
      workHours,
      benefits,
      transportation,
      tagIds, // 🆕 Array of tag IDs
    } = body

    // Check if position exists
    const existingPosition = await prisma.position.findUnique({
      where: { id },
    })

    if (!existingPosition) {
      return NextResponse.json(
        { error: "Position not found" },
        { status: 404 }
      )
    }

    const resolvedClosedAt =
      closedAt !== undefined
        ? closedAt
          ? new Date(closedAt)
          : null
        : active === true
          ? null
          : active === false && existingPosition.active
            ? new Date()
            : undefined

    // Build the update data object
    const updateData: Record<string, unknown> = {
      title,
      description,
      requirements,
      location,
      salaryRange,
      employmentType,
      departmentId: departmentId === undefined ? undefined : departmentId || null,
      employerId,
      recruiterId: recruiterId === undefined ? undefined : recruiterId || null,
      imageUrl,
      active,
      ruTitle,
      ruDescription,
      openings: openings ? parseInt(openings) : undefined,
      priority: priority ? parseInt(priority) : undefined,
      closedAt: resolvedClosedAt,
      keywords,
      contactEmail,
      contactName,
      workHours,
      benefits,
      transportation,
    }

    // 🆕 Handle tags update
    if (tagIds !== undefined) {
      updateData.tags = {
        set: tagIds.map((tagId: string) => ({ id: tagId }))
      }
    }

    const position = await prisma.position.update({
      where: { id },
      data: updateData,
      include: {
        employer: true,
        department: true,
        recruiter: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        tags: true,
        _count: {
          select: {
            applications: true,
          },
        },
      },
    })

    if (!position.active || position.closedAt) {
      try {
        await pauseFacebookPublishingForPositions([id])
      } catch (fbErr) {
        console.error("[positions/[id]] pauseFacebookPublishing failed:", fbErr)
      }
    }

    // 🔄 Auto-sync to Twenty2Jobs website (async, don't wait)
    if (process.env.TWENTY2JOBS_AUTO_SYNC === 'true') {
      if (position.active && !position.closedAt) {
        syncPositionToWebsite(id).catch(err => console.log('Sync warning:', err.message))
      } else {
        deactivatePositionOnWebsite(id).catch(err => console.log('Deactivate warning:', err.message))
      }
    }

    return NextResponse.json(position)
  } catch (error) {
    console.error("Error updating position:", error)
    return NextResponse.json(
      { error: "Failed to update position" },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return PUT(request, context)
}

// DELETE /api/positions/[id] - מחיקת משרה
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { id } = await params

    // Check if position exists
    const position = await prisma.position.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            applications: true,
          },
        },
      },
    })

    if (!position) {
      return NextResponse.json(
        { error: "Position not found" },
        { status: 404 }
      )
    }

    // Warning if position has applications
    if (position._count.applications > 0) {
      const forceDelete = request.headers.get("x-force-delete") === "true"
      if (!forceDelete) {
        return NextResponse.json(
          {
            error: "Position has applications",
            message: `This position has ${position._count.applications} application(s). Use force delete to proceed.`,
            applicationsCount: position._count.applications,
          },
          { status: 409 }
        )
      }
    }

    // Delete position (cascade will delete related records)
    await prisma.position.delete({
      where: { id },
    })

    try {
      await pauseFacebookPublishingForPositions([id])
    } catch (fbErr) {
      console.error("[positions/[id]] pauseFacebookPublishing on delete failed:", fbErr)
    }

    if (process.env.TWENTY2JOBS_AUTO_SYNC === 'true') {
      deactivatePositionOnWebsite(id).catch(err => console.log('Deactivate warning:', err.message))
    }

    return NextResponse.json({ message: "Position deleted successfully" })
  } catch (error) {
    console.error("Error deleting position:", error)
    return NextResponse.json(
      { error: "Failed to delete position" },
      { status: 500 }
    )
  }
}
