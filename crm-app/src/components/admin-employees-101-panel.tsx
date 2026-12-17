'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import {
  buildForm101SectionsSummary,
  calculateReserveCombatPoints2026,
  createEmptyForm101Data,
  evaluateForm101,
  findBestMatchingTimesheetIndex,
  type CreditPointBreakdownItem,
  type EmployeeSavedTimesheet,
  type Form101Child,
  type Form101Data,
} from '@/lib/form-101'
import {
  calculateEmployeePayroll,
  classifyShiftHours,
  DEFAULT_PAYROLL_SETTINGS,
  sumShiftBreakdowns,
  type PayrollHoursInput,
  type SplitDayNightMode,
  type WorkWeekDays,
} from '@/lib/israeli-payroll'
import {
  generateAccountantExcelBuffer,
  parseTimesheetBuffer,
  type ParsedEmployeeTimesheet,
} from '@/lib/payroll-timesheet-parser'

export interface EmployeeCardRecord {
  id: string
  firstName: string
  lastName: string
  fullName: string
  idNumber?: string | null
  phone?: string | null
  email?: string | null
  birthDate?: string | null
  gender?: string | null
  maritalStatus?: string | null
  address?: string | null
  city?: string | null
  healthFund?: string | null
  isIsraeliResident: boolean
  onboardingStatus: string
  startDate?: string | null
  jobTitle?: string | null
  department?: string | null
  workSite?: string | null
  hourlyRate: number
  nightBonusMode: string
  nightBonusValue: number
  bankName?: string | null
  bankBranch?: string | null
  bankAccount?: string | null
  onboardingNotes?: string | null
  form101Year: number
  form101Status: string
  form101FileName?: string | null
  form101Data?: Form101Data | null
  creditPoints: number
  creditPointsBreakdown?: CreditPointBreakdownItem[] | null
  missingFields?: string[] | null
  updatedAt: string
}

const ONBOARDING_LABELS: Record<string, { label: string; cls: string }> = {
  ONBOARDING: { label: 'בתהליך קליטה', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  ACTIVE: { label: 'נקלט ופעיל', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  INACTIVE: { label: 'לא פעיל', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
}

const FORM101_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  COMPLETE: { label: '101 מלא', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  NEEDS_COMPLETION: { label: 'חסר להשלמה', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  MISSING: { label: 'ללא 101', cls: 'bg-red-50 text-red-700 border-red-200' },
}

const SECTION_STATUS_STYLES: Record<string, { badge: string; label: string }> = {
  filled: { badge: 'bg-emerald-50 text-emerald-800 border-emerald-200', label: 'נקרא' },
  attention: { badge: 'bg-amber-50 text-amber-800 border-amber-200', label: 'לבדיקה' },
  empty: { badge: 'bg-slate-100 text-slate-500 border-slate-200', label: 'ללא סימון' },
}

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

function formatHebrewMonth(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym)
  if (!m) return ym
  const d = new Date(Number(m[1]), Number(m[2]) - 1, 1)
  return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' }).format(d)
}

function currentMonthKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function inferMonthFromTimesheet(emp: ParsedEmployeeTimesheet): string {
  for (const s of emp.shifts) {
    const m = /^(\d{4}-\d{2})-\d{2}$/.exec(s.date || '')
    if (m) return m[1]
  }
  return currentMonthKey()
}

function totalHoursFromInput(h: PayrollHoursInput): number {
  return (
    (h.dayRegularHours || 0) +
    (h.dayOvertime125Hours || 0) +
    (h.dayOvertime150Hours || 0) +
    (h.nightRegularHours || 0) +
    (h.nightOvertime125Hours || 0) +
    (h.nightOvertime150Hours || 0) +
    (h.shabbatHours || 0)
  )
}

function downloadExcelBlob(data: BlobPart, filename: string) {
  const blob = new Blob([data], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export function AdminEmployees101Panel({
  onSelectForCalculator,
}: {
  onSelectForCalculator: (emp: EmployeeCardRecord, uploadedHours?: PayrollHoursInput) => void
}) {
  const [employees, setEmployees] = useState<EmployeeCardRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const [uploading101, setUploading101] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const file101Ref = useRef<HTMLInputElement | null>(null)
  const timesheetFileRef = useRef<HTMLInputElement | null>(null)
  const pendingQuickTimesheetEmpRef = useRef<EmployeeCardRecord | null>(null)

  // מצב כרטיס העובד הפעיל
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form101, setForm101] = useState<Form101Data>(() => createEmptyForm101Data())
  const [form101FileName, setForm101FileName] = useState<string>('')
  const [showSectionSchema, setShowSectionSchema] = useState(true)
  const [showEditFields, setShowEditFields] = useState(false)

  // מצב העלאת דוח שעות בתוך כרטיס העובד
  const [uploadingTimesheet, setUploadingTimesheet] = useState(false)
  const [timesheetMessage, setTimesheetMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [selectedTimesheetMonth, setSelectedTimesheetMonth] = useState<string>('')
  const [showCardShiftsDetail, setShowCardShiftsDetail] = useState(false)
  const [multiFileCandidates, setMultiFileCandidates] = useState<{
    fileName: string
    workWeekDays: WorkWeekDays
    splitMode: SplitDayNightMode
    list: ParsedEmployeeTimesheet[]
  } | null>(null)

  const [onboarding, setOnboarding] = useState({
    onboardingStatus: 'ONBOARDING',
    jobTitle: '',
    department: '',
    workSite: 'נמל אשדוד',
    hourlyRate: 48,
    nightBonusMode: 'amount' as 'amount' | 'percent',
    nightBonusValue: 2,
    bankName: '',
    bankBranch: '',
    bankAccount: '',
    onboardingNotes: '',
  })

  const evaluation = useMemo(() => evaluateForm101(form101), [form101])
  const sectionsSummary = useMemo(() => buildForm101SectionsSummary(form101), [form101])

  const savedTimesheetsMap = useMemo(
    () => form101.timesheets || {},
    [form101.timesheets],
  )
  const sortedTimesheetMonths = useMemo(
    () => Object.keys(savedTimesheetsMap).sort((a, b) => b.localeCompare(a)),
    [savedTimesheetsMap],
  )
  const activeTimesheetKey =
    selectedTimesheetMonth && savedTimesheetsMap[selectedTimesheetMonth]
      ? selectedTimesheetMonth
      : sortedTimesheetMonths[0] || ''
  const activeTimesheet: EmployeeSavedTimesheet | null = activeTimesheetKey
    ? savedTimesheetsMap[activeTimesheetKey] || null
    : null

  const activeCardPayroll = useMemo(() => {
    if (!activeTimesheet) return null
    return calculateEmployeePayroll(activeTimesheet.hours, {
      ...DEFAULT_PAYROLL_SETTINGS,
      hourlyRate: onboarding.hourlyRate || 48,
      creditPoints: evaluation.totalCreditPoints,
      nightBonusMode: onboarding.nightBonusMode,
      nightBonusFixedAmount: onboarding.nightBonusMode === 'amount' ? onboarding.nightBonusValue : 0,
      nightBonusPercent: onboarding.nightBonusMode === 'percent' ? onboarding.nightBonusValue : 0,
      applyNightBonusToOvertime: true,
      includeIncomeTax: true,
      includeNationalInsurance: true,
      includePension: true,
    })
  }, [activeTimesheet, onboarding, evaluation.totalCreditPoints])

  const loadEmployees = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/employees', { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'שגיאה בטעינת כרטיסי עובדים')
      setEmployees(data.employees || [])
      return (data.employees || []) as EmployeeCardRecord[]
    } catch (e: any) {
      setError(e?.message || 'שגיאה בטעינת כרטיסי עובדים')
      return []
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadEmployees()
  }, [loadEmployees])

  const resetToNewEmployee = () => {
    setEditingId(null)
    setForm101(createEmptyForm101Data())
    setForm101FileName('')
    setSelectedTimesheetMonth('')
    setMultiFileCandidates(null)
    setTimesheetMessage(null)
    setShowEditFields(true)
    setOnboarding({
      onboardingStatus: 'ONBOARDING',
      jobTitle: '',
      department: '',
      workSite: 'נמל אשדוד',
      hourlyRate: 48,
      nightBonusMode: 'amount',
      nightBonusValue: 2,
      bankName: '',
      bankBranch: '',
      bankAccount: '',
      onboardingNotes: '',
    })
  }

  const openEmployeeForEdit = useCallback((emp: EmployeeCardRecord) => {
    setEditingId(emp.id)
    const emptyBase = createEmptyForm101Data()
    const base: Form101Data = emp.form101Data
      ? {
          ...emptyBase,
          ...emp.form101Data,
          section8: {
            ...emptyBase.section8,
            ...(emp.form101Data.section8 || {}),
          },
          section9: {
            ...emptyBase.section9,
            ...(emp.form101Data.section9 || {}),
          },
        }
      : {
          ...emptyBase,
          firstName: emp.firstName,
          lastName: emp.lastName,
          idNumber: emp.idNumber || '',
          phone: emp.phone || '',
          email: emp.email || '',
          birthDate: emp.birthDate || '',
          gender: (emp.gender as any) || 'male',
          maritalStatus: (emp.maritalStatus as any) || 'single',
          address: emp.address || '',
          city: emp.city || '',
          healthFund: emp.healthFund || '',
          isIsraeliResident: emp.isIsraeliResident,
          startDate: emp.startDate || '',
        }
    setForm101(base)
    setForm101FileName(emp.form101FileName || '')
    const months = Object.keys(base.timesheets || {}).sort((a, b) => b.localeCompare(a))
    setSelectedTimesheetMonth(months[0] || '')
    setMultiFileCandidates(null)
    setTimesheetMessage(null)
    setShowEditFields(false)
    setOnboarding({
      onboardingStatus: emp.onboardingStatus || 'ONBOARDING',
      jobTitle: emp.jobTitle || '',
      department: emp.department || '',
      workSite: emp.workSite || 'נמל אשדוד',
      hourlyRate: emp.hourlyRate || 48,
      nightBonusMode: emp.nightBonusMode === 'percent' ? 'percent' : 'amount',
      nightBonusValue: emp.nightBonusValue ?? 2,
      bankName: emp.bankName || '',
      bankBranch: emp.bankBranch || '',
      bankAccount: emp.bankAccount || '',
      onboardingNotes: emp.onboardingNotes || '',
    })
  }, [])

  const saveEmployeeCard = async (
    targetForm101: Form101Data = form101,
    targetFileName: string = form101FileName,
    explicitId: string | null = editingId,
    silentStatus = false,
  ): Promise<EmployeeCardRecord | null> => {
    const fullName = [targetForm101.firstName, targetForm101.lastName].filter(Boolean).join(' ').trim()
    if (!fullName) {
      setStatusMessage({ text: 'יש להזין שם פרטי או שם משפחה לפני שמירה.', ok: false })
      return null
    }
    setSaving(true)
    if (!silentStatus) setStatusMessage(null)
    try {
      const payload = {
        firstName: targetForm101.firstName,
        lastName: targetForm101.lastName,
        fullName,
        idNumber: targetForm101.idNumber,
        phone: targetForm101.phone,
        email: targetForm101.email,
        birthDate: targetForm101.birthDate,
        gender: targetForm101.gender,
        maritalStatus: targetForm101.maritalStatus,
        address: targetForm101.address,
        city: targetForm101.city,
        healthFund: targetForm101.healthFund,
        isIsraeliResident: targetForm101.isIsraeliResident,
        startDate: targetForm101.startDate,
        ...onboarding,
        form101Data: targetForm101,
        form101FileName: targetFileName,
      }

      const url = explicitId ? `/api/admin/employees/${explicitId}` : '/api/admin/employees'
      const method = explicitId ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'שגיאה בשמירת כרטיס העובד')

      setEditingId(data.employee.id)
      await loadEmployees()
      if (!silentStatus) {
        setStatusMessage({
          text: explicitId
            ? `כרטיס העובד של ${data.employee.fullName} עודכן בהצלחה.`
            : `נפתח כרטיס עובד חדש עבור ${data.employee.fullName} (${data.employee.creditPoints} נק׳ זיכוי).`,
          ok: true,
        })
      }
      return data.employee as EmployeeCardRecord
    } catch (e: any) {
      setStatusMessage({ text: e?.message || 'שגיאה בשמירת כרטיס העובד', ok: false })
      return null
    } finally {
      setSaving(false)
    }
  }

  /**
   * העלאת קובץ (או מספר קבצים) של טופס 101 ← פתיחת כרטיס עובד אוטומטית מיידית
   */
  const handleUpload101Files = async (fileList: FileList | File[] | null | undefined) => {
    if (!fileList || fileList.length === 0) return
    const files = Array.from(fileList)
    setUploading101(true)
    setStatusMessage(null)
    setTimesheetMessage(null)

    let lastCreatedEmployee: EmployeeCardRecord | null = null
    let successCount = 0
    const errors: string[] = []

    try {
      for (const file of files) {
        const fd = new FormData()
        fd.append('file', file)
        fd.append('autoCreateCard', 'true')
        fd.append('hourlyRate', String(onboarding.hourlyRate || 48))
        fd.append('workSite', onboarding.workSite || 'נמל אשדוד')

        const res = await fetch('/api/admin/payroll/parse-101', {
          method: 'POST',
          body: fd,
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          errors.push(`${file.name}: ${data.error || 'שגיאה בפענוח'}`)
          continue
        }

        successCount += 1
        if (data.employee) {
          lastCreatedEmployee = data.employee as EmployeeCardRecord
        } else if (data.form101Data) {
          const saved = await saveEmployeeCard(
            data.form101Data,
            data.fileName || file.name,
            null,
            true,
          )
          if (saved) lastCreatedEmployee = saved
        }
      }

      await loadEmployees()

      if (lastCreatedEmployee) {
        openEmployeeForEdit(lastCreatedEmployee)
        setShowSectionSchema(true)
        setShowEditFields(false)
        const msgPrefix =
          files.length > 1
            ? `נקלטו ונפתחו ${successCount} כרטיסי עובדים מטופס 101! מוצג כעת הכרטיס של ${lastCreatedEmployee.fullName}`
            : `נפתח כרטיס עובד אוטומטית עבור ${lastCreatedEmployee.fullName} (${lastCreatedEmployee.creditPoints} נקודות זיכוי לפי חוק 2026)`
        setStatusMessage({
          text: `${msgPrefix} — ניתן כעת להעלות את דוח השעות שלו ישירות בכרטיס למטה.${errors.length ? ` (שגיאות: ${errors.join(' | ')})` : ''}`,
          ok: errors.length === 0,
        })
      } else if (errors.length > 0) {
        setStatusMessage({ text: errors.join(' | '), ok: false })
      }
    } catch (e: any) {
      setStatusMessage({ text: e?.message || 'שגיאה בקריאת טופס 101', ok: false })
    } finally {
      setUploading101(false)
    }
  }

  /**
   * שיוך ושמירת דוח שעות של עובד בתוך הכרטיס שלו
   */
  const attachParsedTimesheetToCard = async (
    parsedEmp: ParsedEmployeeTimesheet,
    fileName: string,
    weekDays: WorkWeekDays,
    mode: SplitDayNightMode,
    targetCard?: EmployeeCardRecord | null,
  ) => {
    const monthKey = inferMonthFromTimesheet(parsedEmp)
    const entry: EmployeeSavedTimesheet = {
      month: monthKey,
      fileName,
      uploadedAt: new Date().toISOString(),
      matchedEmployeeName: parsedEmp.employeeName,
      matchedEmployeeNumber: parsedEmp.employeeIdNumber,
      workWeekDays: weekDays,
      splitMode: mode,
      hours: parsedEmp.hours,
      shifts: parsedEmp.shifts,
    }

    const baseForm = targetCard?.form101Data
      ? { ...createEmptyForm101Data(), ...targetCard.form101Data }
      : form101

    const nextForm: Form101Data = {
      ...baseForm,
      timesheets: {
        ...(baseForm.timesheets || {}),
        [monthKey]: entry,
      },
    }

    setForm101(nextForm)
    setSelectedTimesheetMonth(monthKey)

    const targetId = targetCard?.id || editingId
    const saved = await saveEmployeeCard(
      nextForm,
      targetCard?.form101FileName || form101FileName,
      targetId,
      true,
    )
    const totalHrs = fmtNum(totalHoursFromInput(entry.hours))
    setTimesheetMessage({
      text: `דוח השעות (${formatHebrewMonth(monthKey)}) של ${parsedEmp.employeeName} נקלט ונשמר בכרטיס העובד: ${entry.shifts.length} משמרות · ${totalHrs} שעות סה״כ.`,
      ok: true,
    })
    if (saved && targetCard && targetCard.id !== editingId) {
      openEmployeeForEdit(saved)
      setSelectedTimesheetMonth(monthKey)
    }
  }

  const handleUploadEmployeeTimesheet = async (
    file: File | null | undefined,
    explicitEmp?: EmployeeCardRecord | null,
  ) => {
    if (!file) return
    const targetEmp = explicitEmp || employees.find((e) => e.id === editingId) || null
    const siteHint = (targetEmp?.workSite || onboarding.workSite || '').toLowerCase()
    const defaultWeekDays: WorkWeekDays =
      activeTimesheet?.workWeekDays ||
      (siteHint.includes('נמל') || siteHint.includes('קצאא') ? 6 : 5)
    const defaultSplitMode: SplitDayNightMode = activeTimesheet?.splitMode || 'split_22_06'

    setUploadingTimesheet(true)
    setTimesheetMessage(null)
    setMultiFileCandidates(null)

    try {
      let parsedList: ParsedEmployeeTimesheet[] = []
      const isPdf =
        file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')

      if (isPdf) {
        const fd = new FormData()
        fd.append('file', file)
        fd.append('workWeekDays', String(defaultWeekDays))
        fd.append('splitMode', defaultSplitMode)
        const res = await fetch('/api/admin/payroll/parse-pdf', {
          method: 'POST',
          body: fd,
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'שגיאה בפענוח קובץ ה-PDF של דוח השעות')
        parsedList = data.employees || []
      } else {
        const buf = await file.arrayBuffer()
        const parsed = parseTimesheetBuffer(buf, defaultWeekDays, defaultSplitMode)
        parsedList = parsed.employees
      }

      if (parsedList.length === 0) {
        throw new Error('לא זוהו שורות נוכחות/שעות בקובץ שהועלה. ודאו שזהו דוח נוכחות ב-PDF, Excel או CSV.')
      }

      // אם טרם נשמר כרטיס עובד אבל מולא שם ב-101, נשמור תחילה את הכרטיס
      let ensuredEmp = targetEmp
      if (!ensuredEmp && !editingId && (form101.firstName || form101.lastName)) {
        ensuredEmp = await saveEmployeeCard(form101, form101FileName, null, true)
      }

      const bestIdx = findBestMatchingTimesheetIndex(parsedList, {
        firstName: ensuredEmp?.firstName || form101.firstName,
        lastName: ensuredEmp?.lastName || form101.lastName,
        fullName: ensuredEmp?.fullName,
        idNumber: ensuredEmp?.idNumber || form101.idNumber,
      })

      const chosen = parsedList[Math.max(0, bestIdx)]
      if (parsedList.length > 1) {
        setMultiFileCandidates({
          fileName: file.name,
          workWeekDays: defaultWeekDays,
          splitMode: defaultSplitMode,
          list: parsedList,
        })
      }

      await attachParsedTimesheetToCard(
        chosen,
        file.name,
        defaultWeekDays,
        defaultSplitMode,
        ensuredEmp,
      )
    } catch (err: any) {
      setTimesheetMessage({
        text: err?.message || 'שגיאה בקריאת דוח השעות.',
        ok: false,
      })
    } finally {
      setUploadingTimesheet(false)
      pendingQuickTimesheetEmpRef.current = null
    }
  }

  const handleReclassifyCardTimesheet = async (
    nextWeekDays: WorkWeekDays,
    nextSplitMode: SplitDayNightMode,
  ) => {
    if (!activeTimesheet || !activeTimesheetKey) return
    if (activeTimesheet.shifts.length === 0) return

    const reclassifiedShifts = activeTimesheet.shifts.map((s) =>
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
    const updatedEntry: EmployeeSavedTimesheet = {
      ...activeTimesheet,
      workWeekDays: nextWeekDays,
      splitMode: nextSplitMode,
      shifts: reclassifiedShifts,
      hours: sumShiftBreakdowns(reclassifiedShifts),
    }

    const nextForm: Form101Data = {
      ...form101,
      timesheets: {
        ...(form101.timesheets || {}),
        [activeTimesheetKey]: updatedEntry,
      },
    }
    setForm101(nextForm)
    if (editingId) {
      await saveEmployeeCard(nextForm, form101FileName, editingId, true)
    }
  }

  const handleExportEmployeeAccountantExcel = () => {
    if (!activeTimesheet || !activeCardPayroll) return
    const fullName =
      [form101.firstName, form101.lastName].filter(Boolean).join(' ').trim() || 'עובד'
    const buf = generateAccountantExcelBuffer(
      [
        {
          employeeName: fullName,
          employeeIdNumber: form101.idNumber || '',
          hourlyRate: onboarding.hourlyRate || 48,
          creditPoints: evaluation.totalCreditPoints,
          result: activeCardPayroll,
          shiftsCount: activeTimesheet.shifts.length,
        },
      ],
      {
        ...DEFAULT_PAYROLL_SETTINGS,
        hourlyRate: onboarding.hourlyRate || 48,
        creditPoints: evaluation.totalCreditPoints,
        nightBonusMode: onboarding.nightBonusMode,
        nightBonusFixedAmount:
          onboarding.nightBonusMode === 'amount' ? onboarding.nightBonusValue : 0,
        nightBonusPercent:
          onboarding.nightBonusMode === 'percent' ? onboarding.nightBonusValue : 0,
      },
      activeTimesheet.shifts,
      formatHebrewMonth(activeTimesheet.month),
    )
    const safeName = fullName.replace(/\s+/g, '-')
    downloadExcelBlob(
      buf as unknown as BlobPart,
      `תלוש-ודוח-רוח-${safeName}-${activeTimesheet.month}.xlsx`,
    )
  }

  const handleDeleteEmployee = async (emp: EmployeeCardRecord) => {
    if (!confirm(`למחוק את כרטיס העובד של ${emp.fullName}?`)) return
    try {
      const res = await fetch(`/api/admin/employees/${emp.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('שגיאה במחיקת הכרטיס')
      if (editingId === emp.id) resetToNewEmployee()
      await loadEmployees()
    } catch (e: any) {
      setStatusMessage({ text: e?.message || 'שגיאה במחיקה', ok: false })
    }
  }

  const addChild = () => {
    setForm101((prev) => ({
      ...prev,
      children: [
        ...prev.children,
        {
          name: '',
          idNumber: '',
          birthDate: '',
          inCustody: true,
          receivesChildAllowance: prev.gender === 'female',
        },
      ],
    }))
  }

  const updateChild = (idx: number, patch: Partial<Form101Child>) => {
    setForm101((prev) => ({
      ...prev,
      children: prev.children.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }))
  }

  const removeChild = (idx: number) => {
    setForm101((prev) => ({
      ...prev,
      children: prev.children.filter((_, i) => i !== idx),
    }))
  }

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return employees
    return employees.filter(
      (e) =>
        e.fullName.toLowerCase().includes(q) ||
        (e.idNumber || '').includes(q) ||
        (e.phone || '').includes(q) ||
        (e.city || '').toLowerCase().includes(q) ||
        (e.workSite || '').toLowerCase().includes(q),
    )
  }, [employees, search])

  const currentEmployeeRecord = useMemo(
    () => employees.find((e) => e.id === editingId) || null,
    [employees, editingId],
  )

  const displayFullName =
    [form101.firstName, form101.lastName].filter(Boolean).join(' ').trim() ||
    currentEmployeeRecord?.fullName ||
    ''

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* קלט נסתר להעלאת דוח שעות לעובד */}
      <input
        ref={timesheetFileRef}
        type="file"
        accept=".pdf,.xlsx,.xls,.csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          const quickEmp = pendingQuickTimesheetEmpRef.current
          void handleUploadEmployeeTimesheet(f, quickEmp)
        }}
      />

      {/* עמודה ראשית (ימין): העלאת 101 + כרטיס העובד הפעיל + העלאת דוח שעות שלו */}
      <div className="xl:col-span-7 space-y-5">
        {/* בלוק העלאת טופס 101 */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                העלאת טופס 101 — פתיחת כרטיס עובד אוטומטית לפי חוקי מדינת ישראל
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                העלו קובץ טופס 101 (או מספר טפסים יחד) — המערכת קוראת את כל סקציות הדף (א׳–י׳ + נספחים), מחשבת נקודות זיכוי 2026 ופותחת מיד כרטיס עובד מוכן להעלאת דוח שעות.
              </p>
            </div>
            <button
              type="button"
              onClick={resetToNewEmployee}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>כרטיס חדש ידני</span>
            </button>
          </div>

          <input
            ref={file101Ref}
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => handleUpload101Files(e.target.files)}
          />
          <div
            onClick={() => {
              if (file101Ref.current) {
                file101Ref.current.value = ''
                file101Ref.current.click()
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void handleUpload101Files(e.dataTransfer.files)
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') file101Ref.current?.click()
            }}
            className="border-2 border-dashed border-teal-300 bg-teal-50/40 hover:bg-teal-50/80 rounded-2xl p-5 text-center cursor-pointer transition-colors"
          >
            {uploading101 ? (
              <RefreshCw className="h-7 w-7 text-teal-700 mx-auto mb-1.5 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-7 w-7 text-teal-700 mx-auto mb-1.5" aria-hidden="true" />
            )}
            <div className="text-sm font-semibold text-slate-900">
              {uploading101
                ? 'קורא את סקציות טופס 101 ופותח כרטיס עובד...'
                : form101FileName
                  ? `טופס פעיל: ${form101FileName} (לחצו או גררו להעלאת טופס 101 נוסף)`
                  : 'לחצו או גררו לכאן קובץ טופס 101 (PDF / תמונה — ניתן גם מספר קבצים יחד)'}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              זיהוי מדויק של כל הסעיפים: א׳ מעסיק · ב׳ עובד · ג׳ ילדים · ד׳–ה׳ הכנסות · ו׳ בן/בת זוג · ח׳ סעיפים 1–16 (חייל משוחרר, עולה חדש, מילואים לוחם, יישוב מזכה) · ט׳ תיאום מס · י׳ חתימה ונספחים
            </div>
          </div>

          {statusMessage && (
            <div
              className={`text-xs px-3.5 py-2.5 rounded-xl border flex items-center gap-2 ${
                statusMessage.ok
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {statusMessage.ok ? (
                <CheckCircle2 className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}
        </div>

        {/* כרטיס העובד הפעיל */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-5">
          {/* כותרת כרטיס העובד */}
          <div className="flex items-start justify-between gap-3 flex-wrap border-b border-slate-100 pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold">
                  {(form101.firstName?.[0] || '') + (form101.lastName?.[0] || '') || '101'}
                </span>
                <h3 className="text-lg font-semibold text-slate-900">
                  {displayFullName ? `כרטיס עובד: ${displayFullName}` : 'פתיחת כרטיס עובד חדש'}
                </h3>
                {editingId && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    כרטיס פעיל ושמור
                  </span>
                )}
              </div>
              {displayFullName && (
                <div className="text-xs text-slate-600 flex items-center gap-2 flex-wrap tabular-nums">
                  {form101.idNumber && <span dir="ltr">ת.ז {form101.idNumber}</span>}
                  {form101.phone && (
                    <>
                      <span>·</span>
                      <span dir="ltr">{form101.phone}</span>
                    </>
                  )}
                  {form101.address && (
                    <>
                      <span>·</span>
                      <span>{form101.address}</span>
                    </>
                  )}
                  {form101.healthFund && (
                    <>
                      <span>·</span>
                      <span>קופ״ח {form101.healthFund}</span>
                    </>
                  )}
                </div>
              )}
              {Array.isArray(form101.attachedDocuments) && form101.attachedDocuments.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  {form101.attachedDocuments.map((doc, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200"
                    >
                      נספח: {doc}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {currentEmployeeRecord && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectForCalculator(
                      {
                        ...currentEmployeeRecord,
                        hourlyRate: onboarding.hourlyRate,
                        creditPoints: evaluation.totalCreditPoints,
                      },
                      activeTimesheet?.hours,
                    )
                  }
                  className="px-3.5 py-2 rounded-xl border border-teal-200 bg-teal-50 text-teal-900 text-xs font-semibold hover:bg-teal-100 flex items-center gap-1.5 transition-colors"
                >
                  <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>פתח במחשבון השכר המלא</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void saveEmployeeCard()}
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
              >
                {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>{editingId ? 'שמור עדכון כרטיס' : 'פתח ושמור כרטיס עובד'}</span>
              </button>
            </div>
          </div>

          {/* סרגל מדדי כרטיס העובד */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-[11px] text-slate-500">נקודות זיכוי 2026</div>
              <div className="text-xl font-semibold text-teal-800 tabular-nums mt-0.5">
                {evaluation.totalCreditPoints}
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                {evaluation.monthlyTaxCreditValueNis.toLocaleString('he-IL')} ₪/חודש
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-[11px] text-slate-500">תעריף שעתי בכרטיס</div>
              <div className="flex items-center gap-1 mt-0.5">
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={onboarding.hourlyRate}
                  onChange={(e) =>
                    setOnboarding((p) => ({
                      ...p,
                      hourlyRate: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-20 h-7 rounded-lg border border-slate-200 bg-white px-2 text-sm font-semibold text-slate-900 tabular-nums"
                />
                <span className="text-xs text-slate-600">₪/ש׳</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                {onboarding.workSite || 'אתר עבודה'}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-[11px] text-slate-500">שעות בדוח הפעיל</div>
              <div className="text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {activeTimesheet ? fmtNum(totalHoursFromInput(activeTimesheet.hours)) : '—'}
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                {activeTimesheet
                  ? `${activeTimesheet.shifts.length} משמרות · ${formatHebrewMonth(activeTimesheet.month)}`
                  : 'טרם הועלה דוח שעות'}
              </div>
            </div>
            <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3">
              <div className="text-[11px] text-teal-800">נטו לתשלום (לפי 101 + דוח)</div>
              <div className="text-xl font-semibold text-teal-900 tabular-nums mt-0.5">
                {activeCardPayroll ? fmtCurrency(activeCardPayroll.totals.netSalary) : '—'}
              </div>
              <div className="text-[11px] text-teal-800 tabular-nums">
                {activeCardPayroll
                  ? `ברוטו ${fmtCurrency(activeCardPayroll.totals.grossSalary)}`
                  : 'העלו דוח שעות לחישוב'}
              </div>
            </div>
          </div>

          {/* ===== אזור דוח שעות ושכר בתוך כרטיס העובד ===== */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    דוח שעות וחישוב שכר של {displayFullName || 'העובד'}
                  </h4>
                  <p className="text-xs text-slate-500">
                    העלו דוח נוכחות של העובד (PDF נמל אשדוד / קצא״א / שעון נוכחות או Excel/CSV) — הדוח נשמר בכרטיס העובד ומחושב אוטומטית עם נקודות הזיכוי שלו מטופס 101.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  pendingQuickTimesheetEmpRef.current = currentEmployeeRecord
                  if (timesheetFileRef.current) {
                    timesheetFileRef.current.value = ''
                    timesheetFileRef.current.click()
                  }
                }}
                disabled={uploadingTimesheet}
                className="px-3.5 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
              >
                {uploadingTimesheet ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{uploadingTimesheet ? 'מפענח דוח שעות...' : 'העלה דוח שעות לעובד (PDF / Excel)'}</span>
              </button>
            </div>

            {/* גרירת קובץ דוח שעות אם עדיין אין דוח */}
            {!activeTimesheet && (
              <div
                onClick={() => {
                  pendingQuickTimesheetEmpRef.current = currentEmployeeRecord
                  if (timesheetFileRef.current) {
                    timesheetFileRef.current.value = ''
                    timesheetFileRef.current.click()
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  void handleUploadEmployeeTimesheet(e.dataTransfer.files?.[0], currentEmployeeRecord)
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') timesheetFileRef.current?.click()
                }}
                className="border border-dashed border-slate-300 bg-white hover:bg-slate-50 rounded-xl p-4 text-center cursor-pointer transition-colors"
              >
                <div className="text-xs font-semibold text-slate-800">
                  גררו לכאן דוח שעות ב-PDF / Excel / CSV של {displayFullName || 'העובד'} או לחצו לבחירה
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  מזהה אוטומטית את העובד גם בדוח מרובה-עובדים (לפי שם או ת.ז) ומפצל שעות 100% / 125% / 150% ולילה
                </div>
              </div>
            )}

            {timesheetMessage && (
              <div
                className={`text-xs px-3 py-2 rounded-xl border flex items-center gap-2 ${
                  timesheetMessage.ok
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-red-50 text-red-700 border-red-200'
                }`}
              >
                {timesheetMessage.ok ? (
                  <CheckCircle2 className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                )}
                <span>{timesheetMessage.text}</span>
              </div>
            )}

            {/* בורר עובדים במקרה שהועלה דוח מרובה עובדים */}
            {multiFileCandidates && multiFileCandidates.list.length > 1 && (
              <div className="bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 flex-wrap text-xs">
                <span className="text-slate-700 font-semibold">
                  בקובץ נמצאו {multiFileCandidates.list.length} עובדים — בחרו עובד לשיוך לכרטיס זה:
                </span>
                <select
                  aria-label="בחירת עובד מתוך דוח השעות"
                  onChange={(e) => {
                    const chosen = multiFileCandidates.list[Number(e.target.value)]
                    if (chosen) {
                      void attachParsedTimesheetToCard(
                        chosen,
                        multiFileCandidates.fileName,
                        multiFileCandidates.workWeekDays,
                        multiFileCandidates.splitMode,
                        currentEmployeeRecord,
                      )
                    }
                  }}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                >
                  {multiFileCandidates.list.map((c, idx) => (
                    <option key={c.id} value={idx}>
                      {c.employeeName} {c.employeeIdNumber ? `(${c.employeeIdNumber})` : ''} — {c.shifts.length} משמרות
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* תצוגת דוח השעות השמור בכרטיס + תלוש שכר משולב */}
            {activeTimesheet && activeCardPayroll && (
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {sortedTimesheetMonths.map((mKey) => (
                      <button
                        key={mKey}
                        type="button"
                        onClick={() => setSelectedTimesheetMonth(mKey)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                          mKey === activeTimesheetKey
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {formatHebrewMonth(mKey)}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <select
                      aria-label="תקן שעות יומי"
                      value={activeTimesheet.workWeekDays}
                      onChange={(e) =>
                        void handleReclassifyCardTimesheet(
                          Number(e.target.value) === 6 ? 6 : 5,
                          activeTimesheet.splitMode,
                        )
                      }
                      className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700"
                    >
                      <option value={6}>תקן 8.0 ש׳ ליום (נמל / 6 ימים)</option>
                      <option value={5}>תקן 8.6 ש׳ ליום (5 ימים)</option>
                    </select>
                    <select
                      aria-label="חישוב שעות לילה"
                      value={activeTimesheet.splitMode}
                      onChange={(e) =>
                        void handleReclassifyCardTimesheet(
                          activeTimesheet.workWeekDays,
                          e.target.value === 'whole_shift_law' ? 'whole_shift_law' : 'split_22_06',
                        )
                      }
                      className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700"
                    >
                      <option value="split_22_06">פיצול לילה 22:00–06:00</option>
                      <option value="whole_shift_law">משמרת לילה מלאה (חוק)</option>
                    </select>
                  </div>
                </div>

                {/* חלוקת שעות */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs tabular-nums">
                  <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-2.5">
                    <div className="text-slate-500">רגילות 100%</div>
                    <div className="font-semibold text-slate-900 text-sm mt-0.5">
                      {fmtNum(
                        activeTimesheet.hours.dayRegularHours +
                          activeTimesheet.hours.nightRegularHours,
                      )}{' '}
                      ש׳
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-2.5">
                    <div className="text-slate-500">נוספות 125%</div>
                    <div className="font-semibold text-slate-900 text-sm mt-0.5">
                      {fmtNum(
                        activeTimesheet.hours.dayOvertime125Hours +
                          activeTimesheet.hours.nightOvertime125Hours,
                      )}{' '}
                      ש׳
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-2.5">
                    <div className="text-slate-500">נוספות 150%</div>
                    <div className="font-semibold text-slate-900 text-sm mt-0.5">
                      {fmtNum(
                        activeTimesheet.hours.dayOvertime150Hours +
                          activeTimesheet.hours.nightOvertime150Hours,
                      )}{' '}
                      ש׳
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-2.5">
                    <div className="text-slate-500">מתוכן לילה</div>
                    <div className="font-semibold text-slate-900 text-sm mt-0.5">
                      {fmtNum(
                        activeTimesheet.hours.nightRegularHours +
                          activeTimesheet.hours.nightOvertime125Hours +
                          activeTimesheet.hours.nightOvertime150Hours,
                      )}{' '}
                      ש׳
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-2.5">
                    <div className="text-slate-500">שבת / חג 150%</div>
                    <div className="font-semibold text-slate-900 text-sm mt-0.5">
                      {fmtNum(activeTimesheet.hours.shabbatHours)} ש׳
                    </div>
                  </div>
                </div>

                {/* סיכום שכר העובד לפי 101 + שעות */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs tabular-nums border-t border-slate-100 pt-3">
                  <div>
                    <div className="text-slate-500">שכר ברוטו</div>
                    <div className="font-semibold text-slate-900">
                      {fmtCurrency(activeCardPayroll.totals.grossSalary)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">
                      מס הכנסה ({evaluation.totalCreditPoints} נק׳)
                    </div>
                    <div className="font-semibold text-rose-700">
                      -{fmtCurrency(activeCardPayroll.incomeTax.finalIncomeTax)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">ביטוח לאומי + בריאות</div>
                    <div className="font-semibold text-rose-700">
                      -{fmtCurrency(activeCardPayroll.nationalInsurance.employeeTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">פנסיה עובד (6%)</div>
                    <div className="font-semibold text-slate-700">
                      -{fmtCurrency(activeCardPayroll.pensionAndFunds.employeePension)}
                    </div>
                  </div>
                  <div>
                    <div className="text-teal-800 font-semibold">שכר נטו לתשלום</div>
                    <div className="font-bold text-teal-800 text-sm">
                      {fmtCurrency(activeCardPayroll.totals.netSalary)}
                    </div>
                  </div>
                </div>

                {/* פעולות על דוח השעות של העובד */}
                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCardShiftsDetail((v) => !v)}
                    className="text-xs font-semibold text-slate-700 hover:text-slate-900 flex items-center gap-1"
                  >
                    {showCardShiftsDetail ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {showCardShiftsDetail
                        ? 'הסתר פירוט משמרות יומי'
                        : `הצג פירוט יומי (${activeTimesheet.shifts.length} משמרות — ${activeTimesheet.fileName})`}
                    </span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportEmployeeAccountantExcel}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Download className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                      <span>ייצוא Excel לרו״ח</span>
                    </button>
                    {currentEmployeeRecord && (
                      <button
                        type="button"
                        onClick={() =>
                          onSelectForCalculator(
                            {
                              ...currentEmployeeRecord,
                              hourlyRate: onboarding.hourlyRate,
                              creditPoints: evaluation.totalCreditPoints,
                            },
                            activeTimesheet.hours,
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>טען שעות ו-101 למחשבון</span>
                      </button>
                    )}
                  </div>
                </div>

                {showCardShiftsDetail && activeTimesheet.shifts.length > 0 && (
                  <div className="overflow-x-auto max-h-64 border border-slate-200 rounded-xl">
                    <table className="w-full text-xs text-start">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-2.5 font-semibold text-start">תאריך</th>
                          <th className="py-2 px-2 font-semibold text-start">שעות</th>
                          <th className="py-2 px-2 font-semibold text-start">נטו</th>
                          <th className="py-2 px-2 font-semibold text-start">100%</th>
                          <th className="py-2 px-2 font-semibold text-start">125%</th>
                          <th className="py-2 px-2 font-semibold text-start">150%</th>
                          <th className="py-2 px-2 font-semibold text-start">לילה</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {activeTimesheet.shifts.map((s, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70">
                            <td className="py-1.5 px-2.5" dir="ltr">{s.date}</td>
                            <td className="py-1.5 px-2" dir="ltr">
                              {s.startTime}–{s.endTime}
                            </td>
                            <td className="py-1.5 px-2 font-semibold">{fmtNum(s.netHours)}</td>
                            <td className="py-1.5 px-2">
                              {fmtNum(s.breakdown.dayRegularHours + s.breakdown.nightRegularHours)}
                            </td>
                            <td className="py-1.5 px-2">
                              {fmtNum(
                                s.breakdown.dayOvertime125Hours + s.breakdown.nightOvertime125Hours,
                              )}
                            </td>
                            <td className="py-1.5 px-2">
                              {fmtNum(
                                s.breakdown.dayOvertime150Hours + s.breakdown.nightOvertime150Hours,
                              )}
                            </td>
                            <td className="py-1.5 px-2">{fmtNum(s.nightOverlapHours)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ===== סכמת הדף של טופס 101 (סעיפים א׳ עד י׳ + נספחים) ===== */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowSectionSchema((v) => !v)}
                className="flex items-center gap-2 text-sm font-semibold text-slate-900 hover:text-teal-800"
              >
                <Layers className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>סכמת הדף — סעיפי טופס 101 לפי רשות המסים (א׳ עד י׳)</span>
                {showSectionSchema ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowEditFields((v) => !v)}
                className="px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
              >
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showEditFields ? 'סגור עריכת שדות' : 'ערוך שדות 101 וקליטה'}</span>
              </button>
            </div>

            {showSectionSchema && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {sectionsSummary.map((sec) => {
                  const st = SECTION_STATUS_STYLES[sec.status] || SECTION_STATUS_STYLES.empty
                  return (
                    <div
                      key={sec.code}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          חלק {sec.code} — {sec.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.badge}`}
                        >
                          {st.label}
                        </span>
                      </div>
                      {sec.items.length > 0 ? (
                        <ul className="text-xs text-slate-700 space-y-0.5">
                          {sec.items.map((line, i) => (
                            <li key={i} className="leading-relaxed">
                              {line}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="text-[11px] text-slate-400">לא סומן / ריק בטופס</div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* סיכום נקודות זיכוי מחושבות לפי רשות המסים */}
          <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-sm font-bold text-slate-900">
                סה״כ נקודות זיכוי לפי פקודת מס הכנסה 2026: {evaluation.totalCreditPoints} נקודות
              </div>
              <div className="text-xs font-semibold text-teal-800 tabular-nums">
                שווי זיכוי חודשי: {evaluation.monthlyTaxCreditValueNis.toLocaleString('he-IL')} ₪ ({evaluation.annualTaxCreditValueNis.toLocaleString('he-IL')} ₪ לשנה)
              </div>
            </div>

            <div className="space-y-1 text-xs text-slate-700">
              {evaluation.breakdown.map((item) => (
                <div key={item.code} className="flex items-center justify-between gap-2">
                  <span>
                    • <strong>{item.title}</strong> ({item.legalRef}) — {item.explanation}
                  </span>
                  <span className="font-semibold tabular-nums flex-shrink-0">+{item.points}</span>
                </div>
              ))}
            </div>

            {evaluation.missingFields.length > 0 && (
              <div className="text-xs text-amber-800 pt-2 border-t border-teal-200/80">
                <strong>שדות חסרים להשלמה:</strong> {evaluation.missingFields.join(', ')}
              </div>
            )}
            {evaluation.warnings.map((w, i) => (
              <div key={i} className="text-xs text-amber-900 pt-1">
                • {w}
              </div>
            ))}
          </div>

          {/* ===== טופס עריכה מלא של כל סעיפי 101 וקליטה לעבודה ===== */}
          {showEditFields && (
            <div className="border-t border-slate-200 pt-5 space-y-5">
              {/* פרטים אישיים (חלק ב') */}
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-500">פרטים אישיים (סעיף ב׳)</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">שם פרטי *</label>
                    <input
                      type="text"
                      value={form101.firstName}
                      onChange={(e) => setForm101((p) => ({ ...p, firstName: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">שם משפחה *</label>
                    <input
                      type="text"
                      value={form101.lastName}
                      onChange={(e) => setForm101((p) => ({ ...p, lastName: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">ת.ז / דרכון</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form101.idNumber}
                      onChange={(e) => setForm101((p) => ({ ...p, idNumber: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">טלפון</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form101.phone || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, phone: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">אימייל</label>
                    <input
                      type="email"
                      dir="ltr"
                      value={form101.email || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, email: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">תאריך לידה</label>
                    <input
                      type="date"
                      value={form101.birthDate || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, birthDate: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">מין</label>
                    <select
                      value={form101.gender}
                      onChange={(e) => setForm101((p) => ({ ...p, gender: e.target.value as any }))}
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
                    >
                      <option value="male">זכר (2.25 בסיס)</option>
                      <option value="female">נקבה (2.75 בסיס)</option>
                      <option value="other">אחר</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">מצב משפחתי</label>
                    <select
                      value={form101.maritalStatus}
                      onChange={(e) => setForm101((p) => ({ ...p, maritalStatus: e.target.value as any }))}
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
                    >
                      <option value="single">רווק/ה</option>
                      <option value="married">נשוי/אה</option>
                      <option value="divorced">גרוש/ה</option>
                      <option value="widowed">אלמן/ה</option>
                      <option value="separated">פרוד/ה</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">קופת חולים</label>
                    <select
                      value={form101.healthFund || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, healthFund: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
                    >
                      <option value="">לא צוין</option>
                      <option value="כללית">כללית</option>
                      <option value="מכבי">מכבי</option>
                      <option value="מאוחדת">מאוחדת</option>
                      <option value="לאומית">לאומית</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">כתובת ועיר</label>
                    <input
                      type="text"
                      value={form101.address || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, address: e.target.value }))}
                      placeholder="רחוב, מספר, עיר"
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">מיקוד</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form101.postalCode || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, postalCode: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* פרטי קליטה לעבודה ובנק */}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <div className="text-xs font-semibold text-slate-500">קליטה לעבודה, תנאי שכר וחשבון בנק</div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">סטטוס קליטה</label>
                    <select
                      value={onboarding.onboardingStatus}
                      onChange={(e) => setOnboarding((p) => ({ ...p, onboardingStatus: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold"
                    >
                      <option value="ONBOARDING">בתהליך קליטה</option>
                      <option value="ACTIVE">נקלט ופעיל</option>
                      <option value="INACTIVE">לא פעיל</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">תאריך תחילת עבודה (ד׳)</label>
                    <input
                      type="date"
                      value={form101.startDate || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, startDate: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">אתר / מחלקה</label>
                    <input
                      type="text"
                      value={onboarding.workSite}
                      onChange={(e) => setOnboarding((p) => ({ ...p, workSite: e.target.value }))}
                      placeholder="נמל אשדוד / קצא״א"
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">תוספת לילה (₪/ש׳)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={onboarding.nightBonusValue}
                      onChange={(e) =>
                        setOnboarding((p) => ({
                          ...p,
                          nightBonusValue: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">בנק</label>
                    <input
                      type="text"
                      value={onboarding.bankName}
                      onChange={(e) => setOnboarding((p) => ({ ...p, bankName: e.target.value }))}
                      placeholder="לאומי / פועלים..."
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">סניף</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={onboarding.bankBranch}
                      onChange={(e) => setOnboarding((p) => ({ ...p, bankBranch: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">מספר חשבון</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={onboarding.bankAccount}
                      onChange={(e) => setOnboarding((p) => ({ ...p, bankAccount: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-xs tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* פרטי בן/בת הזוג (סעיף ו') */}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <div className="text-xs font-semibold text-slate-500">פרטי בן/בת הזוג (סעיף ו׳)</div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">שם בן/בת הזוג</label>
                    <input
                      type="text"
                      value={form101.spouseName || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, spouseName: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">ת.ז בן/בת זוג</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form101.spouseIdNumber || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, spouseIdNumber: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">תאריך לידה</label>
                    <input
                      type="date"
                      value={form101.spouseBirthDate || ''}
                      onChange={(e) => setForm101((p) => ({ ...p, spouseBirthDate: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 tabular-nums"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(form101.spouseHasIncome)}
                        onChange={(e) =>
                          setForm101((p) => ({ ...p, spouseHasIncome: e.target.checked }))
                        }
                      />
                      <span>יש לבן/בת הזוג הכנסה</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* ילדים (סעיף ג') */}
              <div className="border-t border-slate-100 pt-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500">
                    ילדים מתחת לגיל 19 (סעיף ג׳ + סעיפים ח׳7/ח׳8)
                  </span>
                  <button
                    type="button"
                    onClick={addChild}
                    className="text-xs font-semibold text-teal-700 hover:text-teal-800 flex items-center gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>הוסף ילד</span>
                  </button>
                </div>
                {form101.children.map((child, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 rounded-xl border border-slate-200/80 text-xs"
                  >
                    <input
                      type="text"
                      placeholder="שם הילד"
                      value={child.name}
                      onChange={(e) => updateChild(idx, { name: e.target.value })}
                      className="sm:col-span-3 h-8 rounded border border-slate-200 bg-white px-2"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="ת.ז ילד"
                      value={child.idNumber || ''}
                      onChange={(e) => updateChild(idx, { idNumber: e.target.value })}
                      className="sm:col-span-2 h-8 rounded border border-slate-200 bg-white px-2 tabular-nums"
                    />
                    <input
                      type="date"
                      value={child.birthDate}
                      onChange={(e) => updateChild(idx, { birthDate: e.target.value })}
                      className="sm:col-span-3 h-8 rounded border border-slate-200 bg-white px-2 tabular-nums"
                    />
                    <label className="sm:col-span-2 inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={child.receivesChildAllowance}
                        onChange={(e) =>
                          updateChild(idx, { receivesChildAllowance: e.target.checked })
                        }
                      />
                      <span>מקבל קצבה</span>
                    </label>
                    <label className="sm:col-span-1 inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(child.isDisabled)}
                        onChange={(e) => updateChild(idx, { isDisabled: e.target.checked })}
                      />
                      <span>נכה</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => removeChild(idx)}
                      aria-label="הסר ילד"
                      className="sm:col-span-1 text-red-600 hover:text-red-800 justify-self-end"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* סעיפי זיכוי ופטורים (חלק ה' + חלק ח' 1-16) */}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <div className="text-xs font-semibold text-slate-500">
                  הקלות, פטורים ונקודות זיכוי (סעיפים ה׳ ו-ח׳ 1–16)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form101.isIsraeliResident}
                      onChange={(e) => setForm101((p) => ({ ...p, isIsraeliResident: e.target.checked }))}
                    />
                    <span>ח(1): תושב/ת ישראל (2.25 נק׳ + 0.5 לאישה)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form101.section8.qualifyingLocality}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, qualifyingLocality: e.target.checked },
                        }))
                      }
                    />
                    <span>ח(3): תושב/ת יישוב מזכה (סעיף 11)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form101.section8.singleParent}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, singleParent: e.target.checked },
                        }))
                      }
                    />
                    <span>ח(6): הורה במשפחה חד-הורית החי בנפרד (+1.0 נק׳)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form101.section8.childrenNotInCustodySupport)}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, childrenNotInCustodySupport: e.target.checked },
                        }))
                      }
                    />
                    <span>ח(10): משתתף בכלכלת ילדים שאינם בחזקתו (+1.0 נק׳)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form101.section8.payingAlimony}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, payingAlimony: e.target.checked },
                        }))
                      }
                    />
                    <span>ח(12): תשלום מזונות לבן/בת זוג לשעבר (+1.0 נק׳)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form101.section8.spouseWithoutIncomeEligible}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, spouseWithoutIncomeEligible: e.target.checked },
                        }))
                      }
                    />
                    <span>ח(5): בן/בת זוג ללא הכנסה זכאי (+1.0 נק׳)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form101.hasOtherIncome}
                      onChange={(e) => setForm101((p) => ({ ...p, hasOtherIncome: e.target.checked }))}
                    />
                    <span>חלק ה׳: יש הכנסה ממקום עבודה נוסף</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form101.requestsCreditPointsHere}
                      onChange={(e) =>
                        setForm101((p) => ({ ...p, requestsCreditPointsHere: e.target.checked }))
                      }
                    />
                    <span>חלק ה׳: מבקש נקודות זיכוי כאן (מעסיק עיקרי)</span>
                  </label>
                </div>

                {form101.section8.qualifyingLocality && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">שם יישוב מזכה (ח׳3)</label>
                      <input
                        type="text"
                        value={form101.section8.localityName || ''}
                        onChange={(e) =>
                          setForm101((p) => ({
                            ...p,
                            section8: { ...p.section8, localityName: e.target.value },
                          }))
                        }
                        placeholder="אשקלון / שדרות / נהריה..."
                        className="w-full h-9 rounded-lg border border-slate-200 px-2.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">מתאריך תושבות</label>
                      <input
                        type="date"
                        value={form101.section8.localitySinceDate || ''}
                        onChange={(e) =>
                          setForm101((p) => ({
                            ...p,
                            section8: { ...p.section8, localitySinceDate: e.target.value },
                          }))
                        }
                        className="w-full h-9 rounded-lg border border-slate-200 px-2 tabular-nums"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      ח(14): חייל משוחרר / שירות לאומי
                    </label>
                    <select
                      value={form101.section8.dischargedSoldier}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, dischargedSoldier: e.target.value as any },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2"
                    >
                      <option value="none">ללא</option>
                      <option value="full">שירות מלא (+2.0 נק׳)</option>
                      <option value="partial">שירות חלקי (+1.0 נק׳)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">תחילת שירות</label>
                    <input
                      type="date"
                      value={form101.section8.militaryServiceStartDate || ''}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, militaryServiceStartDate: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">תאריך שחרור</label>
                    <input
                      type="date"
                      value={form101.section8.militaryDischargeDate || ''}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, militaryDischargeDate: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      ח(4): תאריך עלייה (עולה חדש)
                    </label>
                    <input
                      type="date"
                      value={form101.section8.immigrationDate || ''}
                      onChange={(e) => {
                        const v = e.target.value
                        setForm101((p) => ({
                          ...p,
                          section8: {
                            ...p.section8,
                            newImmigrant: Boolean(v),
                            immigrationDate: v,
                          },
                        }))
                      }}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      ח(15): תואר אקדמי / תעודה
                    </label>
                    <select
                      value={form101.section8.academicDegree}
                      onChange={(e) =>
                        setForm101((p) => ({
                          ...p,
                          section8: { ...p.section8, academicDegree: e.target.value as any },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2"
                    >
                      <option value="none">ללא</option>
                      <option value="bachelor">תואר ראשון (+1.0 נק׳)</option>
                      <option value="master">תואר שני (+0.5 נק׳)</option>
                      <option value="teaching_or_tech">הנדסאי / הוראה (+1.0 נק׳)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      ח(16): ימי מילואים כלוחם אשתקד
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={form101.section8.reserveCombatDays || 0}
                      onChange={(e) => {
                        const days = Math.max(0, Math.floor(Number(e.target.value) || 0))
                        setForm101((p) => ({
                          ...p,
                          section8: {
                            ...p.section8,
                            reserveCombatDays: days,
                            reserveCombatPoints: calculateReserveCombatPoints2026(days),
                          },
                        }))
                      }}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2.5 tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* עמודה שמאלית: רשימת כרטיסי עובדים במערכת + העלאת דוח שעות מהירה לכל עובד */}
      <div className="xl:col-span-5 space-y-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">
                כרטיסי עובדים במערכת ({employees.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => void loadEmployees()}
              className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>רענן</span>
            </button>
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש לפי שם, ת.ז, טלפון, עיר או אתר..."
            className="w-full h-9 rounded-lg border border-slate-200 px-3 text-xs"
          />

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
              {error}
            </div>
          )}

          {loading ? (
            <div className="text-xs text-slate-500 py-8 text-center">טוען כרטיסי עובדים...</div>
          ) : filteredEmployees.length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center">
              עדיין לא נפתחו כרטיסי עובדים. העלו טופס 101 או צרו כרטיס ידני.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[780px] overflow-y-auto">
              {filteredEmployees.map((emp) => {
                const ob = ONBOARDING_LABELS[emp.onboardingStatus] || ONBOARDING_LABELS.ONBOARDING
                const f101 = FORM101_STATUS_LABELS[emp.form101Status] || FORM101_STATUS_LABELS.MISSING
                const empTimesheets = emp.form101Data?.timesheets || {}
                const latestMonth = Object.keys(empTimesheets).sort((a, b) => b.localeCompare(a))[0]
                const latestTs = latestMonth ? empTimesheets[latestMonth] : null

                return (
                  <div
                    key={emp.id}
                    onClick={() => openEmployeeForEdit(emp)}
                    className={`rounded-xl border p-3.5 space-y-2 transition-colors cursor-pointer ${
                      editingId === emp.id
                        ? 'border-teal-600 bg-teal-50/30'
                        : 'border-slate-200 hover:bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900">{emp.fullName}</div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {emp.idNumber ? `ת.ז ${emp.idNumber}` : 'ללא ת.ז'}
                          {emp.workSite ? ` • ${emp.workSite}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${ob.cls}`}>
                          {ob.label}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${f101.cls}`}>
                          {f101.label}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-700 tabular-nums">
                      <span>תעריף: <strong>{emp.hourlyRate} ₪/ש׳</strong></span>
                      <span>נקודות זיכוי: <strong className="text-teal-800">{emp.creditPoints}</strong></span>
                    </div>

                    {latestTs && (
                      <div className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1 tabular-nums flex items-center justify-between">
                        <span>דוח שעות {formatHebrewMonth(latestTs.month)}</span>
                        <strong>{fmtNum(totalHoursFromInput(latestTs.hours))} ש׳ ({latestTs.shifts.length} משמרות)</strong>
                      </div>
                    )}

                    {Array.isArray(emp.missingFields) && emp.missingFields.length > 0 && (
                      <div className="text-[11px] text-amber-800">
                        להשלמה: {emp.missingFields.slice(0, 3).join(', ')}
                        {emp.missingFields.length > 3 ? ` (+${emp.missingFields.length - 3})` : ''}
                      </div>
                    )}

                    <div
                      className="flex items-center gap-1.5 pt-1 flex-wrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEmployeeForEdit(emp)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1"
                      >
                        <FileText className="h-3 w-3" aria-hidden="true" />
                        <span>פתח כרטיס</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          openEmployeeForEdit(emp)
                          pendingQuickTimesheetEmpRef.current = emp
                          if (timesheetFileRef.current) {
                            timesheetFileRef.current.value = ''
                            timesheetFileRef.current.click()
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-semibold flex items-center gap-1"
                      >
                        <Upload className="h-3 w-3" aria-hidden="true" />
                        <span>העלה דוח שעות</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectForCalculator(emp, latestTs?.hours)}
                        className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <UserCheck className="h-3 w-3" aria-hidden="true" />
                        <span>חשב שכר</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteEmployee(emp)}
                        aria-label={`מחק את ${emp.fullName}`}
                        className="ms-auto p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
