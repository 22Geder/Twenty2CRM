import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { prisma } from '@/lib/prisma'
import {
  buildForm101SectionsSummary,
  evaluateForm101,
  normalizeIsraeliIdNumber,
  type Form101Data,
} from '@/lib/form-101'

export const runtime = 'nodejs'

const ADMIN_EMAIL = 'office@hr22group.com'

async function requireAdmin() {
  const session = await getServerSession(authOptions)
  if (!session?.user) return null
  const isAdmin = session.user.email === ADMIN_EMAIL || session.user.role === 'ADMIN'
  return isAdmin ? session : null
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await requireAdmin()
  if (!session) {
    return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  }

  const { id } = await context.params
  const employee = await prisma.employeeCard.findUnique({ where: { id } })
  if (!employee) {
    return NextResponse.json({ error: 'כרטיס עובד לא נמצא' }, { status: 404 })
  }
  return NextResponse.json({ employee })
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await requireAdmin()
  if (!session) {
    return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  }

  try {
    const { id } = await context.params
    const existing = await prisma.employeeCard.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: 'כרטיס עובד לא נמצא' }, { status: 404 })
    }

    const body = await request.json()
    const currentForm = (existing.form101Data as unknown as Form101Data | null) || null

    const nextForm: Form101Data | null = body.form101Data
      ? {
          ...body.form101Data,
          timesheets:
            body.form101Data.timesheets !== undefined
              ? body.form101Data.timesheets
              : currentForm?.timesheets,
        }
      : currentForm
        ? {
            ...currentForm,
            firstName: body.firstName ?? currentForm.firstName,
            lastName: body.lastName ?? currentForm.lastName,
            idNumber:
              body.idNumber !== undefined
                ? normalizeIsraeliIdNumber(String(body.idNumber))
                : currentForm.idNumber,
            phone: body.phone ?? currentForm.phone,
            email: body.email ?? currentForm.email,
            birthDate: body.birthDate ?? currentForm.birthDate,
            gender: body.gender ?? currentForm.gender,
            maritalStatus: body.maritalStatus ?? currentForm.maritalStatus,
            address: body.address ?? currentForm.address,
            city: body.city ?? currentForm.city,
            healthFund: body.healthFund ?? currentForm.healthFund,
            isIsraeliResident: body.isIsraeliResident ?? currentForm.isIsraeliResident,
            startDate: body.startDate ?? currentForm.startDate,
            timesheets: body.timesheets !== undefined ? body.timesheets : currentForm.timesheets,
          }
        : null

    if (nextForm) {
      nextForm.parsedSections = buildForm101SectionsSummary(nextForm)
    }

    const evaluation = nextForm ? evaluateForm101(nextForm) : null
    const firstName = String(body.firstName ?? existing.firstName).trim()
    const lastName = String(body.lastName ?? existing.lastName).trim()
    const fullName =
      String(body.fullName || '').trim() ||
      [firstName, lastName].filter(Boolean).join(' ').trim() ||
      existing.fullName

    const employee = await prisma.employeeCard.update({
      where: { id },
      data: {
        firstName,
        lastName,
        fullName,
        idNumber:
          body.idNumber !== undefined
            ? normalizeIsraeliIdNumber(String(body.idNumber)) || null
            : existing.idNumber,
        phone: body.phone !== undefined ? (String(body.phone).trim() || null) : existing.phone,
        email: body.email !== undefined ? (String(body.email).trim() || null) : existing.email,
        birthDate: body.birthDate !== undefined ? (String(body.birthDate).trim() || null) : existing.birthDate,
        gender: body.gender ?? existing.gender,
        maritalStatus: body.maritalStatus ?? existing.maritalStatus,
        address: body.address !== undefined ? (String(body.address).trim() || null) : existing.address,
        city: body.city !== undefined ? (String(body.city).trim() || null) : existing.city,
        healthFund: body.healthFund !== undefined ? (String(body.healthFund).trim() || null) : existing.healthFund,
        isIsraeliResident: body.isIsraeliResident ?? existing.isIsraeliResident,
        onboardingStatus: body.onboardingStatus ?? existing.onboardingStatus,
        startDate: body.startDate !== undefined ? (String(body.startDate).trim() || null) : existing.startDate,
        jobTitle: body.jobTitle !== undefined ? (String(body.jobTitle).trim() || null) : existing.jobTitle,
        department: body.department !== undefined ? (String(body.department).trim() || null) : existing.department,
        workSite: body.workSite !== undefined ? (String(body.workSite).trim() || null) : existing.workSite,
        hourlyRate: body.hourlyRate !== undefined ? Number(body.hourlyRate) || 45 : existing.hourlyRate,
        nightBonusMode: body.nightBonusMode ?? existing.nightBonusMode,
        nightBonusValue:
          body.nightBonusValue !== undefined ? Number(body.nightBonusValue) || 0 : existing.nightBonusValue,
        bankName: body.bankName !== undefined ? (String(body.bankName).trim() || null) : existing.bankName,
        bankBranch: body.bankBranch !== undefined ? (String(body.bankBranch).trim() || null) : existing.bankBranch,
        bankAccount: body.bankAccount !== undefined ? (String(body.bankAccount).trim() || null) : existing.bankAccount,
        onboardingNotes:
          body.onboardingNotes !== undefined
            ? String(body.onboardingNotes).trim() || null
            : existing.onboardingNotes,
        form101FileName:
          body.form101FileName !== undefined
            ? String(body.form101FileName).trim() || null
            : existing.form101FileName,
        ...(nextForm && evaluation
          ? {
              form101Data: nextForm as any,
              form101Year: nextForm.taxYear || existing.form101Year,
              form101Status: evaluation.completenessStatus,
              creditPoints:
                body.creditPointsOverride !== undefined
                  ? Number(body.creditPointsOverride)
                  : evaluation.totalCreditPoints,
              creditPointsBreakdown: evaluation.breakdown as any,
              missingFields: evaluation.missingFields as any,
            }
          : {}),
      },
    })

    return NextResponse.json({ employee, evaluation })
  } catch (error: any) {
    console.error('PATCH /api/admin/employees/[id] error:', error)
    return NextResponse.json({ error: error?.message || 'שגיאה בעדכון כרטיס עובד' }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await requireAdmin()
  if (!session) {
    return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  }

  const { id } = await context.params
  await prisma.employeeCard.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
