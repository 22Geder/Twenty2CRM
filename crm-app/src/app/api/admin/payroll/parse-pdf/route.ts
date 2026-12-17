import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import { parseAttendancePdfText } from '@/lib/payroll-pdf-parser'
import type { SplitDayNightMode, WorkWeekDays } from '@/lib/israeli-payroll'

export const runtime = 'nodejs'

const ADMIN_EMAIL = 'office@hr22group.com'
const MAX_PDF_BYTES = 10 * 1024 * 1024

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const isAdmin =
      session.user.email === ADMIN_EMAIL || session.user.role === 'ADMIN'
    if (!isAdmin) {
      return NextResponse.json({ error: 'אין הרשאה - מותר רק לאדמין' }, { status: 403 })
    }

    const formData = await request.formData()
    const file = formData.get('file')
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'לא נשלח קובץ PDF' }, { status: 400 })
    }

    const isPdfMime =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    if (!isPdfMime) {
      return NextResponse.json({ error: 'יש להעלות קובץ PDF תקין' }, { status: 400 })
    }
    if (file.size <= 0 || file.size > MAX_PDF_BYTES) {
      return NextResponse.json({ error: 'גודל הקובץ חייב להיות עד 10MB' }, { status: 400 })
    }

    const workWeekRaw = Number(formData.get('workWeekDays'))
    const workWeekDays: WorkWeekDays = workWeekRaw === 6 ? 6 : 5
    const splitRaw = String(formData.get('splitMode') || '')
    const splitMode: SplitDayNightMode =
      splitRaw === 'whole_shift_law' ? 'whole_shift_law' : 'split_22_06'

    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)

    // שימוש ב-pdf-parse/lib/pdf-parse מונע קריאה לקובץ הבדיקה של הספרייה בפרודקשן
    let pdfParse: any
    try {
      pdfParse = require('pdf-parse/lib/pdf-parse')
    } catch {
      pdfParse = require('pdf-parse')
    }
    const parsedPdf = await pdfParse(buffer)

    const result = parseAttendancePdfText(parsedPdf?.text || '', workWeekDays, splitMode)
    return NextResponse.json(result)
  } catch (error) {
    console.error('Payroll PDF parse failed:', error)
    return NextResponse.json(
      { error: 'שגיאה בפענוח קובץ ה-PDF. ודאו שהקובץ תקין ומכיל טקסט.' },
      { status: 500 },
    )
  }
}
