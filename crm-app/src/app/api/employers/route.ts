import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { sanitizeEmployerLogoUrl } from "@/lib/employer-logo"

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const employers = await prisma.employer.findMany({
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: {
            positions: true
          }
        },
        positions: {
          select: { updatedAt: true, active: true, closedAt: true }
        }
      }
    })

    const result = employers.map(({ positions, ...emp }) => {
      const lastPositionUpdate = positions.length > 0
        ? positions.reduce((latest, p) => p.updatedAt > latest ? p.updatedAt : latest, positions[0].updatedAt)
        : null
      const activePositions = positions.filter((p) => p.active && !p.closedAt).length
      return { ...emp, lastPositionUpdate, activePositions }
    })

    return NextResponse.json(result)
  } catch (error) {
    console.error("Error fetching employers:", error)
    return NextResponse.json(
      { error: "Failed to fetch employers" },
      { status: 500 }
    )
  }
}

const EMAIL_VALIDATION_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function buildPlaceholderEmployerEmail(): string {
  const rand = Math.random().toString(36).slice(2, 7)
  return `no-email-${Date.now()}-${rand}@placeholder.22jobs.local`
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json()
    const {
      name,
      email,
      phone,
      website,
      logo,
      description,
      noEmail,
      allowPlaceholderEmail,
      forceCreate,
    } = body ?? {}

    const cleanName = typeof name === "string" ? name.trim() : ""
    if (!cleanName || cleanName.length > 200) {
      return NextResponse.json(
        {
          error: !cleanName
            ? "יש להזין שם לקוח / חברה"
            : "שם הלקוח ארוך מדי (מקסימום 200 תווים)",
          code: "INVALID_NAME",
        },
        { status: 400 }
      )
    }

    const rawEmail = typeof email === "string" ? email.trim().toLowerCase() : ""
    const wantsPlaceholder = Boolean(noEmail || allowPlaceholderEmail)

    let finalEmail = ""
    if (rawEmail) {
      if (rawEmail.length > 254 || !EMAIL_VALIDATION_RE.test(rawEmail)) {
        return NextResponse.json(
          { error: "כתובת האימייל אינה תקינה", code: "INVALID_EMAIL" },
          { status: 400 }
        )
      }
      finalEmail = rawEmail
    } else if (wantsPlaceholder) {
      finalEmail = buildPlaceholderEmployerEmail()
    } else {
      return NextResponse.json(
        { error: "Name and email are required", code: "EMAIL_REQUIRED" },
        { status: 400 }
      )
    }

    if (!forceCreate) {
      const existingByName = await prisma.employer.findFirst({
        where: { name: { equals: cleanName, mode: "insensitive" } },
        select: { id: true, name: true, email: true },
      })
      if (existingByName) {
        return NextResponse.json(
          {
            error: `לקוח בשם "${existingByName.name}" כבר קיים במערכת`,
            code: "DUPLICATE_EMPLOYER",
            existingEmployer: existingByName,
          },
          { status: 409 }
        )
      }
    }

    if (rawEmail) {
      const existingByEmail = await prisma.employer.findFirst({
        where: { email: { equals: finalEmail, mode: "insensitive" } },
        select: { id: true, name: true, email: true },
      })
      if (existingByEmail) {
        return NextResponse.json(
          {
            error: `לקוח עם כתובת האימייל הזו כבר קיים ("${existingByEmail.name}")`,
            code: "DUPLICATE_EMPLOYER",
            existingEmployer: existingByEmail,
          },
          { status: 409 }
        )
      }
    }

    const cleanPhone = typeof phone === "string" && phone.trim() ? phone.trim().slice(0, 50) : null
    const cleanWebsite = typeof website === "string" && website.trim() ? website.trim().slice(0, 300) : null
    const cleanDescription = typeof description === "string" && description.trim() ? description.trim().slice(0, 5000) : null

    try {
      const employer = await prisma.employer.create({
        data: {
          name: cleanName,
          email: finalEmail,
          phone: cleanPhone,
          website: cleanWebsite,
          logo: sanitizeEmployerLogoUrl(logo),
          description: cleanDescription,
        },
      })

      return NextResponse.json(
        {
          ...employer,
          activePositions: 0,
          _count: { positions: 0 },
        },
        { status: 201 }
      )
    } catch (createError: unknown) {
      const prismaCode =
        typeof createError === "object" && createError !== null && "code" in createError
          ? String((createError as { code?: unknown }).code)
          : ""
      if (prismaCode === "P2002") {
        const existing = await prisma.employer.findFirst({
          where: { email: { equals: finalEmail, mode: "insensitive" } },
          select: { id: true, name: true, email: true },
        })
        return NextResponse.json(
          {
            error: existing
              ? `לקוח עם כתובת האימייל הזו כבר קיים ("${existing.name}")`
              : "כתובת האימייל כבר קיימת במערכת",
            code: "DUPLICATE_EMPLOYER",
            existingEmployer: existing ?? undefined,
          },
          { status: 409 }
        )
      }
      throw createError
    }
  } catch (error) {
    console.error("Error creating employer:", error)
    return NextResponse.json(
      { error: "Failed to create employer" },
      { status: 500 }
    )
  }
}
