import { NextRequest, NextResponse } from "next/server"
import { runAfterResponse } from "@/lib/run-after-response"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { sendProcessEntryEmail, sendCandidateStatusChangeEmail } from "@/lib/process-notifications"
import { sendCrmConversionSignalToMeta } from "@/lib/meta-crm-bridge"
import { syncInProcessCandidateToTeamCalendars } from "@/lib/in-process-candidate-calendar"
import { syncCandidateInterviewToTeamCalendars } from "@/lib/candidate-interview-calendar"
import { syncCandidateStatusToTeamCalendars } from "@/lib/candidate-status-calendar"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { ensureCandidateStory } from "@/lib/candidate-story"

const explicitStatusSchema = z.object({
  statusPositionId: z.string().trim().min(1).max(200),
  employmentStatus: z.enum(['EMPLOYED', 'IN_PROCESS']),
  allowInactivePosition: z.boolean().optional(),
})

const newStatusPositionSchema = z.object({
  newStatusPosition: z.object({
    title: z.string().trim().min(2).max(160),
    location: z.string().trim().max(120).optional().nullable(),
    employerId: z.string().trim().max(120).optional().nullable(),
    active: z.boolean().optional(),
  }),
  employmentStatus: z.enum(['EMPLOYED', 'IN_PROCESS']),
})

// GET /api/candidates/[id] - קבלת מועמד ספציפי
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
    const candidate = await prisma.candidate.findUnique({
      where: { id },
      include: {
        applications: {
          include: {
            position: {
              include: {
                employer: true,
              },
            },
          },
          orderBy: { appliedAt: "desc" },
        },
        interviews: {
          include: {
            position: true,
            scheduler: true,
          },
          orderBy: { scheduledAt: "desc" },
        },
        documents: {
          orderBy: { uploadedAt: "desc" },
        },
        communications: {
          include: {
            user: true,
          },
          orderBy: { createdAt: "desc" },
        },
        tags: true,
        inProcessPosition: {  // 🆕 מביא את פרטי המשרה שהמועמד בתהליך בה
          include: {
            employer: true,
          },
        },
        uploadedBy: { select: { id: true, name: true, email: true } },
        lastViewedBy: { select: { id: true, name: true, email: true } },
      },
    })

    if (!candidate) {
      return NextResponse.json(
        { error: "Candidate not found" },
        { status: 404 }
      )
    }

    // 🆕 עדכון מעקב צפייה - שומר על updatedAt המקורי כדי שצפייה בכרטיס לא תיחשב כשינוי סטטוס
    try {
      const userId = (session.user as any)?.id
      if (userId) {
        await prisma.candidate.update({
          where: { id },
          data: {
            lastViewedAt: new Date(),
            lastViewedById: userId,
            ...(candidate.updatedAt ? { updatedAt: candidate.updatedAt } : {}),
          },
        })
      }
    } catch (viewErr) {
      console.error("Failed to update lastViewedAt:", viewErr)
    }

    return NextResponse.json(candidate)
  } catch (error) {
    console.error("Error fetching candidate:", error)
    return NextResponse.json(
      { error: "Failed to fetch candidate" },
      { status: 500 }
    )
  }
}

// PUT /api/candidates/[id] - עדכון מועמד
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
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid input" }, { status: 400 })
    }
    const explicitStatus = 'statusPositionId' in body ? explicitStatusSchema.safeParse(body) : null
    if (explicitStatus && !explicitStatus.success) {
      return NextResponse.json({ error: "יש לבחור משרה וסטטוס קבלה או בתהליך" }, { status: 400 })
    }
    const newStatusPosParsed = 'newStatusPosition' in body ? newStatusPositionSchema.safeParse(body) : null
    if (newStatusPosParsed && !newStatusPosParsed.success) {
      return NextResponse.json({ error: "יש להזין שם משרה תקין (לפחות 2 תווים) וסטטוס קבלה או בתהליך" }, { status: 400 })
    }
    const statusPositionId = explicitStatus?.success ? explicitStatus.data.statusPositionId : null
    const allowInactivePosition = Boolean(explicitStatus?.success && explicitStatus.data.allowInactivePosition)
    const newStatusPosition = newStatusPosParsed?.success ? newStatusPosParsed.data.newStatusPosition : null
    const {
      name,
      email,
      phone,
      alternatePhone,
      resumeUrl,
      linkedinUrl,
      portfolioUrl,
      currentCompany,
      currentTitle,
      yearsOfExperience,
      expectedSalary,
      noticePeriod,
      address,
      city,
      country,
      skills,
      notes,
      rating,
      source,
      hiredAt,
      employmentType,
      employmentStatus,
      employmentEndAt,
      isSelfEmployed,
      resume,  // טקסט קורות חיים מקורי
      hiredToEmployerId,  // 🆕 לאיזה מעסיק התקבל
      inProcessPositionId,  // 🆕 באיזו משרה המועמד בתהליך
      inProcessAt,  // 🆕 מתי נכנס לתהליך
      interviewDate,  // 🆕 תאריך ראיון מתוכנן
      manualSummary,  // 🆕 תקציר ידני של המשתמש
      placementFeePaid,
    } = body

    if ('placementFeePaid' in body) {
      if (session.user.role !== 'ADMIN') {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }
      if (placementFeePaid !== null && typeof placementFeePaid !== 'boolean') {
        return NextResponse.json({ error: "Invalid payment status" }, { status: 400 })
      }
    }

    // Check if candidate exists
    const existingCandidate = await prisma.candidate.findUnique({
      where: { id },
    })

    if (!existingCandidate) {
      return NextResponse.json(
        { error: "Candidate not found" },
        { status: 404 }
      )
    }

    // If email is being changed, check if it's already taken
    if (email && email !== existingCandidate.email) {
      const emailTaken = await prisma.candidate.findUnique({
        where: { email },
      })

      if (emailTaken) {
        return NextResponse.json(
          { error: "Email already in use" },
          { status: 409 }
        )
      }
    }

    const updateCandidate = (db: Prisma.TransactionClient, position?: { id: string; employerId: string }) => db.candidate.update({
      where: { id },
      data: {
        // 🔧 עדכון רק שדות שנשלחו במפורש
        ...(name !== undefined && { name }),
        ...(email !== undefined && { email }),
        ...(phone !== undefined && { phone }),
        ...(alternatePhone !== undefined && { alternatePhone }),
        ...(resumeUrl !== undefined && { resumeUrl }),
        ...(linkedinUrl !== undefined && { linkedinUrl }),
        ...(portfolioUrl !== undefined && { portfolioUrl }),
        ...(currentCompany !== undefined && { currentCompany }),
        ...(currentTitle !== undefined && { currentTitle }),
        ...(yearsOfExperience !== undefined && { yearsOfExperience: yearsOfExperience ? parseInt(yearsOfExperience) : null }),
        ...(expectedSalary !== undefined && { expectedSalary }),
        ...(noticePeriod !== undefined && { noticePeriod }),
        ...(address !== undefined && { address }),
        ...(city !== undefined && { city }),
        ...(country !== undefined && { country }),
        ...(skills !== undefined && { skills }),
        ...(notes !== undefined && { notes }),
        ...(rating !== undefined && { rating: rating ? parseInt(rating) : null }),
        ...(source !== undefined && { source }),
        // 🆕 שדות סטטוס - תומך גם ב-null מפורש
        ...('hiredAt' in body && { hiredAt: hiredAt ? new Date(hiredAt) : null }),
        ...('employmentType' in body && { employmentType: employmentType || null }),
        ...('employmentStatus' in body && { employmentStatus: employmentStatus || null }),
        ...('employmentStatus' in body && employmentStatus === 'IN_PROCESS' && !('inProcessAt' in body) && !existingCandidate.inProcessAt && {
          inProcessAt: new Date(),
        }),
        // 🔄 סנכרון אוטומטי: כשמועמד התקבל/נדחה - מנקה את שדות "בתהליך"
        ...('employmentStatus' in body && (employmentStatus === 'EMPLOYED' || employmentStatus === 'REJECTED') && {
          inProcessPositionId: null,
          inProcessAt: null,
        }),
        ...('employmentEndAt' in body && { employmentEndAt: employmentEndAt ? new Date(employmentEndAt) : null }),
        ...('employmentStatus' in body && employmentStatus === 'ENDED' && !('employmentEndAt' in body) && !existingCandidate.employmentEndAt && {
          employmentEndAt: new Date(),
        }),
        ...(typeof isSelfEmployed === "boolean" && { isSelfEmployed }),
        ...(resume !== undefined && { resume: resume || null }),
        ...('hiredToEmployerId' in body && { hiredToEmployerId: hiredToEmployerId || null }),
        ...('inProcessPositionId' in body && { inProcessPositionId: inProcessPositionId || null }),
        ...('inProcessAt' in body && { inProcessAt: inProcessAt ? new Date(inProcessAt) : null }),
        ...('interviewDate' in body && { interviewDate: interviewDate ? new Date(interviewDate) : null }),
        ...('interviewDate' in body && interviewDate && { interviewReminderSent: false }),  // איפוס תזכורת כשמעדכנים תאריך
        // 🆕 תקציר ידני - מעדכן גם את timestamp העריכה רק כשהתוכן באמת משתנה
        ...('manualSummary' in body && {
          manualSummary: manualSummary || null,
          manualSummaryUpdatedAt: (manualSummary || null) !== (existingCandidate.manualSummary || null)
            ? new Date()
            : existingCandidate.manualSummaryUpdatedAt,
        }),
        ...('placementFeePaid' in body && {
          placementFeePaid,
          placementFeePaidAt: placementFeePaid === null ? null : new Date(),
        }),
        // בחירה מפורשת גוברת על שדות לקוח סותרים; המעסיק נגזר מהמשרה בלבד.
        ...(position && (employmentStatus === 'EMPLOYED' ? {
          hiredToEmployerId: position.employerId,
          hiredAt: existingCandidate.hiredAt || new Date(),
          inProcessPositionId: null,
          inProcessAt: null,
        } : {
          hiredToEmployerId: null,
          hiredAt: null,
          inProcessPositionId: position.id,
          inProcessAt: existingCandidate.inProcessAt || new Date(),
        })),
      },
      include: {
        applications: {
          include: {
            position: { include: { employer: true } },
          },
        },
        interviews: true,
        hiredToEmployer: true,
        inProcessPosition: { include: { employer: true } },
      },
    })

    // הפנייה המדויקת והמועמד נשמרים יחד, לפני התשובה; כשל מבטל את שניהם.
    let resolvedExplicitPositionId: string | null = statusPositionId
    const candidate = statusPositionId
      ? await prisma.$transaction(async tx => {
        const position = await tx.position.findFirst({
          where: allowInactivePosition ? { id: statusPositionId } : { id: statusPositionId, active: true },
        })
        if (!position) return null
        const applicationStatus = employmentStatus === 'EMPLOYED' ? 'HIRED' : 'IN_PROCESS'
        await tx.application.upsert({
          where: { candidateId_positionId: { candidateId: id, positionId: position.id } },
          create: { candidateId: id, positionId: position.id, status: applicationStatus, stage: applicationStatus, source: 'MANUAL' },
          update: { status: applicationStatus, stage: applicationStatus },
        })
        return updateCandidate(tx, position)
      })
      : newStatusPosition
        ? await prisma.$transaction(async tx => {
          let targetEmployerId = newStatusPosition.employerId?.trim() || null
          if (targetEmployerId) {
            const emp = await tx.employer.findUnique({ where: { id: targetEmployerId }, select: { id: true } })
            if (!emp) targetEmployerId = null
          }
          if (!targetEmployerId) {
            const fallbackEmp = await tx.employer.findFirst({
              orderBy: { createdAt: 'asc' },
              select: { id: true },
            })
            if (!fallbackEmp) return null
            targetEmployerId = fallbackEmp.id
          }
          const isActivePos = newStatusPosition.active === true
          const createdPosition = await tx.position.create({
            data: {
              title: newStatusPosition.title,
              location: newStatusPosition.location?.trim() || null,
              employerId: targetEmployerId,
              active: isActivePos,
              closedAt: isActivePos ? null : new Date(),
              description: isActivePos
                ? 'נוצרה מתוך שיוך סטטוס מועמד ב-CRM'
                : 'משרה היסטורית / לא רלוונטית שנוספה לתיעוד שיוך מועמד ו-Meta CAPI',
            },
          })
          resolvedExplicitPositionId = createdPosition.id
          const applicationStatus = employmentStatus === 'EMPLOYED' ? 'HIRED' : 'IN_PROCESS'
          await tx.application.upsert({
            where: { candidateId_positionId: { candidateId: id, positionId: createdPosition.id } },
            create: {
              candidateId: id,
              positionId: createdPosition.id,
              status: applicationStatus,
              stage: applicationStatus,
              source: 'MANUAL',
            },
            update: { status: applicationStatus, stage: applicationStatus },
          })
          return updateCandidate(tx, createdPosition)
        })
        : await updateCandidate(prisma)
    if (!candidate) {
      return NextResponse.json({ error: "המשרה אינה קיימת או אינה פעילה" }, { status: 400 })
    }

    // קורות חיים השתנו: הבנת סיפור מחדש (קריאה אחת לפי hash), אחרי התשובה.
    if (resume !== undefined && resume && resume !== existingCandidate.resume) {
      runAfterResponse(() => ensureCandidateStory(id).catch(() => null))
    }

    // הסטטוס כבר נשמר. סנכרון הפניות, יומן, מייל ו-Meta CAPI רצים אחרי התשובה
    // כדי שסימון בסטטוס חודשי/שנתי יתעדכן מיד ולא יחכה ל-SMTP/Meta.
    const statusChanged =
      'employmentStatus' in body &&
      (Boolean(resolvedExplicitPositionId) || employmentStatus !== existingCandidate.employmentStatus)
    const interviewDateChanged =
      'interviewDate' in body &&
      Boolean(candidate.interviewDate) &&
      candidate.interviewDate?.getTime() !== existingCandidate.interviewDate?.getTime()

    if (statusChanged) {
      const statusContext = {
        candidateId: id,
        candidateName: candidate.name,
        phone: candidate.phone,
        email: candidate.email,
        city: candidate.city,
        employmentStatus: employmentStatus as string | null,
        previousStatus: existingCandidate.employmentStatus,
        previousPositionId: existingCandidate.inProcessPositionId,
        positionId: resolvedExplicitPositionId || (inProcessPositionId as string | undefined) || candidate.inProcessPositionId,
        explicitPosition: Boolean(resolvedExplicitPositionId),
        inProcessAt: candidate.inProcessAt,
        hiredAt: candidate.hiredAt,
        previousHiredAt: existingCandidate.hiredAt,
        interviewDate: candidate.interviewDate,
        recruiterName: session.user?.name || session.user?.email || null,
      }
      runAfterResponse(() => syncEmploymentStatusSideEffects(statusContext).catch((sideEffectError) => {
        console.error("Employment status side effects failed:", sideEffectError)
      }))
    } else if (interviewDateChanged && candidate.interviewDate) {
      const interviewPositionId =
        statusPositionId || (inProcessPositionId as string | undefined) || candidate.inProcessPositionId
      const scheduledInterviewDate = candidate.interviewDate
      runAfterResponse(async () => {
        try {
          const pos = interviewPositionId
            ? await prisma.position.findUnique({
                where: { id: interviewPositionId },
                select: { title: true, location: true, employer: { select: { name: true } } },
              })
            : null
          await syncCandidateInterviewToTeamCalendars({
            candidateId: id,
            candidateName: candidate.name,
            interviewDate: scheduledInterviewDate,
            positionTitle: pos?.title || null,
            employerName: pos?.employer?.name || null,
          })
          await sendCrmConversionSignalToMeta({
            stage: 'INTERVIEW',
            candidateId: id,
            candidateName: candidate.name,
            phone: candidate.phone,
            email: candidate.email,
            city: candidate.city,
            positionId: interviewPositionId,
            positionTitle: pos?.title || null,
            positionLocation: pos?.location || null,
          })
        } catch (interviewSideEffectErr) {
          console.error("Candidate interviewDate side effects failed:", interviewSideEffectErr)
        }
      })
    }

    return NextResponse.json(candidate)
  } catch (error) {
    console.error("Error updating candidate:", error instanceof Error ? error.name : "UnknownError")
    return NextResponse.json(
      { error: "Failed to update candidate" },
      { status: 500 }
    )
  }
}

async function syncEmploymentStatusSideEffects(input: {
  candidateId: string
  candidateName: string
  phone: string | null
  email: string | null
  city: string | null
  employmentStatus: string | null
  previousStatus: string | null
  previousPositionId: string | null
  positionId: string | null
  inProcessAt: Date | null
  hiredAt: Date | null
  previousHiredAt?: Date | null
  interviewDate: Date | null
  recruiterName: string | null
  explicitPosition?: boolean
}) {
  const {
    candidateId,
    candidateName,
    phone,
    email,
    city,
    employmentStatus,
    previousStatus,
    previousPositionId,
    positionId,
    inProcessAt,
    hiredAt,
    previousHiredAt,
    interviewDate,
    recruiterName,
  } = input
  const activeStatuses = ['NEW', 'SCREENING', 'INTERVIEW', 'OFFER']

  try {
    if (!input.explicitPosition && employmentStatus === 'EMPLOYED') {
      await prisma.application.updateMany({
        where: { candidateId, status: { in: activeStatuses } },
        data: { status: 'HIRED' },
      })
    } else if (employmentStatus === 'REJECTED') {
      await prisma.application.updateMany({
        where: { candidateId, status: { in: activeStatuses } },
        data: { status: 'REJECTED' },
      })
    } else if (!input.explicitPosition && employmentStatus === 'IN_PROCESS') {
      const latestNewApp = await prisma.application.findFirst({
        where: { candidateId, status: 'NEW' },
        orderBy: { appliedAt: 'desc' },
      })
      if (latestNewApp) {
        await prisma.application.update({
          where: { id: latestNewApp.id },
          data: { status: 'SCREENING' },
        })
      }
    }

    const emailPositionId = input.explicitPosition || employmentStatus === 'IN_PROCESS'
      ? positionId
      : previousPositionId || positionId
    let positionTitle: string | null = null
    let positionLocation: string | null = null
    let employerName: string | null = null
    if (emailPositionId) {
      const position = await prisma.position.findUnique({
        where: { id: emailPositionId },
        include: { employer: true },
      })
      positionTitle = position?.title || null
      positionLocation = position?.location || null
      employerName = position?.employer?.name || null
    }

    // תיעוד ירידה מסטטוס "התקבל" כדי לדווח כמה גוייסו וירדו מגיוס גם אם hiredAt אופס
    if (previousStatus === 'EMPLOYED' && employmentStatus !== 'EMPLOYED' && prisma.activityLog?.create) {
      try {
        await prisma.activityLog.create({
          data: {
            type: 'CANDIDATE_DROPPED_FROM_HIRED',
            description: `${candidateName} ירד/ה מסטטוס התקבל (${employmentStatus || 'הוסר'})`,
            metadata: JSON.stringify({
              candidateId,
              candidateName,
              phone,
              previousStatus,
              newStatus: employmentStatus || null,
              hiredAt: (previousHiredAt || hiredAt)?.toISOString() || null,
              positionTitle,
              employerName,
            }),
          },
        })
      } catch (logError) {
        console.error('Failed to log dropped-from-hired activity:', logError)
      }
    }

    // תיעוד מעבר מ"בתהליך" לירידה/הסרה כדי שנזכור במדויק מי היה בתהליך וירד ולאיזו משרה
    if (
      previousStatus === 'IN_PROCESS' &&
      employmentStatus !== 'IN_PROCESS' &&
      employmentStatus !== 'EMPLOYED' &&
      prisma.activityLog?.create
    ) {
      try {
        await prisma.activityLog.create({
          data: {
            type: 'CANDIDATE_DROPPED_FROM_IN_PROCESS',
            description: `${candidateName} היה/תה בתהליך וירד/ה (${employmentStatus || 'הוסר'})${positionTitle ? ` — ${positionTitle}` : ''}`,
            metadata: JSON.stringify({
              candidateId,
              candidateName,
              phone,
              city,
              previousStatus,
              newStatus: employmentStatus || null,
              positionId: emailPositionId || null,
              positionTitle,
              positionLocation,
              employerName,
            }),
          },
        })
      } catch (logError) {
        console.error('Failed to log dropped-from-in-process activity:', logError)
      }
    }

    // תיעוד מעבר ל"לא התקבל" כדי לספור דחיות יומיות/חודשיות במדויק ללא תלות בצפייה בכרטיס
    if (employmentStatus === 'REJECTED' && previousStatus !== 'REJECTED' && prisma.activityLog?.create) {
      try {
        await prisma.activityLog.create({
          data: {
            type: 'CANDIDATE_REJECTED',
            description: `${candidateName} סומן/ה כלא התקבל`,
            metadata: JSON.stringify({
              candidateId,
              candidateName,
              phone,
              city,
              previousStatus,
              positionId: emailPositionId || null,
              positionTitle,
              positionLocation,
              employerName,
            }),
          },
        })
      } catch (logError) {
        console.error('Failed to log candidate-rejected activity:', logError)
      }
    }

    if (employmentStatus === 'IN_PROCESS' && inProcessAt) {
      await syncInProcessCandidateToTeamCalendars({
        candidateId,
        candidateName,
        inProcessAt,
        positionTitle,
        employerName,
      })
    } else if (employmentStatus === 'EMPLOYED' || employmentStatus === 'REJECTED') {
      await syncCandidateStatusToTeamCalendars({
        candidateId,
        candidateName,
        status: employmentStatus,
        statusDate: employmentStatus === 'EMPLOYED' && hiredAt ? hiredAt : new Date(),
        positionTitle,
        employerName,
      })
    }
    if (interviewDate) {
      await syncCandidateInterviewToTeamCalendars({
        candidateId,
        candidateName,
        interviewDate,
        positionTitle,
        employerName,
      })
    }

    if (employmentStatus === 'IN_PROCESS' && (input.explicitPosition || previousStatus !== 'IN_PROCESS')) {
      await sendProcessEntryEmail({
        candidateName,
        positionTitle,
        employerName,
        phone,
        recruiterName,
      })
      await sendCrmConversionSignalToMeta({
        stage: 'IN_PROCESS',
        candidateId,
        candidateName,
        phone,
        email,
        city,
        positionId: emailPositionId || positionId,
        positionTitle,
        positionLocation,
      })
    } else if (employmentStatus === 'EMPLOYED' || employmentStatus === 'REJECTED') {
      await sendCandidateStatusChangeEmail({
        candidateName,
        phone,
        positionTitle,
        employerName,
        newStatus: employmentStatus,
        oldStatus: previousStatus,
        candidateId,
      })
      if (employmentStatus === 'EMPLOYED') {
        await sendCrmConversionSignalToMeta({
          stage: 'HIRED',
          candidateId,
          candidateName,
          phone,
          email,
          city,
          positionId: emailPositionId || positionId,
          positionTitle,
          positionLocation,
        })
      }
    } else if (previousStatus === 'IN_PROCESS') {
      await sendCandidateStatusChangeEmail({
        candidateName,
        phone,
        positionTitle,
        employerName,
        newStatus: 'WITHDRAWN',
        oldStatus: 'IN_PROCESS',
        candidateId,
      })
    } else if (employmentStatus) {
      await sendCandidateStatusChangeEmail({
        candidateName,
        phone,
        newStatus: employmentStatus,
        oldStatus: previousStatus,
        candidateId,
      })
    }
  } catch (sideEffectError) {
    console.error("Employment status side effects failed:", sideEffectError)
  }
}

// DELETE /api/candidates/[id] - מחיקת מועמד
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

    // Check if candidate exists
    const candidate = await prisma.candidate.findUnique({
      where: { id },
    })

    if (!candidate) {
      return NextResponse.json(
        { error: "Candidate not found" },
        { status: 404 }
      )
    }

    if (candidate.isSelfEmployed) {
      return NextResponse.json(
        { error: "Self-employed candidates cannot be deleted" },
        { status: 403 }
      )
    }

    // Delete candidate (cascade will delete related records)
    await prisma.candidate.delete({
      where: { id },
    })

    return NextResponse.json({ message: "Candidate deleted successfully" })
  } catch (error) {
    console.error("Error deleting candidate:", error)
    return NextResponse.json(
      { error: "Failed to delete candidate" },
      { status: 500 }
    )
  }
}
