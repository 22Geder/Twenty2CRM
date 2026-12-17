'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import {
  AlertTriangle,
  BookOpen,
  Calculator,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Moon,
  Printer,
  RefreshCw,
  Sun,
  Upload,
  Users,
} from 'lucide-react'
import { AdminEmployees101Panel, type EmployeeCardRecord } from '@/components/admin-employees-101-panel'
import { findBestMatchingTimesheetIndex } from '@/lib/form-101'
import {
  calculateEmployeePayroll,
  classifyShiftHours,
  DEFAULT_PAYROLL_SETTINGS,
  PAYROLL_CONSTANTS_2026,
  solveHourlyRateForTarget,
  sumShiftBreakdowns,
  type PayrollHoursInput,
  type PayrollSettingsInput,
  type SplitDayNightMode,
  type WorkWeekDays,
} from '@/lib/israeli-payroll'
import {
  buildPayrollSummaryFromRows,
  generateAccountantCsvString,
  generateAccountantExcelBuffer,
  generateTimesheetTemplateBuffer,
  parseTimesheetBuffer,
  type AccountantEmployeeRow,
  type ParsedEmployeeTimesheet,
} from '@/lib/payroll-timesheet-parser'
import { calcWorkedMinutes } from '@/lib/attendance'

export type PayrollSystemUser = {
  id: string
  name: string
  email: string
}

type ActiveTab = 'calculator' | 'upload' | 'employees101' | 'laws'

function fmtCurrency(n: number): string {
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n || 0)
}

function fmtNum(n: number, digits = 2): string {
  return new Intl.NumberFormat('he-IL', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(n || 0)
}

function downloadBlob(data: BlobPart, filename: string, mime: string) {
  const blob = new Blob([data], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

function currentMonthStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function AdminPayrollCalculator({
  users,
  initialTab = 'calculator',
}: {
  users: PayrollSystemUser[]
  initialTab?: ActiveTab
}) {
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab)

  // הגדרות שכר וחוקי עבודה משותפות
  const [settings, setSettings] = useState<PayrollSettingsInput>(DEFAULT_PAYROLL_SETTINGS)
  const [workWeekDays, setWorkWeekDays] = useState<WorkWeekDays>(5)
  const [splitMode, setSplitMode] = useState<SplitDayNightMode>('split_22_06')
  const [nightRulePreset, setNightRulePreset] = useState<'port_nis' | 'percent' | 'law_only'>('port_nis')
  const [uploadingFile, setUploadingFile] = useState(false)

  // מצב מחשבון בודד
  const [employeeName, setEmployeeName] = useState('עובד לדוגמה')
  const [employeeIdNumber, setEmployeeIdNumber] = useState('')
  const [hours, setHours] = useState<PayrollHoursInput>({
    dayRegularHours: 160,
    dayOvertime125Hours: 8,
    dayOvertime150Hours: 2,
    nightRegularHours: 0,
    nightOvertime125Hours: 0,
    nightOvertime150Hours: 0,
    shabbatHours: 0,
  })

  // מצב חישוב מקביל לפי סכום יעד (ברוטו / נטו / חשבונית)
  const [targetType, setTargetType] = useState<'gross' | 'net' | 'invoiceWithVat'>('gross')
  const [targetAmountInput, setTargetAmountInput] = useState<string>('')

  // טעינה מדוח נוכחות קיים במערכת
  const [selectedSystemUserId, setSelectedSystemUserId] = useState('')
  const [attendanceMonth, setAttendanceMonth] = useState(currentMonthStr())
  const [loadingAttendance, setLoadingAttendance] = useState(false)
  const [attendanceMessage, setAttendanceMessage] = useState<{ text: string; ok: boolean } | null>(null)

  // מצב העלאת דוח שעות מרובה עובדים
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null)
  const [parsedEmployees, setParsedEmployees] = useState<ParsedEmployeeTimesheet[]>([])
  const [parseWarnings, setParseWarnings] = useState<string[]>([])
  const [parseMode, setParseMode] = useState<'shifts' | 'summary' | null>(null)
  const [showShiftsDetail, setShowShiftsDetail] = useState(false)
  const [reportMonthLabel, setReportMonthLabel] = useState(() => {
    const d = new Date()
    return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' }).format(d)
  })

  const singleResult = useMemo(
    () => calculateEmployeePayroll(hours, settings),
    [hours, settings],
  )

  const uploadedSummaryRows: AccountantEmployeeRow[] = useMemo(
    () => buildPayrollSummaryFromRows(parsedEmployees, settings),
    [parsedEmployees, settings],
  )

  const uploadedTotals = useMemo(() => {
    return uploadedSummaryRows.reduce(
      (acc, row) => ({
        gross: acc.gross + row.result.totals.grossSalary,
        net: acc.net + row.result.totals.netSalary,
        tax: acc.tax + row.result.incomeTax.finalIncomeTax,
        ni: acc.ni + row.result.nationalInsurance.employeeTotal,
        cost: acc.cost + row.result.totals.totalEmployerCost,
        hours: acc.hours + row.result.hours.totalHours,
      }),
      { gross: 0, net: 0, tax: 0, ni: 0, cost: 0, hours: 0 },
    )
  }, [uploadedSummaryRows])

  const updateHour = (key: keyof PayrollHoursInput, val: string) => {
    const num = Math.max(0, Number(val) || 0)
    setHours((prev) => ({ ...prev, [key]: num }))
  }

  const updateSetting = <K extends keyof PayrollSettingsInput>(
    key: K,
    val: PayrollSettingsInput[K],
  ) => {
    setSettings((prev) => ({ ...prev, [key]: val }))
  }

  const applyNightRulePreset = (preset: 'port_nis' | 'percent' | 'law_only') => {
    setNightRulePreset(preset)
    if (preset === 'port_nis') {
      setSettings((prev) => ({
        ...prev,
        nightBonusMode: 'amount',
        nightBonusFixedAmount: prev.nightBonusFixedAmount && prev.nightBonusFixedAmount > 0 ? prev.nightBonusFixedAmount : 2,
        applyNightBonusToOvertime: true,
      }))
    } else if (preset === 'percent') {
      setSettings((prev) => ({
        ...prev,
        nightBonusMode: 'percent',
        nightBonusPercent: prev.nightBonusPercent > 0 ? prev.nightBonusPercent : 20,
      }))
    } else {
      setSettings((prev) => ({
        ...prev,
        nightBonusMode: 'percent',
        nightBonusPercent: 0,
        nightBonusFixedAmount: 0,
        applyNightBonusToOvertime: false,
      }))
    }
  }

  const reclassifyUploadedShifts = (nextWeekDays: WorkWeekDays, nextSplitMode: SplitDayNightMode) => {
    setParsedEmployees((prev) =>
      prev.map((emp) => {
        if (emp.shifts.length === 0) return emp
        const reclassified = emp.shifts.map((s) =>
          classifyShiftHours(
            {
              date: s.date,
              startTime: s.startTime,
              endTime: s.endTime,
              breakMinutes: s.breakMinutes,
              isShabbatOrHoliday: s.isShabbatOrHoliday,
              employeeName: s.employeeName,
              note: s.note,
            },
            nextWeekDays,
            nextSplitMode,
          ),
        )
        return {
          ...emp,
          shifts: reclassified,
          hours: sumShiftBreakdowns(reclassified),
        }
      }),
    )
  }

  const handleApplyTargetAmount = (rawVal: string, nextType: 'gross' | 'net' | 'invoiceWithVat' = targetType) => {
    setTargetAmountInput(rawVal)
    const num = Number(rawVal)
    if (!Number.isFinite(num) || num <= 0) return
    const solved = solveHourlyRateForTarget(nextType, num, hours, settings)
    if (solved > 0) {
      setSettings((prev) => ({ ...prev, hourlyRate: solved }))
    }
  }

  const handleLoadFromAttendance = useCallback(async () => {
    if (!selectedSystemUserId || !/^\d{4}-\d{2}$/.test(attendanceMonth)) {
      setAttendanceMessage({ text: 'יש לבחור עובד וחודש תקינים.', ok: false })
      return
    }
    setLoadingAttendance(true)
    setAttendanceMessage(null)
    try {
      const res = await fetch(
        `/api/attendance?month=${encodeURIComponent(attendanceMonth)}&userId=${encodeURIComponent(selectedSystemUserId)}`,
        { cache: 'no-store' },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'שגיאה בטעינת נתוני נוכחות')

      const list = Array.isArray(data.attendances) ? data.attendances : []
      const shifts = list
        .filter((a: any) => a.clockIn && a.clockOut)
        .map((a: any) => {
          const dIn = new Date(a.clockIn)
          const dOut = new Date(a.clockOut)
          const dateStr = new Date(a.date).toISOString().slice(0, 10)
          const startTime = `${String(dIn.getHours()).padStart(2, '0')}:${String(dIn.getMinutes()).padStart(2, '0')}`
          const endTime = `${String(dOut.getHours()).padStart(2, '0')}:${String(dOut.getMinutes()).padStart(2, '0')}`
          const worked = calcWorkedMinutes(a.clockIn, a.clockOut, a.breakMinutes ?? 30)
          if (worked <= 0) return null
          return classifyShiftHours(
            {
              date: dateStr,
              startTime,
              endTime,
              breakMinutes: a.breakMinutes ?? 30,
              employeeName: data.user?.name || '',
            },
            workWeekDays,
          )
        })
        .filter(Boolean) as ReturnType<typeof classifyShiftHours>[]

      if (shifts.length === 0) {
        setAttendanceMessage({
          text: 'לא נמצאו משמרות סגורות (כניסה + יציאה) לעובד בחודש שנבחר.',
          ok: false,
        })
        return
      }

      const summed = sumShiftBreakdowns(shifts)
      setHours(summed)
      if (data.user?.name) setEmployeeName(data.user.name)
      setAttendanceMessage({
        text: `נטענו ${shifts.length} משמרות של ${data.user?.name || 'העובד'} ופוצלו לפי חוקי העבודה.`,
        ok: true,
      })
    } catch (e: any) {
      setAttendanceMessage({ text: e?.message || 'שגיאה בטעינה', ok: false })
    } finally {
      setLoadingAttendance(false)
    }
  }, [selectedSystemUserId, attendanceMonth, workWeekDays])

  const handleFileUpload = async (file: File | null | undefined) => {
    if (!file) return
    setUploadedFileName(file.name)
    setUploadingFile(true)
    try {
      let nextEmployees: ParsedEmployeeTimesheet[] = []
      let nextWarnings: string[] = []
      let nextMode: 'shifts' | 'summary' = 'shifts'

      const isPdf =
        file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
      if (isPdf) {
        const fd = new FormData()
        fd.append('file', file)
        fd.append('workWeekDays', String(workWeekDays))
        fd.append('splitMode', splitMode)
        const res = await fetch('/api/admin/payroll/parse-pdf', {
          method: 'POST',
          body: fd,
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(data.error || 'שגיאה בפענוח קובץ ה-PDF')
        }
        nextEmployees = data.employees || []
        nextWarnings = data.warnings || []
        nextMode = data.detectedMode || 'shifts'
      } else {
        const buf = await file.arrayBuffer()
        const parsed = parseTimesheetBuffer(buf, workWeekDays, splitMode)
        nextEmployees = parsed.employees
        nextWarnings = parsed.warnings
        nextMode = parsed.detectedMode
      }

      // סנכרון אוטומטי של נקודות זיכוי ותעריף שעתי מכרטיסי עובדים (טופס 101) קיימים במערכת
      if (nextEmployees.length > 0) {
        try {
          const cardsRes = await fetch('/api/admin/employees', { cache: 'no-store' })
          if (cardsRes.ok) {
            const cardsData = await cardsRes.json()
            const cards: EmployeeCardRecord[] = cardsData.employees || []
            if (cards.length > 0) {
              nextEmployees = nextEmployees.map((pe) => {
                const matchIdx = findBestMatchingTimesheetIndex(
                  cards.map((c) => ({
                    employeeName: c.fullName,
                    employeeIdNumber: c.idNumber || '',
                  })),
                  { fullName: pe.employeeName, idNumber: pe.employeeIdNumber },
                )
                const matchedCard = matchIdx >= 0 ? cards[matchIdx] : null
                if (!matchedCard) return pe
                // מוודאים שיש באמת חפיפת ת.ז או מילת שם כדי לא לשייך סתם כשיש כרטיס בודד
                const peWords = pe.employeeName.trim().split(/\s+/)
                const hasWordMatch = peWords.some(
                  (w) => w.length >= 2 && matchedCard.fullName.includes(w),
                )
                const hasIdMatch =
                  Boolean(pe.employeeIdNumber) &&
                  Boolean(matchedCard.idNumber) &&
                  matchedCard.idNumber!.endsWith(pe.employeeIdNumber)
                if (!hasWordMatch && !hasIdMatch) return pe
                return {
                  ...pe,
                  hourlyRateOverride: pe.hourlyRateOverride ?? matchedCard.hourlyRate,
                  creditPointsOverride: pe.creditPointsOverride ?? matchedCard.creditPoints,
                }
              })
            }
          }
        } catch {
          // best-effort enrichment
        }
      }

      setParsedEmployees(nextEmployees)
      setParseWarnings(nextWarnings)
      setParseMode(nextMode)
    } catch (err: any) {
      setParsedEmployees([])
      setParseWarnings([err?.message || 'שגיאה בקריאת הקובץ. ודאו שזהו קובץ PDF / Excel / CSV תקין.'])
    } finally {
      setUploadingFile(false)
    }
  }

  const handleEmployeeFieldChange = (
    empId: string,
    field: 'employeeName' | 'hourlyRateOverride' | 'creditPointsOverride' | 'travelAllowanceOverride' | 'bonusAmountOverride',
    value: string,
  ) => {
    setParsedEmployees((prev) =>
      prev.map((emp) => {
        if (emp.id !== empId) return emp
        if (field === 'employeeName') return { ...emp, employeeName: value }
        const num = Number(value)
        return {
          ...emp,
          [field]: Number.isFinite(num) && value.trim() !== '' ? Math.max(0, num) : undefined,
        }
      }),
    )
  }

  const handleDownloadTemplate = () => {
    const buf = generateTimesheetTemplateBuffer()
    downloadBlob(
      buf as unknown as BlobPart,
      'תבנית-דוח-שעות-22JOBS.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
  }

  const handleExportAccountantExcel = (singleOnly = false) => {
    const rows: AccountantEmployeeRow[] = singleOnly
      ? [
          {
            employeeName: employeeName || 'עובד',
            employeeIdNumber,
            hourlyRate: settings.hourlyRate,
            creditPoints: settings.creditPoints,
            result: singleResult,
            shiftsCount: 0,
          },
        ]
      : uploadedSummaryRows

    if (rows.length === 0) return

    const allShifts = singleOnly ? [] : parsedEmployees.flatMap((e) => e.shifts)
    const buf = generateAccountantExcelBuffer(rows, settings, allShifts, reportMonthLabel)
    const safeDate = new Date().toISOString().slice(0, 10)
    downloadBlob(
      buf as unknown as BlobPart,
      `דוח-שכר-לרואה-חשבון-${safeDate}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
  }

  const handleExportAccountantCsv = (singleOnly = false) => {
    const rows: AccountantEmployeeRow[] = singleOnly
      ? [
          {
            employeeName: employeeName || 'עובד',
            employeeIdNumber,
            hourlyRate: settings.hourlyRate,
            creditPoints: settings.creditPoints,
            result: singleResult,
            shiftsCount: 0,
          },
        ]
      : uploadedSummaryRows

    if (rows.length === 0) return
    const csv = generateAccountantCsvString(rows)
    const safeDate = new Date().toISOString().slice(0, 10)
    downloadBlob(csv, `דוח-שכר-לרואה-חשבון-${safeDate}.csv`, 'text/csv;charset=utf-8;')
  }

  const handleSelectEmployeeFrom101 = (
    emp: EmployeeCardRecord,
    uploadedHours?: PayrollHoursInput,
  ) => {
    setEmployeeName(emp.fullName)
    setEmployeeIdNumber(emp.idNumber || '')
    setSettings((prev) => ({
      ...prev,
      hourlyRate: emp.hourlyRate || prev.hourlyRate,
      creditPoints: emp.creditPoints ?? prev.creditPoints,
      nightBonusMode: emp.nightBonusMode === 'percent' ? 'percent' : 'amount',
      nightBonusFixedAmount: emp.nightBonusMode === 'percent' ? prev.nightBonusFixedAmount : (emp.nightBonusValue ?? 2),
      nightBonusPercent: emp.nightBonusMode === 'percent' ? (emp.nightBonusValue ?? 0) : prev.nightBonusPercent,
    }))
    if (uploadedHours) {
      setHours(uploadedHours)
    } else if (emp.form101Data?.timesheets) {
      const months = Object.keys(emp.form101Data.timesheets).sort((a, b) => b.localeCompare(a))
      if (months[0] && emp.form101Data.timesheets[months[0]]?.hours) {
        setHours(emp.form101Data.timesheets[months[0]].hours)
      }
    }
    setActiveTab('calculator')
  }

  // חישוב משלים להצגה נוחה של תעריפי לילה
  const nightEffectiveRegularRate = useMemo(() => {
    if ((settings.nightBonusMode ?? 'percent') === 'amount') {
      return settings.hourlyRate + (settings.nightBonusFixedAmount ?? 0)
    }
    return settings.hourlyRate * (1 + settings.nightBonusPercent / 100)
  }, [settings.hourlyRate, settings.nightBonusMode, settings.nightBonusPercent, settings.nightBonusFixedAmount])

  // שיתוף פעולה עם file input גם אם הקובץ הוחלף
  const openFilePicker = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
      fileInputRef.current.click()
    }
  }

  // לא לשכוח להשתמש ב-XLSX type אם יש צורך - כבר ב-parser
  void XLSX

  return (
    <div dir="rtl" className="space-y-6">
      <style>{`
        @media print {
          nav, aside, header, .no-print { display: none !important; }
          body { background: white !important; }
          .print-sheet { box-shadow: none !important; border: 1px solid #e2e8f0 !important; }
        }
      `}</style>

      {/* כותרת המסך */}
      <div className="no-print bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-100 flex items-center justify-center flex-shrink-0">
            <Calculator className="h-6 w-6 text-teal-700" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                מחשבון שכר ודוח לרואה חשבון
              </h1>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                אדמין בלבד • חוקי עבודה ומס 2026
              </span>
            </div>
            <p className="text-sm text-slate-600 mt-1">
              חישוב שעות יום ולילה (עם או בלי תוספת), שעות נוספות 125%/150%, מס הכנסה, ביטוח לאומי, מס בריאות, פנסיה והפקת קובץ לרואה חשבון.
            </p>
          </div>
        </div>

        {/* לשוניות ניווט */}
        <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('calculator')}
            className={`px-3.5 py-2 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 ${
              activeTab === 'calculator'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calculator className="h-4 w-4" aria-hidden="true" />
            <span>מחשבון שכר</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`px-3.5 py-2 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 ${
              activeTab === 'upload'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            <span>העלאת דוח שעות</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('employees101')}
            className={`px-3.5 py-2 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 ${
              activeTab === 'employees101'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>טופס 101 וכרטיסי עובדים</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('laws')}
            className={`px-3.5 py-2 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 ${
              activeTab === 'laws'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            <span>חוקי המדינה 2026</span>
          </button>
        </div>
      </div>

      {/* טאב 1: מחשבון שכר אינטראקטיבי */}
      {activeTab === 'calculator' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* עמודת קלטים */}
          <div className="xl:col-span-7 space-y-6 no-print">
            {/* טעינה מהירה משעון הנוכחות */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    טעינת שעות משעון הנוכחות במערכת (אופציונלי)
                  </h2>
                </div>
                <span className="text-xs text-slate-500">מפרק אוטומטית ליום/לילה/125%/150%</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <select
                  value={selectedSystemUserId}
                  onChange={(e) => setSelectedSystemUserId(e.target.value)}
                  className="sm:col-span-5 h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">בחר עובד מהמערכת...</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                <input
                  type="month"
                  value={attendanceMonth}
                  onChange={(e) => setAttendanceMonth(e.target.value)}
                  className="sm:col-span-4 h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  onClick={handleLoadFromAttendance}
                  disabled={loadingAttendance || !selectedSystemUserId}
                  className="sm:col-span-3 h-10 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
                >
                  {loadingAttendance ? (
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <span>טען שעות</span>
                  )}
                </button>
              </div>
              {attendanceMessage && (
                <div
                  className={`text-xs px-3 py-2 rounded-lg flex items-center gap-2 ${
                    attendanceMessage.ok
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {attendanceMessage.ok ? (
                    <CheckCircle2 className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  )}
                  <span>{attendanceMessage.text}</span>
                </div>
              )}
            </div>

            {/* פרטי עובד ותעריף */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-base font-semibold text-slate-900">פרטי עובד ותעריף בסיס</h2>
                <button
                  type="button"
                  onClick={() => updateSetting('hourlyRate', PAYROLL_CONSTANTS_2026.minimumWage.hourly182)}
                  className="text-xs font-semibold text-teal-700 hover:text-teal-800 bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200 transition-colors"
                >
                  הזן שכר מינימום 2026 ({PAYROLL_CONSTANTS_2026.minimumWage.hourly182} ₪)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">שם עובד</label>
                  <input
                    type="text"
                    value={employeeName}
                    onChange={(e) => setEmployeeName(e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    ת.ז / מספר עובד (אופציונלי)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={employeeIdNumber}
                    onChange={(e) => setEmployeeIdNumber(e.target.value)}
                    placeholder="123456789"
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    שכר שעתי בסיס (₪)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={settings.hourlyRate}
                    onChange={(e) => {
                      setTargetAmountInput('')
                      updateSetting('hourlyRate', Math.max(0, Number(e.target.value) || 0))
                    }}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    שווה ערך לחודשי (182 ש׳): {fmtCurrency(settings.hourlyRate * 182)}
                  </div>
                </div>
              </div>

              {/* הזנת סכום יעד במקביל (ברוטו / נטו / חשבונית) */}
              <div className="bg-slate-50 rounded-xl border border-slate-200/80 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-800">
                    או הזינו סכום יעד (התעריף השעתי, השעות לחשבונית והמשכורת מתעדכנים במקביל):
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <select
                    value={targetType}
                    onChange={(e) => {
                      const nextT = e.target.value as 'gross' | 'net' | 'invoiceWithVat'
                      setTargetType(nextT)
                      if (targetAmountInput) handleApplyTargetAmount(targetAmountInput, nextT)
                    }}
                    className="sm:col-span-5 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                  >
                    <option value="gross">סכום ברוטו רצוי (₪)</option>
                    <option value="net">סכום נטו רצוי ביד (₪)</option>
                    <option value="invoiceWithVat">סכום חשבונית כולל מע״מ 18% (₪)</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    step="50"
                    value={targetAmountInput}
                    onChange={(e) => handleApplyTargetAmount(e.target.value)}
                    placeholder="הקלד סכום לחישוב מיידי במקביל..."
                    className="sm:col-span-7 h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>
            </div>

            {/* שעות יום ושעות נוספות יום */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Sun className="h-4 w-4 text-amber-600" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900">שעות יום ושעות נוספות רגילות</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    שעות יום רגילות (100%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={hours.dayRegularHours}
                    onChange={(e) => updateHour('dayRegularHours', e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {fmtCurrency(singleResult.earnings.dayRegularPay)}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    נוספות יום 125% (שעתיים ראשונות)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={hours.dayOvertime125Hours}
                    onChange={(e) => updateHour('dayOvertime125Hours', e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {fmtNum(singleResult.rates.day125Rate)} ₪/ש׳ (×1.25) = {fmtCurrency(singleResult.earnings.dayOvertime125Pay)}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    נוספות יום 150% (שעה 3 ואילך)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={hours.dayOvertime150Hours}
                    onChange={(e) => updateHour('dayOvertime150Hours', e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {fmtNum(singleResult.rates.day150Rate)} ₪/ש׳ (×1.50) = {fmtCurrency(singleResult.earnings.dayOvertime150Pay)}
                  </div>
                </div>
              </div>
            </div>

            {/* שעות לילה, תוספת לילה, ונוספות לילה 125%/150% */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <Moon className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-slate-900">
                    שעות לילה, תוספת לילה ונוספות לילה
                  </h2>
                </div>
                <span className="text-xs text-slate-500">
                  לפי החוק: תקן לילה הוא 7 שעות (בלי תוספת חובה אלא אם הוסכם)
                </span>
              </div>

              {/* בקרת תוספת לילה — אחוזים או סכום קבוע */}
              <div className="bg-slate-50 rounded-xl border border-slate-200/80 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-800">תוספת לילה:</span>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => updateSetting('nightBonusMode', 'percent')}
                        className={`px-2 py-0.5 rounded-md font-semibold ${
                          (settings.nightBonusMode ?? 'percent') === 'percent'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        באחוזים (%)
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSetting('nightBonusMode', 'amount')}
                        className={`px-2 py-0.5 rounded-md font-semibold ${
                          settings.nightBonusMode === 'amount'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        בסכום קבוע (₪/ש׳)
                      </button>
                    </div>
                  </div>

                  {(settings.nightBonusMode ?? 'percent') === 'percent' ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[0, 10, 15, 20, 25, 30].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => updateSetting('nightBonusPercent', pct)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                            settings.nightBonusPercent === pct
                              ? 'bg-teal-700 text-white'
                              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {pct === 0 ? 'בלי תוספת (0%)' : `+${pct}%`}
                        </button>
                      ))}
                      <div className="flex items-center gap-1 ms-1">
                        <input
                          type="number"
                          min={0}
                          max={200}
                          step="1"
                          value={settings.nightBonusPercent}
                          onChange={(e) =>
                            updateSetting('nightBonusPercent', Math.max(0, Number(e.target.value) || 0))
                          }
                          aria-label="אחוז תוספת לילה מותאם אישית"
                          className="w-16 h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 tabular-nums"
                        />
                        <span className="text-xs text-slate-600">%</span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={settings.nightBonusFixedAmount ?? 0}
                        onChange={(e) =>
                          updateSetting('nightBonusFixedAmount', Math.max(0, Number(e.target.value) || 0))
                        }
                        aria-label="סכום תוספת לילה בשקלים לשעה"
                        className="w-24 h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 tabular-nums"
                      />
                      <span className="text-xs text-slate-600">₪ תוספת לכל שעת לילה</span>
                    </div>
                  )}
                </div>

                {((settings.nightBonusMode ?? 'percent') === 'percent'
                  ? settings.nightBonusPercent > 0
                  : (settings.nightBonusFixedAmount ?? 0) > 0) && (
                  <div className="flex items-center justify-between gap-3 flex-wrap text-xs text-slate-600 pt-1 border-t border-slate-200">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={settings.applyNightBonusToOvertime}
                        onChange={(e) => updateSetting('applyNightBonusToOvertime', e.target.checked)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>כלול את תוספת הלילה גם כבסיס לשעות נוספות לילה (125% / 150%)</span>
                    </label>
                    <span className="tabular-nums font-semibold text-slate-800">
                      תעריף שעת לילה רגילה: {fmtCurrency(nightEffectiveRegularRate)}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    שעות לילה רגילות (תקן 7 ש׳)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={hours.nightRegularHours}
                    onChange={(e) => updateHour('nightRegularHours', e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {fmtCurrency(singleResult.earnings.nightRegularTotalPay)}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    נוספות לילה 125%
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={hours.nightOvertime125Hours}
                    onChange={(e) => updateHour('nightOvertime125Hours', e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {fmtNum(singleResult.rates.night125Rate)} ₪/ש׳ (×1.25) = {fmtCurrency(singleResult.earnings.nightOvertime125Pay)}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    נוספות לילה 150%
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={hours.nightOvertime150Hours}
                    onChange={(e) => updateHour('nightOvertime150Hours', e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {fmtNum(singleResult.rates.night150Rate)} ₪/ש׳ (×1.50) = {fmtCurrency(singleResult.earnings.nightOvertime150Pay)}
                  </div>
                </div>
              </div>
            </div>

            {/* שבת, נסיעות, מס והפרשות סוציאליות */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-5">
              <h2 className="text-base font-semibold text-slate-900">
                שבת/חג, תוספות, מס והפרשות סוציאליות
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    שעות שבת / חג (150%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={hours.shabbatHours}
                    onChange={(e) => updateHour('shabbatHours', e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    דמי נסיעות (₪ לחודש)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="10"
                    value={settings.travelAllowance}
                    onChange={(e) =>
                      updateSetting('travelAllowance', Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-700">
                      בונוס / תוספת ({(settings.bonusMode ?? 'amount') === 'percent' ? '%' : '₪'})
                    </label>
                    <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => updateSetting('bonusMode', 'amount')}
                        className={`px-1.5 py-0.5 rounded font-semibold ${
                          (settings.bonusMode ?? 'amount') === 'amount'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        ₪
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSetting('bonusMode', 'percent')}
                        className={`px-1.5 py-0.5 rounded font-semibold ${
                          settings.bonusMode === 'percent'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        %
                      </button>
                    </div>
                  </div>
                  {(settings.bonusMode ?? 'amount') === 'amount' ? (
                    <input
                      type="number"
                      min={0}
                      step="50"
                      value={settings.bonusAmount}
                      onChange={(e) =>
                        updateSetting('bonusAmount', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  ) : (
                    <input
                      type="number"
                      min={0}
                      max={500}
                      step="1"
                      value={settings.bonusPercent ?? 0}
                      onChange={(e) =>
                        updateSetting('bonusPercent', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  )}
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    נקודות זיכוי מס הכנסה (שווי נקודה 242 ₪)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={20}
                      step="0.25"
                      value={settings.creditPoints}
                      onChange={(e) =>
                        updateSetting('creditPoints', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="w-24 h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <button
                      type="button"
                      onClick={() => updateSetting('creditPoints', 2.25)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                        settings.creditPoints === 2.25
                          ? 'bg-teal-50 text-teal-800 border-teal-300'
                          : 'bg-white text-slate-600 border-slate-200'
                      }`}
                    >
                      גבר (2.25)
                    </button>
                    <button
                      type="button"
                      onClick={() => updateSetting('creditPoints', 2.75)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                        settings.creditPoints === 2.75
                          ? 'bg-teal-50 text-teal-800 border-teal-300'
                          : 'bg-white text-slate-600 border-slate-200'
                      }`}
                    >
                      אישה (2.75)
                    </button>
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.includeIncomeTax}
                      onChange={(e) => updateSetting('includeIncomeTax', e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>נכה מס הכנסה (מדרגות 2026)</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.includeNationalInsurance}
                      onChange={(e) => updateSetting('includeNationalInsurance', e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>נכה ביטוח לאומי ומס בריאות (2026)</span>
                  </label>
                </div>
              </div>

              {/* פנסיה וקרן השתלמות */}
              <div className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-2.5">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.includePension}
                      onChange={(e) => updateSetting('includePension', e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>פנסיה חובה (על שעות רגילות)</span>
                  </label>
                  {settings.includePension && (
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500 block mb-1">עובד %</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={settings.pensionEmployeePercent}
                          onChange={(e) =>
                            updateSetting('pensionEmployeePercent', Math.max(0, Number(e.target.value) || 0))
                          }
                          className="w-full h-8 rounded-lg border border-slate-200 bg-white px-2 tabular-nums"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500 block mb-1">מעסיק %</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={settings.pensionEmployerPercent}
                          onChange={(e) =>
                            updateSetting('pensionEmployerPercent', Math.max(0, Number(e.target.value) || 0))
                          }
                          className="w-full h-8 rounded-lg border border-slate-200 bg-white px-2 tabular-nums"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500 block mb-1">פיצויים %</span>
                        <select
                          value={settings.severanceEmployerPercent}
                          onChange={(e) =>
                            updateSetting('severanceEmployerPercent', Number(e.target.value))
                          }
                          className="w-full h-8 rounded-lg border border-slate-200 bg-white px-1.5 tabular-nums"
                        >
                          <option value={6}>6%</option>
                          <option value={8.33}>8.33%</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-2.5">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.includeStudyFund}
                      onChange={(e) => updateSetting('includeStudyFund', e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>קרן השתלמות (אופציונלי)</span>
                  </label>
                  {settings.includeStudyFund && (
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500 block mb-1">עובד %</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={settings.studyFundEmployeePercent}
                          onChange={(e) =>
                            updateSetting('studyFundEmployeePercent', Math.max(0, Number(e.target.value) || 0))
                          }
                          className="w-full h-8 rounded-lg border border-slate-200 bg-white px-2 tabular-nums"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500 block mb-1">מעסיק %</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={settings.studyFundEmployerPercent}
                          onChange={(e) =>
                            updateSetting('studyFundEmployerPercent', Math.max(0, Number(e.target.value) || 0))
                          }
                          className="w-full h-8 rounded-lg border border-slate-200 bg-white px-2 tabular-nums"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* עמודת תוצאות — תלוש מפורט */}
          <div className="xl:col-span-5 space-y-4 print-sheet">
            {singleResult.warnings.length > 0 && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 space-y-1">
                {singleResult.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* כרטיסי KPI ראשיים */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4">
                <div className="text-xs font-semibold text-slate-500">שכר ברוטו</div>
                <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                  {fmtCurrency(singleResult.totals.grossSalary)}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  סה״כ {fmtNum(singleResult.hours.totalHours)} שעות
                </div>
              </div>

              <div className="bg-teal-700 rounded-2xl shadow-sm p-4 text-white">
                <div className="text-xs font-semibold text-teal-100">שכר נטו לתשלום</div>
                <div className="text-2xl font-bold mt-1 tabular-nums">
                  {fmtCurrency(singleResult.totals.netSalary)}
                </div>
                <div className="text-[11px] text-teal-100 mt-1 tabular-nums">
                  ניכויים: {fmtCurrency(singleResult.totals.totalEmployeeDeductions)}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4">
                <div className="text-xs font-semibold text-slate-500">עלות מעסיק כוללת</div>
                <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">
                  {fmtCurrency(singleResult.totals.totalEmployerCost)}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  הפרשות מעסיק: {fmtCurrency(singleResult.totals.totalEmployerContributions)}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4">
                <div className="text-xs font-semibold text-slate-500">שעות בפועל לחשבונית (שווה-ערך 100%)</div>
                <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">
                  {fmtNum(singleResult.invoice.weightedInvoiceHours)} שעות
                </div>
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  שעות פיזיות: {fmtNum(singleResult.invoice.actualWorkedHours)} • כולל מע״מ 18%: {fmtCurrency(singleResult.invoice.invoiceTotalWithVat)}
                </div>
              </div>
            </div>

            {/* פירוט חשבונית במקביל */}
            <div className="bg-slate-900 text-white rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">סיכום לחשבונית במקביל</span>
                <span className="text-teal-300 font-semibold tabular-nums">
                  {fmtNum(singleResult.invoice.weightedInvoiceHours)} שעות לחיוב
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-800 tabular-nums">
                <div>
                  <div className="text-slate-400">לפני מע״מ</div>
                  <div className="font-semibold text-sm">{fmtCurrency(singleResult.invoice.invoiceSubtotalBeforeVat)}</div>
                </div>
                <div>
                  <div className="text-slate-400">מע״מ (18%)</div>
                  <div className="font-semibold text-sm">{fmtCurrency(singleResult.invoice.vatAmount)}</div>
                </div>
                <div>
                  <div className="text-slate-400">סה״כ חשבונית</div>
                  <div className="font-bold text-sm text-teal-300">{fmtCurrency(singleResult.invoice.invoiceTotalWithVat)}</div>
                </div>
              </div>
            </div>

            {/* פירוט תלוש השכר */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4 text-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    פירוט חישוב שכר — {employeeName || 'עובד'}
                  </h3>
                  {employeeIdNumber && (
                    <div className="text-xs text-slate-500 tabular-nums" dir="ltr">
                      ID: {employeeIdNumber}
                    </div>
                  )}
                </div>
                <div className="no-print flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportAccountantExcel(true)}
                    className="px-2.5 py-1.5 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-xs font-semibold hover:bg-teal-100 flex items-center gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Excel לרו״ח</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 flex items-center gap-1"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* רכיבי השכר */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-500">תשלומים (ברוטו)</div>
                <Row label={`יום רגיל (${fmtNum(singleResult.hours.dayRegularHours)} ש׳)`} value={singleResult.earnings.dayRegularPay} />
                {singleResult.hours.dayOvertime125Hours > 0 && (
                  <Row label={`נוספות יום 125% (${fmtNum(singleResult.hours.dayOvertime125Hours)} × ${fmtNum(singleResult.rates.day125Rate)} ₪)`} value={singleResult.earnings.dayOvertime125Pay} />
                )}
                {singleResult.hours.dayOvertime150Hours > 0 && (
                  <Row label={`נוספות יום 150% (${fmtNum(singleResult.hours.dayOvertime150Hours)} × ${fmtNum(singleResult.rates.day150Rate)} ₪)`} value={singleResult.earnings.dayOvertime150Pay} />
                )}
                {singleResult.hours.nightRegularHours > 0 && (
                  <Row label={`לילה רגיל בסיס (${fmtNum(singleResult.hours.nightRegularHours)} ש׳)`} value={singleResult.earnings.nightRegularBasePay} />
                )}
                {singleResult.earnings.nightBonusPay > 0 && (
                  <Row
                    label={
                      (settings.nightBonusMode ?? 'percent') === 'amount'
                        ? `תוספת לילה (+${settings.nightBonusFixedAmount ?? 0} ₪/ש׳)`
                        : `תוספת לילה (+${settings.nightBonusPercent}%)`
                    }
                    value={singleResult.earnings.nightBonusPay}
                  />
                )}
                {singleResult.hours.nightOvertime125Hours > 0 && (
                  <Row label={`נוספות לילה 125% (${fmtNum(singleResult.hours.nightOvertime125Hours)} × ${fmtNum(singleResult.rates.night125Rate)} ₪)`} value={singleResult.earnings.nightOvertime125Pay} />
                )}
                {singleResult.hours.nightOvertime150Hours > 0 && (
                  <Row label={`נוספות לילה 150% (${fmtNum(singleResult.hours.nightOvertime150Hours)} × ${fmtNum(singleResult.rates.night150Rate)} ₪)`} value={singleResult.earnings.nightOvertime150Pay} />
                )}
                {singleResult.hours.shabbatHours > 0 && (
                  <Row label={`שעות שבת / חג 150% (${fmtNum(singleResult.hours.shabbatHours)} ש׳)`} value={singleResult.earnings.shabbatPay} />
                )}
                {singleResult.earnings.travelAllowance > 0 && (
                  <Row label="נסיעות" value={singleResult.earnings.travelAllowance} />
                )}
                {singleResult.earnings.bonusAmount > 0 && (
                  <Row label="בונוס / תוספות" value={singleResult.earnings.bonusAmount} />
                )}
              </div>

              {/* ניכויי חובה ופנסיה */}
              <div className="space-y-1.5 border-t border-slate-100 pt-3">
                <div className="text-xs font-semibold text-slate-500">ניכויים משכר העובד</div>
                <Row label="מס הכנסה (לאחר נק׳ זיכוי ופנסיה)" value={-singleResult.incomeTax.finalIncomeTax} negative />
                <Row label="ביטוח לאומי (חלק עובד)" value={-singleResult.nationalInsurance.employeeNI} negative />
                <Row label="מס בריאות (חלק עובד)" value={-singleResult.nationalInsurance.employeeHealth} negative />
                {settings.includePension && (
                  <Row
                    label={`פנסיה עובד (${settings.pensionEmployeePercent}% מתוך ${fmtCurrency(singleResult.earnings.pensionableBase)})`}
                    value={-singleResult.pensionAndFunds.employeePension}
                    negative
                  />
                )}
                {settings.includeStudyFund && (
                  <Row
                    label={`קרן השתלמות עובד (${settings.studyFundEmployeePercent}%)`}
                    value={-singleResult.pensionAndFunds.employeeStudyFund}
                    negative
                  />
                )}
              </div>

              {/* הפרשות מעסיק */}
              <div className="space-y-1.5 border-t border-slate-100 pt-3">
                <div className="text-xs font-semibold text-slate-500">הפרשות מעסיק (מעבר לברוטו)</div>
                <Row label="ביטוח לאומי מעסיק" value={singleResult.nationalInsurance.employerNI} />
                {settings.includePension && (
                  <>
                    <Row label={`פנסיה תגמולים מעסיק (${settings.pensionEmployerPercent}%)`} value={singleResult.pensionAndFunds.employerPension} />
                    <Row label={`פיצויים מעסיק (${settings.severanceEmployerPercent}%)`} value={singleResult.pensionAndFunds.employerSeverance} />
                  </>
                )}
                {settings.includeStudyFund && (
                  <Row label={`קרן השתלמות מעסיק (${settings.studyFundEmployerPercent}%)`} value={singleResult.pensionAndFunds.employerStudyFund} />
                )}
              </div>

              {/* פירוט מדרגות מס הכנסה */}
              {settings.includeIncomeTax && singleResult.incomeTax.brackets.length > 0 && (
                <div className="border-t border-slate-100 pt-3 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-500">פירוט מדרגות מס הכנסה 2026</div>
                  {singleResult.incomeTax.brackets.map((b, idx) => (
                    <div key={idx} className="flex justify-between text-xs text-slate-600 tabular-nums">
                      <span>
                        מדרגה {Math.round(b.rate * 100)}% ({fmtNum(b.from)} – {b.to ? fmtNum(b.to) : '∞'})
                      </span>
                      <span>{fmtCurrency(b.taxAmount)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between text-xs text-emerald-700 tabular-nums">
                    <span>פחות נקודות זיכוי ({settings.creditPoints} × 242 ₪)</span>
                    <span>-{fmtCurrency(singleResult.incomeTax.creditPointsValue)}</span>
                  </div>
                  {singleResult.incomeTax.pensionCreditValue > 0 && (
                    <div className="flex justify-between text-xs text-emerald-700 tabular-nums">
                      <span>פחות זיכוי פנסיה 35% (סעיף 45א)</span>
                      <span>-{fmtCurrency(singleResult.incomeTax.pensionCreditValue)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* טאב 2: העלאת דוח שעות ← הפקת דוח לרואה חשבון */}
      {activeTab === 'upload' && (
        <div className="space-y-6">
          {/* אזור העלאה והגדרות דוח */}
          <div className="no-print bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  העלאת דוח שעות (PDF / Excel / CSV) והכנה לרואה חשבון
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  העלו דוח נוכחות ב-PDF (כמו דוח נמל אשדוד) או קובץ Excel/CSV. המערכת מפצלת משמרות חצי-יום חצי-לילה, מחשבת 125%/150%, מס הכנסה, ביטוח לאומי ופנסיה — ומכינה קובץ לרואה החשבון.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 text-xs font-semibold hover:bg-slate-100 flex items-center gap-2 transition-colors"
              >
                <Download className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>הורד תבנית דוח שעות לדוגמה (.xlsx)</span>
              </button>
            </div>

            {/* שאלה מקדימה: איך לחשב שעות לילה ומשמרות מעורבות */}
            <div className="bg-teal-50/60 border border-teal-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Moon className="h-4 w-4 text-teal-800" aria-hidden="true" />
                  <span className="text-sm font-semibold text-slate-900">
                    לפני החישוב — איך לחשב שעות לילה ומשמרות חצי-יום חצי-לילה?
                  </span>
                </div>
                <span className="text-xs text-teal-800 font-semibold">
                  שינוי הבחירה מעדכן מיד את כל העובדים בדוח
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => applyNightRulePreset('port_nis')}
                  className={`text-right p-3 rounded-xl border text-xs transition-colors ${
                    nightRulePreset === 'port_nis'
                      ? 'bg-white border-teal-700 ring-2 ring-teal-700/20 text-slate-900'
                      : 'bg-white/70 border-slate-200 text-slate-700 hover:bg-white'
                  }`}
                >
                  <div className="font-bold">פרופיל נמל — תוספת בש״ח לשעת לילה</div>
                  <div className="text-slate-500 mt-0.5">
                    תוספת קבועה (ברירת מחדל +2 ₪/ש׳) גם על 125% ו-150% לילה
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => applyNightRulePreset('percent')}
                  className={`text-right p-3 rounded-xl border text-xs transition-colors ${
                    nightRulePreset === 'percent'
                      ? 'bg-white border-teal-700 ring-2 ring-teal-700/20 text-slate-900'
                      : 'bg-white/70 border-slate-200 text-slate-700 hover:bg-white'
                  }`}
                >
                  <div className="font-bold">תוספת לילה באחוזים (%)</div>
                  <div className="text-slate-500 mt-0.5">
                    למשל +20% / +30% על שעות הלילה (ניתן לבחור גם אחוז מותאם)
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => applyNightRulePreset('law_only')}
                  className={`text-right p-3 rounded-xl border text-xs transition-colors ${
                    nightRulePreset === 'law_only'
                      ? 'bg-white border-teal-700 ring-2 ring-teal-700/20 text-slate-900'
                      : 'bg-white/70 border-slate-200 text-slate-700 hover:bg-white'
                  }`}
                >
                  <div className="font-bold">חוק עבודה רגיל (ללא תוספת)</div>
                  <div className="text-slate-500 mt-0.5">
                    תקן 7 שעות למשמרת לילה, 125% ו-150% על התעריף הרגיל
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    פיצול משמרת מעורבת (חצי יום / חצי לילה):
                  </label>
                  <select
                    value={splitMode}
                    onChange={(e) => {
                      const next = e.target.value as SplitDayNightMode
                      setSplitMode(next)
                      reclassifyUploadedShifts(workWeekDays, next)
                    }}
                    className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                  >
                    <option value="split_22_06">
                      פיצול מדויק לפי שעות (לפני 22:00 = יום, 22:00–06:00 = לילה)
                    </option>
                    <option value="whole_shift_law">
                      כל המשמרת לילה אם יש ≥ 2 שעות בין 22:00–06:00 (חוק העבודה)
                    </option>
                  </select>
                </div>

                {nightRulePreset === 'port_nis' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      תוספת לילה בשקלים (₪ לשעה):
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={settings.nightBonusFixedAmount ?? 2}
                        onChange={(e) =>
                          updateSetting('nightBonusFixedAmount', Math.max(0, Number(e.target.value) || 0))
                        }
                        className="w-24 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums font-semibold"
                      />
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.applyNightBonusToOvertime}
                          onChange={(e) => updateSetting('applyNightBonusToOvertime', e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>חל גם על 125%/150% לילה (כמו בנמל)</span>
                      </label>
                    </div>
                  </div>
                )}

                {nightRulePreset === 'percent' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      אחוז תוספת לילה (%):
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={settings.nightBonusPercent}
                        onChange={(e) =>
                          updateSetting('nightBonusPercent', Math.max(0, Number(e.target.value) || 0))
                        }
                        className="w-24 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums font-semibold"
                      />
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.applyNightBonusToOvertime}
                          onChange={(e) => updateSetting('applyNightBonusToOvertime', e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>חל גם על 125%/150% לילה</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  שבוע עבודה (לקביעת תקן יום)
                </label>
                <select
                  value={workWeekDays}
                  onChange={(e) => {
                    const next = Number(e.target.value) as WorkWeekDays
                    setWorkWeekDays(next)
                    reclassifyUploadedShifts(next, splitMode)
                  }}
                  className="w-full h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value={5}>5 ימים בשבוע (תקן יום 8.6 ש׳)</option>
                  <option value={6}>6 ימים בשבוע (תקן יום 8.0 ש׳)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  תעריף שעתי ברירת מחדל (₪)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={settings.hourlyRate}
                  onChange={(e) => updateSetting('hourlyRate', Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  כותרת חודש בדוח לרו״ח
                </label>
                <input
                  type="text"
                  value={reportMonthLabel}
                  onChange={(e) => setReportMonthLabel(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm"
                />
              </div>
            </div>

            {/* Dropzone ידני נגיש */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />
            <div
              onClick={openFilePicker}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                handleFileUpload(e.dataTransfer.files?.[0])
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') openFilePicker()
              }}
              className="border-2 border-dashed border-slate-300 hover:border-teal-600 rounded-2xl p-8 text-center cursor-pointer transition-colors bg-slate-50/70 hover:bg-teal-50/30"
            >
              {uploadingFile ? (
                <RefreshCw className="h-8 w-8 text-teal-700 mx-auto mb-2 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-8 w-8 text-teal-700 mx-auto mb-2" aria-hidden="true" />
              )}
              <div className="text-sm font-semibold text-slate-900">
                {uploadingFile
                  ? 'מפענח את דוח הנוכחות...'
                  : uploadedFileName
                    ? `קובץ נטען: ${uploadedFileName} (לחצו להחלפת קובץ)`
                    : 'לחצו לבחירת קובץ PDF / Excel / CSV או גררו לכאן'}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                תומך ב-PDF (דוחות נוכחות של נמל אשדוד ומערכות שעות), xlsx, xls ו-csv
              </div>
            </div>

            {parseWarnings.length > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 space-y-1">
                {parseWarnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0" aria-hidden="true" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* תוצאות הדוח המרוכז לרואה החשבון */}
          {uploadedSummaryRows.length > 0 && (
            <div className="space-y-4 print-sheet">
              {/* שורת סיכום + כפתורי הורדה */}
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 flex-1">
                  <div>
                    <div className="text-xs text-slate-500">עובדים בדוח</div>
                    <div className="text-lg font-bold text-slate-900 tabular-nums">
                      {uploadedSummaryRows.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">סה״כ שעות</div>
                    <div className="text-lg font-bold text-slate-900 tabular-nums">
                      {fmtNum(uploadedTotals.hours)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">סה״כ ברוטו</div>
                    <div className="text-lg font-bold text-slate-900 tabular-nums">
                      {fmtCurrency(uploadedTotals.gross)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">סה״כ נטו לתשלום</div>
                    <div className="text-lg font-bold text-teal-700 tabular-nums">
                      {fmtCurrency(uploadedTotals.net)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">עלות מעסיק כוללת</div>
                    <div className="text-lg font-bold text-slate-900 tabular-nums">
                      {fmtCurrency(uploadedTotals.cost)}
                    </div>
                  </div>
                </div>

                <div className="no-print flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => handleExportAccountantExcel(false)}
                    className="px-4 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 flex items-center gap-2 transition-colors"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>הורד דוח לרואה חשבון (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportAccountantCsv(false)}
                    className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50"
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>הדפס</span>
                  </button>
                </div>
              </div>

              {/* טבלת עובדים ניתנת לעריכה */}
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-sm font-semibold text-slate-900">
                    טבלת שכר לרואה חשבון ({parseMode === 'shifts' ? 'פוצל ממשמרות' : 'מסיכום שעות'})
                  </div>
                  {parsedEmployees.some((e) => e.shifts.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setShowShiftsDetail((v) => !v)}
                      className="no-print text-xs font-semibold text-teal-700 hover:text-teal-800"
                    >
                      {showShiftsDetail ? 'הסתר פירוט משמרות יומי' : 'הצג פירוט משמרות יומי'}
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-3 font-semibold">עובד</th>
                        <th className="py-3 px-2 font-semibold">תעריף (₪)</th>
                        <th className="py-3 px-2 font-semibold">נק׳ זיכוי</th>
                        <th className="py-3 px-2 font-semibold">יום 100%</th>
                        <th className="py-3 px-2 font-semibold">לילה 100%</th>
                        <th className="py-3 px-2 font-semibold">נוס׳ 125%</th>
                        <th className="py-3 px-2 font-semibold">נוס׳ 150%</th>
                        <th className="py-3 px-2 font-semibold">שבת 150%</th>
                        <th className="py-3 px-2 font-semibold">ברוטו</th>
                        <th className="py-3 px-2 font-semibold">מס הכנסה</th>
                        <th className="py-3 px-2 font-semibold">ב״ל + בריאות</th>
                        <th className="py-3 px-2 font-semibold">פנסיה עובד</th>
                        <th className="py-3 px-2 font-semibold text-teal-800">נטו לתשלום</th>
                        <th className="py-3 px-3 font-semibold">עלות מעסיק</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {parsedEmployees.map((emp, idx) => {
                        const row = uploadedSummaryRows[idx]
                        const r = row.result
                        const ot125 = r.hours.dayOvertime125Hours + r.hours.nightOvertime125Hours
                        const ot150 = r.hours.dayOvertime150Hours + r.hours.nightOvertime150Hours
                        return (
                          <tr key={emp.id} className="hover:bg-slate-50/60">
                            <td className="py-2.5 px-3 font-semibold text-slate-900">
                              <div>{emp.employeeName}</div>
                              {emp.employeeIdNumber && (
                                <div className="text-[11px] text-slate-400 font-normal" dir="ltr">
                                  {emp.employeeIdNumber}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2">
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                value={row.hourlyRate}
                                onChange={(e) =>
                                  handleEmployeeFieldChange(emp.id, 'hourlyRateOverride', e.target.value)
                                }
                                className="w-16 h-7 rounded border border-slate-200 px-1.5 text-xs tabular-nums"
                              />
                            </td>
                            <td className="py-2.5 px-2">
                              <input
                                type="number"
                                min={0}
                                step="0.25"
                                value={row.creditPoints}
                                onChange={(e) =>
                                  handleEmployeeFieldChange(emp.id, 'creditPointsOverride', e.target.value)
                                }
                                className="w-14 h-7 rounded border border-slate-200 px-1.5 text-xs tabular-nums"
                              />
                            </td>
                            <td className="py-2.5 px-2">{fmtNum(r.hours.dayRegularHours)}</td>
                            <td className="py-2.5 px-2">{fmtNum(r.hours.nightRegularHours)}</td>
                            <td className="py-2.5 px-2">{fmtNum(ot125)}</td>
                            <td className="py-2.5 px-2">{fmtNum(ot150)}</td>
                            <td className="py-2.5 px-2">{fmtNum(r.hours.shabbatHours)}</td>
                            <td className="py-2.5 px-2 font-semibold">{fmtCurrency(r.totals.grossSalary)}</td>
                            <td className="py-2.5 px-2 text-red-700">{fmtCurrency(r.incomeTax.finalIncomeTax)}</td>
                            <td className="py-2.5 px-2 text-red-700">{fmtCurrency(r.nationalInsurance.employeeTotal)}</td>
                            <td className="py-2.5 px-2 text-slate-700">{fmtCurrency(r.pensionAndFunds.employeePension)}</td>
                            <td className="py-2.5 px-2 font-bold text-teal-700">{fmtCurrency(r.totals.netSalary)}</td>
                            <td className="py-2.5 px-3 font-semibold text-slate-900">{fmtCurrency(r.totals.totalEmployerCost)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* פירוט משמרות יומי */}
              {showShiftsDetail && (
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">
                    פירוט משמרות שזוהו לפי חוק שעות עבודה ומנוחה
                  </div>
                  <div className="overflow-x-auto max-h-96">
                    <table className="w-full text-xs text-right">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">עובד</th>
                          <th className="py-2.5 px-2 font-semibold">תאריך</th>
                          <th className="py-2.5 px-2 font-semibold">כניסה–יציאה</th>
                          <th className="py-2.5 px-2 font-semibold">הפסקה</th>
                          <th className="py-2.5 px-2 font-semibold">סיווג</th>
                          <th className="py-2.5 px-2 font-semibold">נטו</th>
                          <th className="py-2.5 px-2 font-semibold">רגילות</th>
                          <th className="py-2.5 px-2 font-semibold">125%</th>
                          <th className="py-2.5 px-2 font-semibold">150%</th>
                          <th className="py-2.5 px-2 font-semibold">שבת</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {parsedEmployees.flatMap((emp) =>
                          emp.shifts.map((s, idx) => (
                            <tr key={`${emp.id}-${idx}`}>
                              <td className="py-2 px-3 font-semibold">{emp.employeeName}</td>
                              <td className="py-2 px-2">{s.date}</td>
                              <td className="py-2 px-2" dir="ltr">
                                {s.startTime} - {s.endTime}
                              </td>
                              <td className="py-2 px-2">{s.breakMinutes ?? 0} דק׳</td>
                              <td className="py-2 px-2">
                                {s.breakdown.shabbatHours > 0
                                  ? 'שבת/חג (150%)'
                                  : s.isNightShift
                                    ? 'לילה (תקן 7 ש׳)'
                                    : `יום (תקן ${s.regularThreshold} ש׳)`}
                              </td>
                              <td className="py-2 px-2 font-semibold">{fmtNum(s.netHours)}</td>
                              <td className="py-2 px-2">
                                {fmtNum(s.breakdown.dayRegularHours + s.breakdown.nightRegularHours)}
                              </td>
                              <td className="py-2 px-2">
                                {fmtNum(s.breakdown.dayOvertime125Hours + s.breakdown.nightOvertime125Hours)}
                              </td>
                              <td className="py-2 px-2">
                                {fmtNum(s.breakdown.dayOvertime150Hours + s.breakdown.nightOvertime150Hours)}
                              </td>
                              <td className="py-2 px-2">{fmtNum(s.breakdown.shabbatHours)}</td>
                            </tr>
                          )),
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* טאב 3: טופס 101 וכרטיסי עובדים */}
      {activeTab === 'employees101' && (
        <AdminEmployees101Panel onSelectForCalculator={handleSelectEmployeeFrom101} />
      )}

      {/* טאב 4: חוקי המדינה 2026 */}
      {activeTab === 'laws' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900">
              חוק שעות עבודה ומנוחה ושכר מינימום (2026)
            </h2>
            <ul className="text-sm text-slate-700 space-y-2 list-disc ps-5">
              <li>
                <strong>שכר מינימום (מ-01.04.2026):</strong> 6,443.85 ₪ לחודש | 35.40 ₪ לשעה (לפי 182 שעות חודשיות).
              </li>
              <li>
                <strong>שעות נוספות יום:</strong> 2 השעות הראשונות מעבר לתקן היומי משולמות ב-125%, ומהשעה השלישית ואילך ב-150%.
              </li>
              <li>
                <strong>עבודת לילה (סעיף 2 לחוק):</strong> משמרת שבה לפחות שעתיים בין 22:00 ל-06:00. יום העבודה הרגיל מתקצר ל-<strong>7 שעות</strong>. השעה ה-8 וה-9 הן 125% לילה, ומהשעה ה-10 ואילך 150% לילה.
              </li>
              <li>
                <strong>תוספת לילה:</strong> החוק אינו מחייב תוספת אחוזית מעבר לקיצור ל-7 שעות, אך ניתן להפעיל תוספת אחוזית (למשל +20% / +25%) בהתאם להסכם העבודה.
              </li>
              <li>
                <strong>שבת וחג:</strong> 150% מהשעה הראשונה. יום שישי (ערב שבת): תקן יום רגיל של 7 שעות.
              </li>
            </ul>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900">
              מדרגות מס הכנסה וביטוח לאומי (שנת 2026)
            </h2>
            <div className="text-sm text-slate-700 space-y-3">
              <div>
                <div className="font-semibold text-slate-900 mb-1">מס הכנסה חודשי 2026 (שווי נקודת זיכוי: 242 ₪):</div>
                <div className="grid grid-cols-2 gap-1.5 text-xs tabular-nums bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <span>עד 7,010 ₪</span><span className="font-semibold">10%</span>
                  <span>7,010 – 10,060 ₪</span><span className="font-semibold">14%</span>
                  <span>10,060 – 19,000 ₪</span><span className="font-semibold">20%</span>
                  <span>19,000 – 25,100 ₪</span><span className="font-semibold">31%</span>
                  <span>25,100 – 46,690 ₪</span><span className="font-semibold">35%</span>
                  <span>46,690 – 60,130 ₪</span><span className="font-semibold">47%</span>
                  <span>מעל 60,130 ₪ (כולל יסף 3%)</span><span className="font-semibold">50%</span>
                </div>
              </div>

              <div>
                <div className="font-semibold text-slate-900 mb-1">ביטוח לאומי ומס בריאות 2026 (תקרה: 51,910 ₪):</div>
                <div className="grid grid-cols-2 gap-1.5 text-xs tabular-nums bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <span>עד 7,703 ₪ (מופחת)</span>
                  <span className="font-semibold">עובד 4.27% (1.04%+3.23%) | מעסיק 4.51%</span>
                  <span>7,703 – 51,910 ₪ (מלא)</span>
                  <span className="font-semibold">עובד 12.17% (7%+5.17%) | מעסיק 7.60%</span>
                </div>
              </div>

              <div className="text-xs text-slate-600">
                <strong>זיכוי פנסיה (סעיף 45א):</strong> 35% מהפרשת העובד לפנסיה, עד תקרת הפקדה חודשית של 679 ₪ (7% מהשכר המזכה).
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Row({
  label,
  value,
  negative = false,
}: {
  label: string
  value: number
  negative?: boolean
}) {
  return (
    <div className="flex items-center justify-between text-xs py-0.5">
      <span className="text-slate-600">{label}</span>
      <span
        className={`tabular-nums font-semibold ${
          negative && value < 0 ? 'text-red-700' : 'text-slate-900'
        }`}
      >
        {fmtCurrency(value)}
      </span>
    </div>
  )
}
