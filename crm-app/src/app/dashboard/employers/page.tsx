"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Plus, Search, Building2, Phone, Mail, Globe, Briefcase, MessageSquarePlus,
  X, Save, Tag, ChevronLeft, Pencil, Loader2, ImageIcon, ImageOff, ArrowDownAZ
} from "lucide-react"
import { EmployerLogo, EmployerLogoUploader } from "@/components/employer-logo"
import { BrandLoader } from "@/components/brand-loader"

const hebrewCollator = new Intl.Collator("he", { sensitivity: "base", numeric: true })
type LogoFilter = "all" | "with-logo" | "without-logo"

interface Employer {
  id: string
  name: string
  email: string
  phone?: string
  website?: string
  logo?: string
  description?: string
  createdAt: string
  lastPositionUpdate?: string | null
  activePositions?: number
  _count?: {
    positions: number
  }
}

export default function EmployersModernPage() {
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"
  const [employers, setEmployers] = useState<Employer[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [logoFilter, setLogoFilter] = useState<LogoFilter>("all")
  const emptyForm = {
    name: "",
    email: "",
    phone: "",
    website: "",
    description: "",
    logo: ""
  }
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")
  const [formData, setFormData] = useState(emptyForm)

  useEffect(() => {
    fetchEmployers()
  }, [])

  const fetchEmployers = async () => {
    try {
      const response = await fetch("/api/employers")
      if (response.ok) {
        const data = await response.json()
        setEmployers(data)
      }
    } catch (error) {
      console.error("Error fetching employers:", error)
    } finally {
      setLoading(false)
    }
  }

  const closeModal = () => {
    setShowModal(false)
    setEditingId(null)
    setFormData(emptyForm)
    setFormError("")
  }

  const openCreate = () => {
    setEditingId(null)
    setFormData(emptyForm)
    setFormError("")
    setShowModal(true)
  }

  const openEdit = (e: React.MouseEvent, emp: Employer) => {
    e.preventDefault()
    e.stopPropagation()
    setEditingId(emp.id)
    setFormData({
      name: emp.name || "",
      email: emp.email || "",
      phone: emp.phone || "",
      website: emp.website || "",
      description: emp.description || "",
      logo: emp.logo || ""
    })
    setFormError("")
    setShowModal(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError("")

    if (!formData.name.trim() || !formData.email.trim()) {
      setFormError("שם החברה ואימייל הם שדות חובה")
      return
    }

    setSaving(true)
    try {
      const response = await fetch(
        editingId ? `/api/employers/${editingId}` : "/api/employers",
        {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: formData.name.trim(),
            email: formData.email.trim(),
            phone: formData.phone.trim(),
            website: formData.website.trim(),
            description: formData.description.trim(),
            logo: formData.logo.trim() || null
          })
        }
      )

      if (response.ok) {
        closeModal()
        fetchEmployers()
      } else {
        const data = await response.json().catch(() => ({}))
        const apiError = typeof data.error === "string" ? data.error : ""
        if (response.status === 409 || apiError.includes("already exists")) {
          setFormError("האימייל כבר בשימוש אצל מעסיק אחר")
        } else if (apiError.includes("Invalid email")) {
          setFormError("כתובת האימייל אינה תקינה")
        } else {
          setFormError(apiError || "שגיאה בשמירת המעסיק")
        }
      }
    } catch (error) {
      console.error("Error saving employer:", error)
      setFormError("שגיאה בשמירת המעסיק")
    } finally {
      setSaving(false)
    }
  }

  const filteredEmployers = employers
    .filter(emp => {
      const q = search.trim().toLowerCase()
      const matchesSearch = !q || emp.name.toLowerCase().includes(q) ||
        emp.email?.toLowerCase().includes(q) ||
        emp.phone?.includes(q) ||
        emp.website?.toLowerCase().includes(q)
      const matchesLogo = logoFilter === "all" ||
        (logoFilter === "with-logo" ? Boolean(emp.logo) : !emp.logo)
      return matchesSearch && matchesLogo
    })
    .sort((first, second) => hebrewCollator.compare(first.name, second.name))
  const totalPositions = employers.reduce((sum, emp) => sum + (emp._count?.positions || 0), 0)
  const totalActive = employers.reduce((sum, emp) => sum + (emp.activePositions || 0), 0)
  const logoCount = employers.filter((employer) => employer.logo).length

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-screen">
        <BrandLoader
          size="md"
          title="טוען לקוחות ומעסיקים..."
          subtitle="מסנכרן משרות פתוחות ונתוני מעסיקים של 22JOBS"
          rotateTips={false}
        />
      </div>
    )
  }

  return (
    <div className="p-4 md:p-8 max-w-[1600px] mx-auto min-h-screen" style={{ background: 'var(--app-bg)' }}>
      {/* Clean modern header */}
      <div className="t22-card-soft p-6 md:p-7 mb-8 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--brand-primary-50)' }}>
            <Building2 className="h-7 w-7" style={{ color: 'var(--brand-primary)' }} />
          </div>
          <div>
            <h1 className="t22-h1">לקוחות ומעסיקים</h1>
            <p className="t22-sub mt-1">
              ניהול <span className="font-semibold" style={{ color: 'var(--brand-primary)' }}>{employers.length}</span> לקוחות • כל לקוח עם המשרות שלו
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <Link
              href="/dashboard/client-outreach"
              className="t22-btn-outline inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
            >
              <MessageSquarePlus className="h-5 w-5" />
              <span className="hidden sm:inline">גיוס לקוחות חדשים</span>
            </Link>
          )}
          <button
            onClick={openCreate}
            className="t22-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
          >
            <Plus className="h-5 w-5" />
            <span className="hidden sm:inline">הוסף לקוח חדש</span>
          </button>
        </div>
      </div>

      {/* Modern Clean Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5 mb-8">
        {/* Total clients */}
        <div className="t22-card-soft p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--brand-primary-50)' }}>
            <Building2 className="h-6 w-6" style={{ color: 'var(--brand-primary)' }} />
          </div>
          <div>
            <p className="t22-num text-3xl font-bold text-slate-900">{employers.length}</p>
            <p className="text-sm text-slate-500 font-medium">סה״כ לקוחות</p>
          </div>
        </div>

        {/* Active positions */}
        <div className="t22-card-soft p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--brand-teal-50)' }}>
            <Briefcase className="h-6 w-6" style={{ color: 'var(--brand-teal)' }} />
          </div>
          <div>
            <p className="t22-num text-3xl font-bold text-slate-900">
              {totalActive}
            </p>
            <p className="text-sm text-slate-500 font-medium">משרות פעילות</p>
          </div>
        </div>

        {/* Avg positions */}
        <div className="t22-card-soft p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--brand-lavender-50)' }}>
            <Tag className="h-6 w-6" style={{ color: 'var(--brand-lavender)' }} />
          </div>
          <div>
            <p className="t22-num text-3xl font-bold text-slate-900">
              {employers.length > 0 ? Math.round(totalPositions / employers.length) : 0}
            </p>
            <p className="text-sm text-slate-500 font-medium">ממוצע משרות ללקוח</p>
          </div>
        </div>

        {/* New clients */}
        <div className="t22-card-soft p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(16,185,129,0.10)' }}>
            <Plus className="h-6 w-6 text-emerald-600" />
          </div>
          <div>
            <p className="t22-num text-3xl font-bold text-slate-900">
              {employers.filter(emp => {
                const created = new Date(emp.createdAt)
                const weekAgo = new Date()
                weekAgo.setDate(weekAgo.getDate() - 7)
                return created > weekAgo
              }).length}
            </p>
            <p className="text-sm text-slate-500 font-medium">לקוחות חדשים</p>
          </div>
        </div>
      </div>

      {/* Search and logo status filters */}
      <div className="t22-card-soft mb-8 p-3 md:p-4 relative overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 h-5 w-5" style={{ color: 'var(--text-faint)' }} />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חפש לפי שם לקוח, אימייל, טלפון או אתר..."
            className="pr-12 h-12 text-base border border-slate-200 rounded-xl bg-slate-50/50"
          />
          </div>
          <div className="flex items-center gap-2 overflow-x-auto" aria-label="סינון לפי מצב לוגו">
            {([
              { value: "all", label: "הכול", count: employers.length, icon: Building2 },
              { value: "with-logo", label: "יש לוגו", count: logoCount, icon: ImageIcon },
              { value: "without-logo", label: "חסר לוגו", count: employers.length - logoCount, icon: ImageOff },
            ] as const).map(({ value, label, count, icon: Icon }) => (
              <button
                key={value}
                type="button"
                onClick={() => setLogoFilter(value)}
                className={`h-10 px-3 inline-flex items-center gap-2 rounded-lg border text-sm font-semibold whitespace-nowrap transition-colors ${
                  logoFilter === value
                    ? "border-cyan-600 bg-cyan-50 text-cyan-800"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
                <span className="t22-num text-xs opacity-70">{count}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 px-1 text-xs text-slate-500">
          <span>{filteredEmployers.length} תוצאות</span>
          <span className="inline-flex items-center gap-1.5"><ArrowDownAZ className="h-4 w-4" />מיון א-ב</span>
        </div>
      </div>

      {/* Clean Employers Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {filteredEmployers.map((employer) => {
          const positionCount = employer._count?.positions || 0
          const activeCount = employer.activePositions || 0
          return (
          <Link key={employer.id} href={`/dashboard/employers/${employer.id}`} className="h-full">
            <Card className="t22-card-elevated t22-card-soft group p-0 cursor-pointer relative h-full flex flex-col overflow-hidden">
              <div className="p-5 pb-4 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <EmployerLogo name={employer.name} logo={employer.logo} size="md" />
                  <div className="min-w-0">
                    <h3 className="font-bold text-lg text-slate-900 leading-tight truncate">{employer.name}</h3>
                    <p className="text-xs text-slate-400 mt-1">
                      נוסף {new Date(employer.createdAt).toLocaleDateString('he-IL')}
                    </p>
                    {employer.lastPositionUpdate && (
                      <p className="text-xs font-medium mt-0.5" style={{ color: 'var(--brand-primary)' }}>
                        משרות עודכנו {new Date(employer.lastPositionUpdate).toLocaleDateString('he-IL')}
                      </p>
                    )}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={(e) => openEdit(e, employer)}
                  className="hover:bg-teal-50 hover:text-teal-800 flex-shrink-0"
                  title="עריכת מעסיק"
                >
                  <Pencil className="h-4 w-4" />
                  <span className="sr-only">עריכה</span>
                </Button>
              </div>

            <p className="text-sm text-slate-500 px-5 mb-4 line-clamp-2 min-h-[2.5rem]">
              {employer.description || "אין תיאור לחברה"}
            </p>

            <div className="space-y-2 px-5 mb-4">
              <div className="flex items-center gap-2 text-sm min-w-0">
                <Mail className="h-4 w-4 flex-shrink-0" style={{ color: 'var(--brand-primary)' }} />
                <span className="text-slate-600 truncate min-w-0" dir="ltr" title={employer.email}>{employer.email}</span>
              </div>
              {employer.phone && (
                <div className="flex items-center gap-2 text-sm">
                  <Phone className="h-4 w-4" style={{ color: 'var(--brand-teal)' }} />
                  <span className="text-slate-600 t22-num">{employer.phone}</span>
                </div>
              )}
              {employer.website && (
                <div className="flex items-center gap-2 text-sm min-w-0">
                  <Globe className="h-4 w-4 flex-shrink-0" style={{ color: 'var(--brand-lavender)' }} />
                  <span
                    className="truncate min-w-0 text-slate-600"
                    dir="ltr"
                    title={employer.website}
                  >
                    {employer.website.replace(/^https?:\/\//, "")}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between px-5 py-4 border-t border-slate-100 mt-auto bg-slate-50/70">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="t22-pill t22-pill--primary">
                  {positionCount} משרות
                </span>
                <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-full px-2.5 py-1">
                  {activeCount} פעילות
                </span>
              </div>
              <span className="text-blue-600 inline-flex items-center gap-1 text-xs font-semibold">
                לפרטים
                <ChevronLeft className="h-4 w-4" />
              </span>
            </div>
          </Card>
          </Link>
          )
        })}
      </div>

      {filteredEmployers.length === 0 && (
        <Card className="p-16">
          <div className="text-center">
            <Building2 className="h-16 w-16 text-muted-foreground mx-auto mb-4 opacity-30" />
            <h3 className="text-2xl font-bold text-gray-800 mb-2">
              {search.trim() ? "לא נמצאו לקוחות מתאימים" : "אין לקוחות עדיין"}
            </h3>
            <p className="text-muted-foreground text-lg">
              {search.trim() || logoFilter !== "all" ? "נסו לשנות את החיפוש או את מסנן הלוגו" : "התחל בהוספת לקוח ראשון כדי לנהל משרות"}
            </p>
            <Button 
              onClick={openCreate}
              className="mt-6 bg-teal-700 hover:bg-teal-800"
              size="lg"
            >
              <Plus className="ml-2 h-5 w-5" />
              הוסף לקוח ראשון
            </Button>
          </div>
        </Card>
      )}

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50">
          <Card className="p-8 max-w-2xl w-full mx-4 shadow-2xl">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-semibold text-slate-900">
                {editingId ? "עריכת מעסיק" : "הוסף לקוח חדש"}
              </h2>
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={closeModal}
                className="hover:bg-red-50 hover:text-red-600"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
              {formError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {formError}
                </div>
              )}
              <EmployerLogoUploader
                name={formData.name}
                value={formData.logo}
                onChange={(logo) => setFormData({ ...formData, logo })}
              />
              <div>
                <Label htmlFor="name" className="text-lg font-semibold">שם החברה *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="לדוגמה: גוגל ישראל"
                  required
                  className="mt-2 h-12 text-lg"
                />
              </div>

              <div>
                <Label htmlFor="email" className="text-lg font-semibold">אימייל *</Label>
                <Input
                  id="email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  placeholder="contact@example.com"
                  required
                  className="mt-2 h-12 text-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="phone" className="text-lg font-semibold">טלפון</Label>
                  <Input
                    id="phone"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="050-1234567"
                    className="mt-2 h-12 text-lg"
                  />
                </div>

                <div>
                  <Label htmlFor="website" className="text-lg font-semibold">אתר אינטרנט</Label>
                  <Input
                    id="website"
                    value={formData.website}
                    onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                    placeholder="https://example.com"
                    className="mt-2 h-12 text-lg"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="description" className="text-lg font-semibold">תיאור</Label>
                <Textarea
                  id="description"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="תיאור קצר על החברה..."
                  rows={4}
                  className="mt-2 text-lg"
                />
              </div>

              <div className="flex gap-4 pt-4">
                <Button
                  type="submit"
                  disabled={saving}
                  className="flex-1 bg-teal-700 hover:bg-teal-800 h-12 text-base"
                >
                  {saving ? (
                    <Loader2 className="ml-2 h-5 w-5 animate-spin" />
                  ) : (
                    <Save className="ml-2 h-5 w-5" />
                  )}
                  {saving ? "שומר..." : editingId ? "שמור שינויים" : "שמור לקוח"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeModal}
                  className="flex-1 h-14 text-lg hover:bg-gray-100"
                >
                  ביטול
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  )
}
