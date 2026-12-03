"use client"

import { useMemo, useState } from "react"
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Globe,
  Loader2,
  Mail,
  Phone,
  Plus,
  Search,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export interface EmployerOption {
  id: string
  name: string
  email?: string | null
  phone?: string | null
  website?: string | null
  description?: string | null
  activePositions?: number
  _count?: { positions?: number }
}

interface DuplicateEmployerConflict {
  id: string
  name: string
  email?: string | null
}

interface EmployerPickerCreateProps {
  employers: EmployerOption[]
  selectedEmployerId: string
  onSelect: (employerId: string) => void
  onEmployerCreated?: (employer: EmployerOption) => void
  compact?: boolean
  label?: string
}

export function isPlaceholderEmployerEmail(email?: string | null): boolean {
  return Boolean(email && email.endsWith("@placeholder.22jobs.local"))
}

export function EmployerPickerCreate({
  employers,
  selectedEmployerId,
  onSelect,
  onEmployerCreated,
  compact = false,
  label = "לקוח / חברה לשיוך המשרות",
}: EmployerPickerCreateProps) {
  const [isPickerOpen, setIsPickerOpen] = useState(!selectedEmployerId)
  const [searchQuery, setSearchQuery] = useState("")
  const [showCreateForm, setShowCreateForm] = useState(false)

  // טופס יצירת לקוח חדש
  const [newName, setNewName] = useState("")
  const [newEmail, setNewEmail] = useState("")
  const [noEmailYet, setNoEmailYet] = useState(false)
  const [newPhone, setNewPhone] = useState("")
  const [newWebsite, setNewWebsite] = useState("")
  const [newDescription, setNewDescription] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [createError, setCreateError] = useState("")
  const [duplicateConflict, setDuplicateConflict] = useState<DuplicateEmployerConflict | null>(null)
  const [successBanner, setSuccessBanner] = useState("")

  const sortedEmployers = useMemo(() => {
    return [...employers].sort((a, b) => (a.name || "").localeCompare(b.name || "", "he"))
  }, [employers])

  const selectedEmployer = useMemo(
    () => sortedEmployers.find((emp) => emp.id === selectedEmployerId) || null,
    [sortedEmployers, selectedEmployerId]
  )

  const filteredEmployers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return sortedEmployers
    return sortedEmployers.filter((emp) => {
      const nameMatch = emp.name?.toLowerCase().includes(q)
      const emailMatch = !isPlaceholderEmployerEmail(emp.email) && emp.email?.toLowerCase().includes(q)
      const phoneMatch = emp.phone?.toLowerCase().includes(q)
      return Boolean(nameMatch || emailMatch || phoneMatch)
    })
  }, [sortedEmployers, searchQuery])

  const openCreateForm = () => {
    const candidateName = searchQuery.trim()
    if (candidateName && !newName.trim()) {
      setNewName(candidateName)
    }
    setCreateError("")
    setDuplicateConflict(null)
    setShowCreateForm(true)
    setIsPickerOpen(true)
  }

  const resetCreateForm = () => {
    setNewName("")
    setNewEmail("")
    setNoEmailYet(false)
    setNewPhone("")
    setNewWebsite("")
    setNewDescription("")
    setCreateError("")
    setDuplicateConflict(null)
  }

  const handleSelectExisting = (id: string) => {
    onSelect(id)
    setIsPickerOpen(false)
    setShowCreateForm(false)
    setDuplicateConflict(null)
    setCreateError("")
  }

  const handleCreateEmployer = async (forceCreate = false) => {
    const cleanName = newName.trim()
    if (!cleanName) {
      setCreateError("חובה להזין שם לקוח / חברה")
      return
    }
    if (!noEmailYet && !newEmail.trim()) {
      setCreateError("יש להזין אימייל איש קשר או לסמן 'אין מייל כרגע'")
      return
    }

    setIsSubmitting(true)
    setCreateError("")
    setDuplicateConflict(null)

    try {
      const res = await fetch("/api/employers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName,
          email: noEmailYet ? "" : newEmail.trim(),
          allowPlaceholderEmail: noEmailYet,
          phone: newPhone.trim() || undefined,
          website: newWebsite.trim() || undefined,
          description: newDescription.trim() || undefined,
          forceCreate,
        }),
      })

      const data = await res.json().catch(() => ({}))

      if (res.status === 409 && data.existingEmployer) {
        setDuplicateConflict(data.existingEmployer as DuplicateEmployerConflict)
        setCreateError(data.error || "לקוח דומה כבר קיים במערכת")
        return
      }

      if (!res.ok) {
        setCreateError(data.error || "שגיאה ביצירת הלקוח")
        return
      }

      const created: EmployerOption = {
        id: data.id,
        name: data.name,
        email: data.email,
        phone: data.phone,
        website: data.website,
        description: data.description,
        activePositions: 0,
        _count: { positions: 0 },
      }

      onEmployerCreated?.(created)
      onSelect(created.id)
      resetCreateForm()
      setShowCreateForm(false)
      setIsPickerOpen(false)
      setSearchQuery("")
      setSuccessBanner(`הלקוח "${created.name}" נוצר ונבחר לשיוך המשרות`)
    } catch {
      setCreateError("שגיאת רשת ביצירת הלקוח — נסו שוב")
    } finally {
      setIsSubmitting(false)
    }
  }

  const totalPositions = selectedEmployer?._count?.positions
  const activePositions = selectedEmployer?.activePositions

  return (
    <div dir="rtl" className="space-y-3">
      {label && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-teal-700" />
            {label}
          </span>
          {!showCreateForm && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openCreateForm}
              className="h-8 border-teal-200 bg-teal-50/60 text-teal-800 hover:bg-teal-100 hover:border-teal-300 text-xs font-medium gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              לקוח חדש
            </Button>
          )}
        </div>
      )}

      {successBanner && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner("")}
            className="text-emerald-700 hover:text-emerald-900"
            aria-label="סגור הודעה"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* תצוגת לקוח נבחר */}
      {selectedEmployer && !isPickerOpen && !showCreateForm && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-sm shrink-0">
              {selectedEmployer.name.slice(0, 2)}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-slate-900 text-sm truncate">
                  {selectedEmployer.name}
                </span>
                {typeof totalPositions === "number" && (
                  <span className="inline-flex items-center rounded-md bg-white border border-slate-200 px-2 py-0.5 text-xs text-slate-600">
                    {typeof activePositions === "number"
                      ? `${activePositions} פעילות מתוך ${totalPositions}`
                      : `${totalPositions} משרות`}
                  </span>
                )}
              </div>
              {selectedEmployer.email && !isPlaceholderEmployerEmail(selectedEmployer.email) && (
                <p className="text-xs text-slate-500 truncate mt-0.5" dir="ltr">
                  {selectedEmployer.email}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsPickerOpen(true)}
              className="h-8 border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs gap-1"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              החלף לקוח
            </Button>
          </div>
        </div>
      )}

      {/* חיפוש ובחירת לקוח קיים */}
      {(isPickerOpen || !selectedEmployer) && !showCreateForm && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש לקוח לפי שם חברה, אימייל או טלפון..."
                className="pr-9 bg-white border-slate-200 text-sm h-9 rounded-lg"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="נקה חיפוש"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {!label && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={openCreateForm}
                className="h-9 border-teal-200 bg-teal-50/60 text-teal-800 hover:bg-teal-100 text-xs font-medium gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                לקוח חדש
              </Button>
            )}
            {selectedEmployer && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setIsPickerOpen(false)}
                className="h-9 text-xs text-slate-500 hover:text-slate-700 shrink-0"
              >
                סגור
              </Button>
            )}
          </div>

          <div
            className={`overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-100 ${
              compact ? "max-h-44" : "max-h-56"
            }`}
          >
            {filteredEmployers.length === 0 ? (
              <div className="p-4 text-center space-y-2">
                <p className="text-xs text-slate-500">
                  {searchQuery.trim()
                    ? `לא נמצא לקוח התואם ל-"${searchQuery.trim()}"`
                    : "לא נמצאו לקוחות במערכת"}
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={openCreateForm}
                  className="bg-teal-700 hover:bg-teal-800 text-white text-xs h-8 gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {searchQuery.trim()
                    ? `צור לקוח חדש בשם "${searchQuery.trim()}"`
                    : "צור לקוח חדש"}
                </Button>
              </div>
            ) : (
              filteredEmployers.map((emp) => {
                const isSelected = emp.id === selectedEmployerId
                const total = emp._count?.positions
                const active = emp.activePositions
                return (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => handleSelectExisting(emp.id)}
                    className={`w-full text-right px-3 py-2.5 flex items-center justify-between gap-2 text-sm transition-colors ${
                      isSelected
                        ? "bg-teal-50/80 text-teal-900 font-semibold"
                        : "bg-white hover:bg-slate-50 text-slate-800"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="truncate">{emp.name}</span>
                        {typeof total === "number" && total > 0 && (
                          <span className="text-[11px] font-normal text-slate-500 bg-slate-100 rounded px-1.5 py-0.5">
                            {typeof active === "number" ? `${active}/${total} משרות` : `${total} משרות`}
                          </span>
                        )}
                      </div>
                      {emp.email && !isPlaceholderEmployerEmail(emp.email) && (
                        <div className="text-xs text-slate-400 truncate" dir="ltr">
                          {emp.email}
                        </div>
                      )}
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-teal-700 shrink-0" />}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* טופס יצירת לקוח חדש במקום */}
      {showCreateForm && (
        <div className="rounded-xl border border-teal-200 bg-white p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-teal-700" />
              <h3 className="text-sm font-semibold text-slate-900">פתיחת לקוח חדש</h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(false)
                setCreateError("")
                setDuplicateConflict(null)
              }}
              className="text-slate-400 hover:text-slate-600"
              aria-label="סגור טופס יצירת לקוח"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                שם הלקוח / החברה <span className="text-red-500">*</span>
              </label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="לדוגמה: לוגיסטיקר בע״מ"
                className="bg-white border-slate-200 text-sm h-9"
                autoFocus
              />
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-semibold text-slate-700 flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  אימייל איש קשר {!noEmailYet && <span className="text-red-500">*</span>}
                </label>
                <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={noEmailYet}
                    onChange={(e) => {
                      setNoEmailYet(e.target.checked)
                      if (e.target.checked) setCreateError("")
                    }}
                    className="accent-teal-700 w-3.5 h-3.5"
                  />
                  אין מייל כרגע (יושלם בהמשך)
                </label>
              </div>
              <Input
                type="email"
                dir="ltr"
                disabled={noEmailYet}
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder={noEmailYet ? "יוגדר בהמשך בתיק הלקוח" : "hr@company.co.il"}
                className="bg-white border-slate-200 text-sm h-9 disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  טלפון (אופציונלי)
                </span>
              </label>
              <Input
                dir="ltr"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="050-0000000"
                className="bg-white border-slate-200 text-sm h-9"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5 text-slate-400" />
                  אתר (אופציונלי)
                </span>
              </label>
              <Input
                dir="ltr"
                value={newWebsite}
                onChange={(e) => setNewWebsite(e.target.value)}
                placeholder="https://company.co.il"
                className="bg-white border-slate-200 text-sm h-9"
              />
            </div>

            {!compact && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  תיאור קצר / הערות (אופציונלי)
                </label>
                <Input
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="תחום פעילות, סניפים עיקריים או הערה למגייסים..."
                  className="bg-white border-slate-200 text-sm h-9"
                />
              </div>
            )}
          </div>

          {createError && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{createError}</span>
              </div>
              {duplicateConflict && (
                <div className="flex items-center gap-2 flex-wrap pt-1">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleSelectExisting(duplicateConflict.id)}
                    className="bg-teal-700 hover:bg-teal-800 text-white h-8 text-xs"
                  >
                    בחר את הלקוח הקיים ({duplicateConflict.name})
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setShowCreateForm(false)
                setCreateError("")
                setDuplicateConflict(null)
              }}
              className="h-9 text-xs border-slate-300 text-slate-600"
            >
              ביטול
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isSubmitting}
              onClick={() => handleCreateEmployer(false)}
              className="h-9 text-xs bg-teal-700 hover:bg-teal-800 text-white gap-1.5 px-4"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  יוצר לקוח...
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  צור ובחר לקוח
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
