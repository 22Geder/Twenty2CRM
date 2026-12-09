import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { prisma } from '@/lib/prisma'
import {
  buildForm101SectionsSummary,
  createEmptyForm101Data,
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

// GET /api/admin/employees - רשימת כרטיסי העובדים (מסודר לפי עדכון אחרון)
export async function GET() {
  const session = await requireAdmin()
  if (!session) {
    return NextResponse.json({ error: 'אין הרשאה - מותר רק לאדמין' }, { status: 403 })
  }

  try {
    const employees = await prisma.employeeCard.findMany({
      orderBy: [{ updatedAt: 'desc' }, { fullName: 'asc' }],
    })
    return NextResponse.json({ employees })
  } catch (error: any) {
    console.error('GET /api/admin/employees error:', error)
    return NextResponse.json({ error: error?.message || 'שגיאה בטעינת כרטיסי עובדים' }, { status: 500 })
  }
}

// POST /api/admin/employees - פתיחת כרטיס עובד חדש (או עדכון לפי ת.ז) כולל חישוב 101 וקישור ל-Candidate/User
export async function POST(request: NextRequest) {
  const session = await requireAdmin()
  if (!session) {
    return NextResponse.json({ error: 'אין הרשאה - מותר רק לאדמין' }, { status: 403 })
  }

  try {
    const body = await request.json()
    const form101Data: Form101Data = body.form101Data || createEmptyForm101Data()

    const firstName = String(body.firstName ?? form101Data.firstName ?? '').trim()
    const lastName = String(body.lastName ?? form101Data.lastName ?? '').trim()
    const fullName =
      String(body.fullName || '').trim() ||
      [firstName, lastName].filter(Boolean).join(' ').trim()

    if (!fullName) {
      return NextResponse.json({ error: 'חובה להזין שם פרטי או שם מלא לפתיחת כרטיס עובד' }, { status: 400 })
    }

    const idNumberRaw = normalizeIsraeliIdNumber(String(body.idNumber ?? form101Data.idNumber ?? ''))
    const idNumber = idNumberRaw || null

    const existing = idNumber
      ? await prisma.employeeCard.findUnique({ where: { idNumber } })
      : null
    const existingForm = (existing?.form101Data as unknown as Form101Data | null) || null

    const mergedForm101: Form101Data = {
      ...form101Data,
      firstName: firstName || fullName.split(' ')[0] || '',
      lastName: lastName || fullName.split(' ').slice(1).join(' ') || '',
      idNumber: idNumber || '',
      phone: String(body.phone ?? form101Data.phone ?? '').trim(),
      email: String(body.email ?? form101Data.email ?? '').trim(),
      birthDate: String(body.birthDate ?? form101Data.birthDate ?? '').trim(),
      address: String(body.address ?? form101Data.address ?? '').trim(),
      city: String(body.city ?? form101Data.city ?? '').trim(),
      startDate: String(body.startDate ?? form101Data.startDate ?? '').trim(),
      timesheets: form101Data.timesheets ?? existingForm?.timesheets,
    }
    mergedForm101.parsedSections = buildForm101SectionsSummary(mergedForm101)

    const evaluation = evaluateForm101(mergedForm101)

    // קישור אוטומטי ל-Candidate / User קיימים לפי אימייל/טלפון/שם (best-effort, לא חוסם)
    let linkedCandidateId: string | null = body.linkedCandidateId || null
    let linkedUserId: string | null = body.linkedUserId || null
    const emailVal = mergedForm101.email || null
    const phoneVal = mergedForm101.phone || null

    if (!linkedCandidateId && (emailVal || phoneVal)) {
      const candidate = await prisma.candidate.findFirst({
        where: {
          OR: [
            ...(emailVal ? [{ email: emailVal }] : []),
            ...(phoneVal ? [{ phone: phoneVal }] : []),
          ],
        },
        select: { id: true },
      })
      if (candidate) linkedCandidateId = candidate.id
    }

    if (!linkedUserId && emailVal) {
      const user = await prisma.user.findFirst({
        where: { email: emailVal },
        select: { id: true },
      })
      if (user) linkedUserId = user.id
    }

    const payload = {
      firstName: mergedForm101.firstName,
      lastName: mergedForm101.lastName,
      fullName,
      idNumber,
      phone: phoneVal,
      email: emailVal,
      birthDate: mergedForm101.birthDate || null,
      gender: mergedForm101.gender || 'male',
      maritalStatus: mergedForm101.maritalStatus || 'single',
      address: mergedForm101.address || null,
      city: mergedForm101.city || null,
      healthFund: mergedForm101.healthFund || null,
      isIsraeliResident: Boolean(mergedForm101.isIsraeliResident),
      onboardingStatus: String(body.onboardingStatus || 'ONBOARDING'),
      startDate: mergedForm101.startDate || null,
      jobTitle: body.jobTitle ? String(body.jobTitle).trim() : null,
      department: body.department ? String(body.department).trim() : null,
      workSite: body.workSite ? String(body.workSite).trim() : null,
      hourlyRate: Number(body.hourlyRate) > 0 ? Number(body.hourlyRate) : 45,
      nightBonusMode: String(body.nightBonusMode || 'amount'),
      nightBonusValue: Number.isFinite(Number(body.nightBonusValue)) ? Number(body.nightBonusValue) : 2,
      bankName: body.bankName ? String(body.bankName).trim() : null,
      bankBranch: body.bankBranch ? String(body.bankBranch).trim() : null,
      bankAccount: body.bankAccount ? String(body.bankAccount).trim() : null,
      onboardingNotes: body.onboardingNotes ? String(body.onboardingNotes).trim() : null,
      form101Year: mergedForm101.taxYear || 2026,
      form101Status: body.form101Data ? evaluation.completenessStatus : 'MISSING',
      form101FileName: body.form101FileName ? String(body.form101FileName).trim() : null,
      form101Data: mergedForm101 as any,
      creditPoints: evaluation.totalCreditPoints,
      creditPointsBreakdown: evaluation.breakdown as any,
      missingFields: evaluation.missingFields as any,
      linkedCandidateId,
      linkedUserId,
    }

    const employee = existing
      ? await prisma.employeeCard.update({
          where: { id: existing.id },
          data: payload,
        })
      : await prisma.employeeCard.create({
          data: payload,
        })

    return NextResponse.json({
      employee,
      updatedExisting: Boolean(existing),
      evaluation,
    })
  } catch (error: any) {
    console.error('POST /api/admin/employees error:', error)
    return NextResponse.json({ error: error?.message || 'שגיאה בשמירת כרטיס העובד' }, { status: 500 })
  }
}
