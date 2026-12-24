import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import type { Prisma } from "@prisma/client"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { syncPositionToWebsite } from "@/lib/twenty2jobs-sync"

// GET /api/positions - קבלת כל המשרות
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const search = searchParams.get("search")
    const active = searchParams.get("active")
    const page = parseInt(searchParams.get("page") || "1")
    const limit = parseInt(searchParams.get("limit") || "10")
    const skip = (page - 1) * limit
    const fast = searchParams.get("fast") === "true" // 🚀 מצב מהיר למיוחד

    const where: Prisma.PositionWhereInput = {}

    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" as const } },
        { description: { contains: search, mode: "insensitive" as const } },
        { location: { contains: search, mode: "insensitive" as const } },
      ]
    }

    if (active !== null && active !== undefined) {
      const isActive = active === "true"
      where.active = isActive
      if (isActive) {
        where.closedAt = null
      }
    }

    // 🚀 מצב מהיר - רק שדות הכרחיים!
    if (fast) {
      const positions = await prisma.position.findMany({
        where,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          title: true,
          location: true,
          employer: { select: { id: true, name: true, logo: true } }
        }
      })
      return NextResponse.json({ positions })
    }

    const [positions, total] = await Promise.all([
      prisma.position.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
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
          _count: {
            select: {
              applications: true,
              interviews: true,
            },
          },
        },
      }),
      prisma.position.count({ where }),
    ])

    return NextResponse.json({
      positions,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (error) {
    console.error("Error fetching positions:", error)
    return NextResponse.json(
      { error: "Failed to fetch positions" },
      { status: 500 }
    )
  }
}

// POST /api/positions - יצירת משרה חדשה
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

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
    } = body

    // Validation
    if (!title || !employerId) {
      return NextResponse.json(
        { error: "Title and employer are required" },
        { status: 400 }
      )
    }

    // Check if employer exists
    const employer = await prisma.employer.findUnique({
      where: { id: employerId },
    })

    if (!employer) {
      return NextResponse.json(
        { error: "Employer not found" },
        { status: 404 }
      )
    }

    const isActive = Boolean(active)

    const position = await prisma.position.create({
      data: {
        title,
        description: description || null,
        requirements: requirements || null,
        location: location || null,
        salaryRange: salaryRange || null,
        employmentType: employmentType || null,
        departmentId: departmentId || null,
        employerId,
        recruiterId: recruiterId || null,
        imageUrl: imageUrl || null,
        active: isActive,
        closedAt: isActive ? null : undefined,
        ruTitle: ruTitle || null,
        ruDescription: ruDescription || null,
        openings: openings ? parseInt(openings) : 1,
        priority: priority ? parseInt(priority) : 0,
      },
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
      },
    })

    // 🔄 Auto-sync to Twenty2Jobs website (async, don't wait)
    if (process.env.TWENTY2JOBS_AUTO_SYNC === 'true' && position.active) {
      syncPositionToWebsite(position.id).catch(err => console.log('Sync warning:', err.message))
    }

    return NextResponse.json(position, { status: 201 })
  } catch (error) {
    console.error("Error creating position:", error)
    return NextResponse.json(
      { error: "Failed to create position" },
      { status: 500 }
    )
  }
}
