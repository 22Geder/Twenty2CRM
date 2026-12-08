'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  FileText,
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
  createEmptyForm101Data,
  evaluateForm101,
  type CreditPointBreakdownItem,
  type Form101Child,
  type Form101Data,
} from '@/lib/form-101'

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

export function AdminEmployees101Panel({
  onSelectForCalculator,
}: {
  onSelectForCalculator: (emp: EmployeeCardRecord) => void
}) {
  const [employees, setEmployees] = useState<EmployeeCardRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const [uploading101, setUploading101] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const file101Ref = useRef<HTMLInputElement | null>(null)

  // מצב טופס עריכה / יצירת כרטיס עובד + 101
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form101, setForm101] = useState<Form101Data>(() => createEmptyForm101Data())
  const [form101FileName, setForm101FileName] = useState<string>('')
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

  const loadEmployees = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/employees', { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'שגיאה בטעינת כרטיסי עובדים')
      setEmployees(data.employees || [])
    } catch (e: any) {
      setError(e?.message || 'שגיאה בטעינת כרטיסי עובדים')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadEmployees()
  }, [loadEmployees])

  const resetToNewEmployee = () => {
    setEditingId(null)
    setForm101(createEmptyForm101Data())
    setForm101FileName('')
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

  const openEmployeeForEdit = (emp: EmployeeCardRecord) => {
    setEditingId(emp.id)
    const base = emp.form101Data
      ? { ...createEmptyForm101Data(), ...emp.form101Data }
      : {
          ...createEmptyForm101Data(),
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
    setOnboarding({
      onboardingStatus: emp.onboardingStatus || 'ONBOARDING',
      jobTitle: emp.jobTitle || '',
      department: emp.department || '',
      workSite: emp.workSite || '',
      hourlyRate: emp.hourlyRate || 48,
      nightBonusMode: emp.nightBonusMode === 'percent' ? 'percent' : 'amount',
      nightBonusValue: emp.nightBonusValue ?? 2,
      bankName: emp.bankName || '',
      bankBranch: emp.bankBranch || '',
      bankAccount: emp.bankAccount || '',
      onboardingNotes: emp.onboardingNotes || '',
    })
    setStatusMessage(null)
  }

  const saveEmployeeCard = async (
    targetForm101: Form101Data = form101,
    targetFileName: string = form101FileName,
    explicitId: string | null = editingId,
  ) => {
    const fullName = [targetForm101.firstName, targetForm101.lastName].filter(Boolean).join(' ').trim()
    if (!fullName) {
      setStatusMessage({ text: 'יש להזין שם פרטי או שם משפחה לפני שמירה.', ok: false })
      return
    }
    setSaving(true)
    setStatusMessage(null)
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
      setStatusMessage({
        text: explicitId
          ? `כרטיס העובד של ${data.employee.fullName} עודכן בהצלחה.`
          : `נפתח כרטיס עובד חדש עבור ${data.employee.fullName} (${data.employee.creditPoints} נק׳ זיכוי).`,
        ok: true,
      })
    } catch (e: any) {
      setStatusMessage({ text: e?.message || 'שגיאה בשמירת כרטיס העובד', ok: false })
    } finally {
      setSaving(false)
    }
  }

  const handleUpload101File = async (file: File | null | undefined) => {
    if (!file) return
    setUploading101(true)
    setStatusMessage(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/admin/payroll/parse-101', {
        method: 'POST',
        body: fd,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'שגיאה בקריאת טופס 101')

      const extracted: Form101Data = data.form101Data
      setForm101(extracted)
      setForm101FileName(data.fileName || file.name)

      // פתיחת/עדכון כרטיס עובד אוטומטית אם זוהה שם
      if (extracted.firstName || extracted.lastName) {
        await saveEmployeeCard(extracted, data.fileName || file.name, null)
      } else {
        setStatusMessage({
          text: 'הטופס נקרא, אך לא זוהה שם עובד — השלימו שם ולחצו שמור לפתיחת כרטיס.',
          ok: false,
        })
      }
    } catch (e: any) {
      setStatusMessage({ text: e?.message || 'שגיאה בקריאת טופס 101', ok: false })
    } finally {
      setUploading101(false)
    }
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
        { name: '', idNumber: '', birthDate: '', inCustody: true, receivesChildAllowance: true },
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
        (e.workSite || '').toLowerCase().includes(q),
    )
  }, [employees, search])

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* צד ימין: העלאת טופס 101 + פתיחה/עריכת כרטיס עובד + קליטה לעבודה */}
      <div className="xl:col-span-7 space-y-5">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                העלאת טופס 101 ופתיחת כרטיס עובד אוטומטית
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                העלו טופס 101 (PDF או צילום/סריקה) — המערכת מחלצת את כל הסעיפים, מחשבת נקודות זיכוי לפי חוק 2026 ופותחת כרטיס עובד עם קליטה לעבודה.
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
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => handleUpload101File(e.target.files?.[0])}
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
              handleUpload101File(e.dataTransfer.files?.[0])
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
                ? 'קורא טופס 101 ומחשב נקודות זיכוי...'
                : form101FileName
                  ? `טופס נטען: ${form101FileName} (לחצו להעלאת 101 חדש)`
                  : 'לחצו או גררו לכאן טופס 101 (PDF / תמונה)'}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              זיהוי אוטומטי של חלק ב׳, ילדים (ג׳), הכנסות נוספות (ה׳), ופטורים/זיכויים (ח׳)
            </div>
          </div>

          {statusMessage && (
            <div
              className={`text-xs px-3 py-2.5 rounded-xl border flex items-center gap-2 ${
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

        {/* כרטיס עובד: פרטים אישיים + קליטה לעבודה + סעיפי 101 לעריכה/השלמה */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-5">
          <div className="flex items-center justify-between gap-3 flex-wrap border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">
                {editingId
                  ? `עריכה והשלמה: ${form101.firstName} ${form101.lastName}`
                  : 'כרטיס עובד וקליטה לעבודה (טופס 101)'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => saveEmployeeCard()}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-1.5"
            >
              {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>{editingId ? 'שמור עדכון כרטיס' : 'פתח ושמור כרטיס עובד'}</span>
            </button>
          </div>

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
                <label className="block text-xs font-semibold text-slate-700 mb-1">כתובת ועיר</label>
                <input
                  type="text"
                  value={form101.address || ''}
                  onChange={(e) => setForm101((p) => ({ ...p, address: e.target.value }))}
                  placeholder="רחוב, מספר, עיר"
                  className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm"
                />
              </div>
            </div>
          </div>

          {/* פרטי קליטה לעבודה */}
          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div className="text-xs font-semibold text-slate-500">קליטה לעבודה ותנאי העסקה</div>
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">תאריך תחילת עבודה</label>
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
                  placeholder="נמל אשדוד"
                  className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">תעריף שעתי (₪)</label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={onboarding.hourlyRate}
                  onChange={(e) =>
                    setOnboarding((p) => ({ ...p, hourlyRate: Math.max(0, Number(e.target.value) || 0) }))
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

          {/* ילדים (סעיף ג') */}
          <div className="border-t border-slate-100 pt-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                ילדים מתחת לגיל 19 (סעיף ג׳)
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
                  type="date"
                  value={child.birthDate}
                  onChange={(e) => updateChild(idx, { birthDate: e.target.value })}
                  className="sm:col-span-3 h-8 rounded border border-slate-200 bg-white px-2 tabular-nums"
                />
                <label className="sm:col-span-3 inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={child.inCustody}
                    onChange={(e) =>
                      updateChild(idx, { inCustody: e.target.checked, receivesChildAllowance: e.target.checked })
                    }
                  />
                  <span>בחזקתי / קצבה</span>
                </label>
                <label className="sm:col-span-2 inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(child.isDisabled)}
                    onChange={(e) => updateChild(idx, { isDisabled: e.target.checked })}
                  />
                  <span>נטול יכולת</span>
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

          {/* סעיפי זיכוי נוספים (חלק ה' + חלק ח') */}
          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div className="text-xs font-semibold text-slate-500">הקלות ונקודות זיכוי (סעיפים ה׳ ו-ח׳)</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form101.isIsraeliResident}
                  onChange={(e) => setForm101((p) => ({ ...p, isIsraeliResident: e.target.checked }))}
                />
                <span>תושב ישראל (2.25 נק׳)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form101.section8.singleParent}
                  onChange={(e) =>
                    setForm101((p) => ({ ...p, section8: { ...p.section8, singleParent: e.target.checked } }))
                  }
                />
                <span>הורה יחיד / עצמאי (+1.0 נק׳)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form101.section8.payingAlimony}
                  onChange={(e) =>
                    setForm101((p) => ({ ...p, section8: { ...p.section8, payingAlimony: e.target.checked } }))
                  }
                />
                <span>תשלום מזונות (+1.0 נק׳)</span>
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
                <span>בן זוג ללא הכנסה זכאי (+1.0 נק׳)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form101.hasOtherIncome}
                  onChange={(e) => setForm101((p) => ({ ...p, hasOtherIncome: e.target.checked }))}
                />
                <span>יש הכנסה ממקום עבודה נוסף (חלק ה׳)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form101.requestsCreditPointsHere}
                  onChange={(e) =>
                    setForm101((p) => ({ ...p, requestsCreditPointsHere: e.target.checked }))
                  }
                />
                <span>מבקש נקודות זיכוי כאן (מעסיק עיקרי)</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">חייל משוחרר / שירות לאומי</label>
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
                <label className="block font-semibold text-slate-700 mb-1">תואר אקדמי / תעודה</label>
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
                <label className="block font-semibold text-slate-700 mb-1">עולה חדש (חודשים)</label>
                <select
                  value={form101.section8.newImmigrant ? form101.section8.immigrantMonthsBracket : 'none'}
                  onChange={(e) => {
                    const v = e.target.value as any
                    setForm101((p) => ({
                      ...p,
                      section8: {
                        ...p.section8,
                        newImmigrant: v !== 'none',
                        immigrantMonthsBracket: v,
                      },
                    }))
                  }}
                  className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2"
                >
                  <option value="none">ללא</option>
                  <option value="1_18">1–18 חודשים (+3.0 נק׳)</option>
                  <option value="19_30">19–30 חודשים (+2.0 נק׳)</option>
                  <option value="31_42">31–42 חודשים (+1.0 נק׳)</option>
                </select>
              </div>
            </div>
          </div>

          {/* סיכום נקודות זיכוי מחושבות לפי רשות המסים */}
          <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-sm font-bold text-slate-900">
                סה״כ נקודות זיכוי לפי חוק 2026: {evaluation.totalCreditPoints} נקודות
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
                <strong>שדות להשלמה מאוחרת:</strong> {evaluation.missingFields.join(', ')}
              </div>
            )}
            {evaluation.warnings.map((w, i) => (
              <div key={i} className="text-xs text-red-700 pt-1">
                {w}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* צד שמאל: רשימת כרטיסי עובדים במערכת */}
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
              onClick={loadEmployees}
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
            placeholder="חיפוש לפי שם, ת.ז, טלפון או אתר..."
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
            <div className="space-y-2.5 max-h-[720px] overflow-y-auto">
              {filteredEmployees.map((emp) => {
                const ob = ONBOARDING_LABELS[emp.onboardingStatus] || ONBOARDING_LABELS.ONBOARDING
                const f101 = FORM101_STATUS_LABELS[emp.form101Status] || FORM101_STATUS_LABELS.MISSING
                return (
                  <div
                    key={emp.id}
                    className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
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

                    {Array.isArray(emp.missingFields) && emp.missingFields.length > 0 && (
                      <div className="text-[11px] text-amber-800">
                        להשלמה: {emp.missingFields.slice(0, 3).join(', ')}
                        {emp.missingFields.length > 3 ? ` (+${emp.missingFields.length - 3})` : ''}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEmployeeForEdit(emp)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1"
                      >
                        <Edit3 className="h-3 w-3" aria-hidden="true" />
                        <span>ערוך / השלם</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectForCalculator(emp)}
                        className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <UserCheck className="h-3 w-3" aria-hidden="true" />
                        <span>חשב שכר</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteEmployee(emp)}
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
