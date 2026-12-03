"use client"

import { useMemo, useRef, useState } from "react"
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
  loading?: boolean
}

export function isPlaceholderEmployerEmail(email?: string | null): boolean {
  return Boolean(email && email.endsWith("@placeholder.22jobs.local"))
}

function getEmployerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0] || ""}${parts[1][0] || ""}`
  }
  return name.trim().slice(0, 2) || "לק"
}

export function EmployerPickerCreate({
  employers,
  selectedEmployerId,
  onSelect,
  onEmployerCreated,
  compact = false,
  label = "לקוח / חברה לשיוך המשרות",
  loading = false,
}: EmployerPickerCreateProps) {
  const [isPickerOpen, setIsPickerOpen] = useState(!selectedEmployerId)
  const [searchQuery, setSearchQuery] = useState("")
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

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
      const emailMatch =
        !isPlaceholderEmployerEmail(emp.email) && emp.email?.toLowerCase().includes(q)
      const phoneMatch = emp.phone?.toLowerCase().includes(q)
      return Boolean(nameMatch || emailMatch || phoneMatch)
    })
  }, [sortedEmployers, searchQuery])

  const activeIndex =
    filteredEmployers.length === 0
      ? -1
      : Math.min(Math.max(highlightedIndex, 0), filteredEmployers.length - 1)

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

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      if (filteredEmployers.length === 0) return
      e.preventDefault()
      const nextIdx = activeIndex < filteredEmployers.length - 1 ? activeIndex + 1 : 0
      setHighlightedIndex(nextIdx)
      itemRefs.current[nextIdx]?.scrollIntoView({ block: "nearest" })
      return
    }

    if (e.key === "ArrowUp") {
      if (filteredEmployers.length === 0) return
      e.preventDefault()
      const prevIdx = activeIndex > 0 ? activeIndex - 1 : filteredEmployers.length - 1
      setHighlightedIndex(prevIdx)
      itemRefs.current[prevIdx]?.scrollIntoView({ block: "nearest" })
      return
    }

    if (e.key === "Enter") {
      e.preventDefault()
      if (activeIndex >= 0 && filteredEmployers[activeIndex]) {
        handleSelectExisting(filteredEmployers[activeIndex].id)
      } else if (!loading && filteredEmployers.length === 0 && searchQuery.trim()) {
        openCreateForm()
      }
      return
    }

    if (e.key === "Escape" && selectedEmployer) {
      e.preventDefault()
      setIsPickerOpen(false)
    }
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
  const isSelectedCardVisible = Boolean(selectedEmployer && !isPickerOpen && !showCreateForm)
  const isWaitingForInitialEmployer =
    loading && Boolean(selectedEmployerId) && !selectedEmployer && !isPickerOpen && !showCreateForm

  return (
    <div dir="rtl" className="space-y-3">
      {label && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            {label}
          </span>
          {!showCreateForm && !isSelectedCardVisible && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openCreateForm}
              className="min-h-9 rounded-xl border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 hover:bg-teal-100/80 hover:border-teal-300 text-xs font-semibold gap-1.5 motion-reduce:transition-none"
            >
              <Plus className="w-3.5 h-3.5" />
              לקוח חדש
            </Button>
          )}
        </div>
      )}

      {successBanner && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner("")}
            className="min-h-8 min-w-8 inline-flex items-center justify-center rounded-lg text-emerald-700 hover:text-emerald-900 hover:bg-emerald-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/30"
            aria-label="סגור הודעה"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* שלד טעינה בעת איתור לקוח ראשוני מ-URL */}
      {isWaitingForInitialEmployer && (
        <div
          className="rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 p-4 flex items-center justify-between gap-3"
          aria-busy="true"
          aria-label="טוען פרטי לקוח..."
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-11 h-11 rounded-xl t22-skeleton shrink-0" />
            <div className="space-y-2 flex-1">
              <div className="h-4 w-36 rounded-lg t22-skeleton" />
              <div className="h-3 w-28 rounded-lg t22-skeleton" />
            </div>
          </div>
          <div className="h-10 w-24 rounded-xl t22-skeleton shrink-0" />
        </div>
      )}

      {/* כרטיס לקוח נבחר */}
      {isSelectedCardVisible && selectedEmployer && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800 text-teal-800 dark:text-teal-200 flex items-center justify-center font-semibold text-sm shrink-0">
              {getEmployerInitials(selectedEmployer.name)}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-slate-900 dark:text-slate-100 text-sm truncate">
                  {selectedEmployer.name}
                </span>
                {typeof totalPositions === "number" && (
                  <span className="inline-flex items-center rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-0.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    {typeof activePositions === "number"
                      ? `${activePositions} פעילות מתוך ${totalPositions}`
                      : `${totalPositions} משרות`}
                  </span>
                )}
              </div>
              {(selectedEmployer.email && !isPlaceholderEmployerEmail(selectedEmployer.email)) ||
              selectedEmployer.phone ? (
                <div className="flex items-center gap-3 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                  {selectedEmployer.email && !isPlaceholderEmployerEmail(selectedEmployer.email) && (
                    <span className="inline-flex items-center gap-1 truncate" dir="ltr">
                      <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                      {selectedEmployer.email}
                    </span>
                  )}
                  {selectedEmployer.phone && (
                    <span className="inline-flex items-center gap-1 tabular-nums" dir="ltr">
                      <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                      {selectedEmployer.phone}
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setHighlightedIndex(0)
                setIsPickerOpen(true)
              }}
              className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 text-xs font-semibold gap-1.5 px-3.5 motion-reduce:transition-none"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              החלף לקוח
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openCreateForm}
              className="min-h-11 rounded-xl border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-200 hover:bg-teal-50 text-xs font-semibold gap-1.5 px-3.5 motion-reduce:transition-none"
            >
              <Plus className="w-3.5 h-3.5" />
              לקוח חדש
            </Button>
          </div>
        </div>
      )}

      {/* חיפוש ובחירת לקוח קיים */}
      {(isPickerOpen || (!selectedEmployer && !isWaitingForInitialEmployer)) && !showCreateForm && (
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 space-y-3">
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                role="combobox"
                aria-expanded="true"
                aria-controls="employer-picker-listbox"
                aria-autocomplete="list"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setHighlightedIndex(0)
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="חיפוש לקוח לפי שם חברה, אימייל או טלפון..."
                className="ps-10 pe-9 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm min-h-11 rounded-xl"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("")
                    setHighlightedIndex(0)
                  }}
                  className="absolute end-2 top-1/2 -translate-y-1/2 min-h-8 min-w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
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
                className="min-h-11 rounded-xl border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 hover:bg-teal-100 text-xs font-semibold gap-1.5 px-3.5 shrink-0 motion-reduce:transition-none"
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
                className="min-h-11 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 shrink-0 motion-reduce:transition-none"
              >
                סגור
              </Button>
            )}
          </div>

          <div
            id="employer-picker-listbox"
            role="listbox"
            aria-label="רשימת לקוחות"
            className={`overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-100 dark:border-slate-800 ${
              compact ? "max-h-48" : "max-h-60"
            }`}
          >
            {loading && employers.length === 0 ? (
              <div
                className="p-3.5 space-y-3"
                aria-busy="true"
                aria-label="טוען רשימת לקוחות..."
              >
                {[0, 1, 2].map((item) => (
                  <div key={item} className="flex items-center justify-between gap-3 py-1">
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-40 rounded-lg t22-skeleton" />
                      <div className="h-3 w-28 rounded-lg t22-skeleton" />
                    </div>
                    <div className="h-5 w-16 rounded-full t22-skeleton shrink-0" />
                  </div>
                ))}
              </div>
            ) : filteredEmployers.length === 0 ? (
              <div className="p-5 text-center space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {searchQuery.trim()
                    ? `לא נמצא לקוח התואם ל-"${searchQuery.trim()}"`
                    : "לא נמצאו לקוחות במערכת"}
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={openCreateForm}
                  className="min-h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold gap-1.5 px-4 motion-reduce:transition-none"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {searchQuery.trim()
                    ? `צור לקוח חדש בשם "${searchQuery.trim()}"`
                    : "צור לקוח חדש"}
                </Button>
              </div>
            ) : (
              filteredEmployers.map((emp, idx) => {
                const isSelected = emp.id === selectedEmployerId
                const isHighlighted = idx === activeIndex
                const total = emp._count?.positions
                const active = emp.activePositions
                return (
                  <button
                    key={emp.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el
                    }}
                    role="option"
                    aria-selected={isSelected}
                    type="button"
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectExisting(emp.id)}
                    className={`w-full text-start px-3.5 py-3 flex items-center justify-between gap-3 text-sm transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600/40 ${
                      isSelected
                        ? "bg-teal-50/90 dark:bg-teal-950/50 text-teal-950 dark:text-teal-100 font-semibold"
                        : isHighlighted
                          ? "bg-slate-100/90 dark:bg-slate-800/90 text-slate-900 dark:text-slate-100"
                          : "bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200"
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="truncate">{emp.name}</span>
                        {typeof total === "number" && total > 0 && (
                          <span className="text-xs font-normal text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 rounded-full px-2 py-0.5 tabular-nums">
                            {typeof active === "number" ? `${active}/${total} משרות` : `${total} משרות`}
                          </span>
                        )}
                      </div>
                      {(emp.email && !isPlaceholderEmployerEmail(emp.email)) || emp.phone ? (
                        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 truncate">
                          {emp.email && !isPlaceholderEmployerEmail(emp.email) && (
                            <span className="truncate" dir="ltr">
                              {emp.email}
                            </span>
                          )}
                          {emp.phone && (
                            <span className="tabular-nums shrink-0" dir="ltr">
                              {emp.phone}
                            </span>
                          )}
                        </div>
                      ) : null}
                    </div>
                    {isSelected && (
                      <Check className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* טופס יצירת לקוח חדש במקום */}
      {showCreateForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void handleCreateEmployer(false)
          }}
          className="rounded-2xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 shadow-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/70 dark:border-teal-800 flex items-center justify-center">
                <Building2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                פתיחת לקוח חדש
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(false)
                setCreateError("")
                setDuplicateConflict(null)
              }}
              className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
              aria-label="סגור טופס יצירת לקוח"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2 space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                שם הלקוח / החברה <span className="text-rose-600">*</span>
              </label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="לדוגמה: לוגיסטיקר בע״מ"
                className="bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm min-h-11 rounded-xl"
                autoFocus
              />
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  אימייל איש קשר {!noEmailYet && <span className="text-rose-600">*</span>}
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none rounded-lg px-2 py-1 hover:bg-slate-50 dark:hover:bg-slate-800">
                  <input
                    type="checkbox"
                    checked={noEmailYet}
                    onChange={(e) => {
                      setNoEmailYet(e.target.checked)
                      if (e.target.checked) setCreateError("")
                    }}
                    className="accent-teal-700 w-4 h-4 rounded-lg"
                  />
                  <span>אין מייל כרגע (יושלם בהמשך)</span>
                </label>
              </div>
              <Input
                type="email"
                dir="ltr"
                disabled={noEmailYet}
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder={noEmailYet ? "יוגדר בהמשך בתיק הלקוח" : "hr@company.co.il"}
                className="bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm min-h-11 rounded-xl disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  טלפון (אופציונלי)
                </span>
              </label>
              <Input
                dir="ltr"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="050-0000000"
                className="bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm min-h-11 rounded-xl tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-slate-400" />
                  אתר (אופציונלי)
                </span>
              </label>
              <Input
                dir="ltr"
                value={newWebsite}
                onChange={(e) => setNewWebsite(e.target.value)}
                placeholder="https://company.co.il"
                className="bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm min-h-11 rounded-xl"
              />
            </div>

            {!compact && (
              <div className="sm:col-span-2 space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  תיאור קצר / הערות (אופציונלי)
                </label>
                <Input
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="תחום פעילות, סניפים עיקריים או הערה למגייסים..."
                  className="bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm min-h-11 rounded-xl"
                />
              </div>
            )}
          </div>

          {createError && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 p-3.5 space-y-2.5 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>{createError}</span>
              </div>
              {duplicateConflict && (
                <div className="flex items-center gap-2 flex-wrap pt-1">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleSelectExisting(duplicateConflict.id)}
                    className="min-h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold px-4 motion-reduce:transition-none"
                  >
                    <Check className="w-3.5 h-3.5" />
                    בחר את הלקוח הקיים ({duplicateConflict.name})
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setShowCreateForm(false)
                setCreateError("")
                setDuplicateConflict(null)
              }}
              className="min-h-11 rounded-xl text-xs font-semibold border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 px-4 motion-reduce:transition-none"
            >
              ביטול
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSubmitting}
              className="min-h-11 rounded-xl text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white gap-1.5 px-5 motion-reduce:transition-none"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  יוצר לקוח...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  צור ובחר לקוח
                </>
              )}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
