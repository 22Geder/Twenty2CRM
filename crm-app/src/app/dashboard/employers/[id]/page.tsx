"use client"

import { useEffect, useState, use } from "react"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  Building2, Mail, Phone, Globe, Briefcase, Users, ArrowRight,
  MapPin, Calendar, User, ChevronRight, CheckCircle, Clock, XCircle, Pencil, Save, Loader2, Plus,
  MessageCircle, ExternalLink, Download, Star, TrendingUp, ChevronDown, ChevronUp, X, FileText
} from "lucide-react"
import { EmployerLogo, EmployerLogoUploader } from "@/components/employer-logo"
import { BrandLoader } from "@/components/brand-loader"

interface Employer {
  id: string
  name: string
  email: string
  phone?: string
  website?: string
  logo?: string
  description?: string
  createdAt: string
  positions: Position[]
}

interface Position {
  id: string
  title: string
  location?: string
  active: boolean
  closedAt?: string | null
  createdAt: string
  updatedAt?: string
  applications: Application[]
}

const isPositionLive = (p: Pick<Position, "active" | "closedAt">): boolean =>
  Boolean(p.active && !p.closedAt)

interface Application {
  id: string
  status: string
  appliedAt: string
  matchScore?: number
  candidate: {
    id: string
    name: string
    email?: string
    phone?: string
    city?: string
    currentTitle?: string
  }
}

interface MatchingCandidate {
  id: string
  name: string
  email: string | null
  phone: string | null
  alternatePhone: string | null
  currentTitle: string | null
  yearsOfExperience: number | null
  city?: string | null
  resume?: string | null
  resumeUrl: string | null
  createdAt: string
  matchScore: number
  hasApplied: boolean
  locationMatch?: boolean
  distanceKm?: number | null
  educationStatus?: { level: string; isStudying: boolean; details: string }
  whySuitable?: string[]
  comparisonTags?: Array<{ name: string; type: string; color: string }>
  scoreBreakdown?: {
    location: number
    tags: number
    geminiAI: number
  }
}

// 🔧 Safe encoder
// NOTE: Avoids lookbehind regex (?<!...) for compatibility with older browsers (Safari < 16.4)
const safeEncodeURIComponent = (str: string): string => {
  try {
    const s = String(str || '')
    let sanitized = ''
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i)
      if (code >= 0xD800 && code <= 0xDBFF) {
        const next = s.charCodeAt(i + 1)
        if (next >= 0xDC00 && next <= 0xDFFF) {
          sanitized += s.charAt(i) + s.charAt(i + 1)
          i++
        }
      } else if (code >= 0xDC00 && code <= 0xDFFF) {
        // skip lone low surrogate
      } else {
        sanitized += s.charAt(i)
      }
    }
    return encodeURIComponent(sanitized)
  } catch (e) {
    return encodeURIComponent(String(str || '').replace(/[^\x00-\uFFFF]/g, ''))
  }
}

// 📱 WhatsApp phone normalizer
const normalizePhoneForWhatsApp = (phone: string): string => {
  if (!phone) return ''
  let cleaned = phone.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\s\-\(\)\.\+]/g, '')
  cleaned = cleaned.replace(/\D/g, '')
  if (cleaned.startsWith('972')) return cleaned
  if (cleaned.startsWith('0')) return '972' + cleaned.slice(1)
  return '972' + cleaned
}

type PageProps = {
  params: Promise<{ id: string }>
}

export default function EmployerDetailPage({ params }: PageProps) {
  const resolvedParams = use(params)
  const [employer, setEmployer] = useState<Employer | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  
  // Edit dialog state
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editForm, setEditForm] = useState({
    name: "",
    email: "",
    phone: "",
    website: "",
    description: "",
    logo: ""
  })
  
  // Matching candidates state
  const [positionTab, setPositionTab] = useState<'active' | 'inactive'>('active')
  const [selectedPositionId, setSelectedPositionId] = useState<string | null>(null)
  const [matchingCandidates, setMatchingCandidates] = useState<MatchingCandidate[]>([])
  const [loadingMatches, setLoadingMatches] = useState(false)
  const [expandedCandidate, setExpandedCandidate] = useState<string | null>(null)
  const [rightPanelView, setRightPanelView] = useState<'applications' | 'matches'>('applications')
  const [whatsAppLastSent, setWhatsAppLastSent] = useState<Record<string, string | null>>({})

  useEffect(() => {
    fetchEmployer()
  }, [resolvedParams.id])

  const fetchEmployer = async () => {
    try {
      const response = await fetch(`/api/employers/${resolvedParams.id}`)
      if (response.ok) {
        const data = await response.json()
        setEmployer(data)
        // Initialize edit form with current data
        setEditForm({
          name: data.name || "",
          email: data.email || "",
          phone: data.phone || "",
          website: data.website || "",
          description: data.description || "",
          logo: data.logo || ""
        })
      } else {
        setError("לקוח לא נמצא")
      }
    } catch (err) {
      console.error("Error fetching employer:", err)
      setError("שגיאה בטעינת הלקוח")
    } finally {
      setLoading(false)
    }
  }

  const handleSaveEmployer = async () => {
    if (!employer) return
    
    setSaving(true)
    try {
      const response = await fetch(`/api/employers/${employer.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...editForm,
          logo: editForm.logo.trim() || null
        })
      })
      
      if (response.ok) {
        const updatedEmployer = await response.json()
        setEmployer({ ...employer, ...updatedEmployer })
        setEditDialogOpen(false)
      } else {
        const data = await response.json().catch(() => ({}))
        const apiError = typeof data.error === "string" ? data.error : ""
        if (response.status === 409 || apiError.includes("already exists")) {
          alert("האימייל כבר בשימוש אצל מעסיק אחר")
        } else if (apiError.includes("Invalid email")) {
          alert("כתובת האימייל אינה תקינה")
        } else {
          alert(apiError || "שגיאה בשמירת הפרטים")
        }
      }
    } catch (err) {
      console.error("Error saving employer:", err)
      alert("שגיאה בשמירת הפרטים")
    } finally {
      setSaving(false)
    }
  }

  const handleTogglePosition = async (e: React.MouseEvent, positionId: string, currentActive: boolean) => {
    e.preventDefault()
    e.stopPropagation()
    if (!employer) return
    
    try {
      const response = await fetch(`/api/positions/${positionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !currentActive })
      })
      
      if (response.ok) {
        const nextActive = !currentActive
        // Update local state
        setEmployer({
          ...employer,
          positions: employer.positions.map(p => 
            p.id === positionId
              ? { ...p, active: nextActive, closedAt: nextActive ? null : new Date().toISOString() }
              : p
          )
        })
      } else {
        alert("שגיאה בעדכון המשרה")
      }
    } catch (err) {
      console.error("Error toggling position:", err)
      alert("שגיאה בעדכון המשרה")
    }
  }

  const fetchMatchingCandidates = async (positionId: string) => {
    setSelectedPositionId(positionId)
    setRightPanelView('matches')
    setLoadingMatches(true)
    setExpandedCandidate(null)
    try {
      const response = await fetch(`/api/positions/${positionId}/matching-candidates`)
      if (response.ok) {
        const data = await response.json()
        const candidates = data.candidates || []
        setMatchingCandidates(candidates)
        // Fetch last WhatsApp sent dates
        if (candidates.length > 0) {
          const ids = candidates.map((c: MatchingCandidate) => c.id).join(',')
          try {
            const waRes = await fetch(`/api/whatsapp-log?candidateIds=${ids}`)
            if (waRes.ok) {
              const waData = await waRes.json()
              setWhatsAppLastSent(prev => ({ ...prev, ...waData.lastSentMap }))
            }
          } catch (e) { /* ignore */ }
        }
      } else {
        setMatchingCandidates([])
      }
    } catch (err) {
      console.error("Error fetching matching candidates:", err)
      setMatchingCandidates([])
    } finally {
      setLoadingMatches(false)
    }
  }

  const getWhatsAppLink = (phone: string, candidateName: string, positionTitle: string, positionLocation?: string): string => {
    const normalizedPhone = normalizePhoneForWhatsApp(phone)
    let message = `היי ${candidateName}! 👋\n\nאני מטוונטי טו ג'ובס, ויש לי משרה שיכולה להתאים לך:`
    message += `\n\n🎯 *${positionTitle}*`
    if (employer) message += `\n🏢 *חברה:* ${employer.name}`
    if (positionLocation) message += `\n📍 *מיקום:* ${positionLocation}`
    message += `\n\nאשמח לדבר איתך ולספר עוד!\nמה אומרת/אומר? 😊`
    return `https://wa.me/${normalizedPhone}?text=${safeEncodeURIComponent(message)}`
  }

  const logWhatsAppSend = async (candidateId: string, candidateName: string, candidatePhone: string, positionId?: string, positionTitle?: string) => {
    try {
      await fetch('/api/whatsapp-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateId,
          candidateName,
          candidatePhone,
          positionId,
          positionTitle,
          employerName: employer?.name,
        }),
      })
      setWhatsAppLastSent(prev => ({ ...prev, [candidateId]: new Date().toISOString() }))
    } catch (e) { /* ignore */ }
  }

  const formatLastSent = (dateStr: string | null | undefined): string => {
    if (!dateStr) return ''
    const date = new Date(dateStr)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    if (diffMins < 1) return 'עכשיו'
    if (diffMins < 60) return `לפני ${diffMins} דק׳`
    const diffHours = Math.floor(diffMins / 60)
    if (diffHours < 24) return `לפני ${diffHours} שע׳`
    const diffDays = Math.floor(diffHours / 24)
    if (diffDays === 1) return 'אתמול'
    if (diffDays < 7) return `לפני ${diffDays} ימים`
    return date.toLocaleDateString('he-IL')
  }

  const getMatchScoreColor = (score: number) => {
    if (score >= 80) return 'text-green-700 bg-green-50 border-green-200'
    if (score >= 60) return 'text-blue-700 bg-blue-50 border-blue-200'
    if (score >= 40) return 'text-yellow-700 bg-yellow-50 border-yellow-200'
    return 'text-gray-600 bg-gray-50 border-gray-200'
  }

  const getCvSummary = (candidate: MatchingCandidate): string => {
    if (candidate.resume) {
      return candidate.resume.length > 500 ? candidate.resume.substring(0, 500) + '...' : candidate.resume
    }
    return ''
  }

  const selectedPosition = employer?.positions.find(p => p.id === selectedPositionId)

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      NEW: "bg-blue-100 text-blue-700 border-blue-300",
      REVIEWING: "bg-yellow-100 text-yellow-700 border-yellow-300",
      PHONE_SCREEN: "bg-purple-100 text-purple-700 border-purple-300",
      INTERVIEW: "bg-orange-100 text-orange-700 border-orange-300",
      OFFER: "bg-teal-100 text-teal-700 border-teal-300",
      HIRED: "bg-green-100 text-green-700 border-green-300",
      REJECTED: "bg-red-100 text-red-700 border-red-300",
    }
    return colors[status] || "bg-gray-100 text-gray-700 border-gray-300"
  }

  const getStatusLabel = (status: string) => {
    const labels: Record<string, string> = {
      NEW: "חדש",
      REVIEWING: "בבדיקה",
      PHONE_SCREEN: "שיחת טלפון",
      INTERVIEW: "ראיון",
      OFFER: "הצעה",
      HIRED: "התקבל",
      REJECTED: "נדחה",
    }
    return labels[status] || status
  }

  const getStatusIcon = (status: string) => {
    if (status === "HIRED") return <CheckCircle className="h-4 w-4" />
    if (status === "REJECTED") return <XCircle className="h-4 w-4" />
    return <Clock className="h-4 w-4" />
  }

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-screen">
        <BrandLoader
          size="md"
          title="טוען פרטי לקוח..."
          subtitle="מסנכרן משרות פעילות ומועמדים שנשלחו"
          rotateTips={false}
        />
      </div>
    )
  }

  if (error || !employer) {
    return (
      <div className="p-8">
        <Card className="p-8 text-center">
          <Building2 className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h2 className="text-xl font-bold text-gray-800 mb-2">{error || "לקוח לא נמצא"}</h2>
          <Link href="/dashboard/employers">
            <Button className="mt-4">חזור ללקוחות</Button>
          </Link>
        </Card>
      </div>
    )
  }

  // Calculate stats
  const totalPositions = employer.positions.length
  const activePositionsList = employer.positions.filter(isPositionLive)
  const inactivePositionsList = employer.positions.filter(p => !isPositionLive(p))
  const activePositions = activePositionsList.length
  const displayedPositions = positionTab === 'active' ? activePositionsList : inactivePositionsList
  const totalCandidates = employer.positions.reduce((sum, p) => sum + p.applications.length, 0)
  const hiredCandidates = employer.positions.reduce(
    (sum, p) => sum + p.applications.filter(a => a.status === "HIRED").length, 0
  )

  // Flatten all applications for the summary table
  const allApplications = employer.positions.flatMap(position => 
    position.applications.map(app => ({
      ...app,
      positionTitle: position.title,
      positionId: position.id
    }))
  ).sort((a, b) => new Date(b.appliedAt).getTime() - new Date(a.appliedAt).getTime())

  return (
    <div className="p-6 md:p-8 max-w-[1600px] mx-auto min-h-screen">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 mb-6">

        <div className="relative">
          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-slate-500 mb-4">
            <Link href="/dashboard/employers" className="hover:text-teal-700 transition-colors">
              לקוחות
            </Link>
            <ChevronRight className="h-4 w-4" />
            <span className="text-slate-900">{employer.name}</span>
          </div>

          <div className="flex items-start justify-between">
            <div className="flex items-center gap-4">
              <EmployerLogo name={employer.name} logo={employer.logo} size="xl" className="shadow-sm" />
              <div>
                <h1 className="text-3xl font-semibold text-slate-900">{employer.name}</h1>
                <div className="flex items-center gap-4 mt-2">
                  {employer.email && (
                    <span className="flex items-center gap-1 text-slate-600">
                      <Mail className="h-4 w-4 text-teal-700" />
                      {employer.email}
                    </span>
                  )}
                  {employer.phone && (
                    <span className="flex items-center gap-1 text-slate-600">
                      <Phone className="h-4 w-4 text-emerald-600" />
                      {employer.phone}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button className="bg-teal-700 hover:bg-teal-800 text-white" onClick={() => setEditDialogOpen(true)}>
                <Pencil className="ml-2 h-4 w-4" />
                עריכת פרטים
              </Button>
              <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
                <DialogContent className="max-w-md">
                  <div dir="rtl">
                  <DialogHeader>
                    <DialogTitle className="text-right">עריכת פרטי לקוח</DialogTitle>
                    <DialogDescription className="text-right">
                      עדכן את פרטי הקשר של הלקוח
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <EmployerLogoUploader
                      name={editForm.name}
                      value={editForm.logo}
                      onChange={(logo) => setEditForm({ ...editForm, logo })}
                    />
                    <div className="space-y-2">
                      <Label htmlFor="name">שם הלקוח</Label>
                      <Input
                        id="name"
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                        placeholder="שם הלקוח"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="email">אימייל</Label>
                      <Input
                        id="email"
                        type="email"
                        value={editForm.email}
                        onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                        placeholder="email@example.com"
                        dir="ltr"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone">טלפון</Label>
                      <Input
                        id="phone"
                        value={editForm.phone}
                        onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                        placeholder="050-0000000"
                        dir="ltr"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="website">אתר אינטרנט</Label>
                      <Input
                        id="website"
                        value={editForm.website}
                        onChange={(e) => setEditForm({ ...editForm, website: e.target.value })}
                        placeholder="https://example.com"
                        dir="ltr"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="description">תיאור</Label>
                      <Textarea
                        id="description"
                        value={editForm.description}
                        onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                        placeholder="תיאור הלקוח..."
                        rows={3}
                      />
                    </div>
                  </div>
                  <DialogFooter className="flex justify-start gap-2">
                    <Button
                      onClick={handleSaveEmployer}
                      disabled={saving}
                      className="bg-teal-700 hover:bg-teal-800"
                    >
                      {saving ? (
                        <>
                          <Loader2 className="ml-2 h-4 w-4 animate-spin" />
                          שומר...
                        </>
                      ) : (
                        <>
                          <Save className="ml-2 h-4 w-4" />
                          שמור שינויים
                        </>
                      )}
                    </Button>
                    <Button variant="outline" onClick={() => setEditDialogOpen(false)}>
                      ביטול
                    </Button>
                  </DialogFooter>
                  </div>
                </DialogContent>
              </Dialog>
              <Link href="/dashboard/employers">
                <Button variant="outline" className="border-slate-300 text-slate-700 hover:bg-slate-50">
                  <ArrowRight className="ml-2 h-4 w-4" />
                  חזור ללקוחות
                </Button>
              </Link>
            </div>
          </div>

          {employer.description && (
            <p className="text-slate-600 mt-4 max-w-2xl">{employer.description}</p>
          )}
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Card className="p-5 border border-slate-200 bg-white shadow-sm">
          <div className="relative flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">סה״כ משרות</p>
              <p className="text-3xl font-semibold text-slate-900 mt-1 tabular-nums">{totalPositions}</p>
            </div>
            <Briefcase className="h-6 w-6 text-slate-400" />
          </div>
        </Card>

        <Card className="p-5 border border-slate-200 bg-white shadow-sm">
          <div className="relative flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">משרות פעילות</p>
              <p className="text-3xl font-semibold text-slate-900 mt-1 tabular-nums">{activePositions}</p>
            </div>
            <CheckCircle className="h-6 w-6 text-slate-400" />
          </div>
        </Card>

        <Card className="p-5 border border-slate-200 bg-white shadow-sm">
          <div className="relative flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">מועמדים שהגישו</p>
              <p className="text-3xl font-semibold text-slate-900 mt-1 tabular-nums">{totalCandidates}</p>
            </div>
            <Users className="h-6 w-6 text-slate-400" />
          </div>
        </Card>

        <Card className="p-5 border border-slate-200 bg-white shadow-sm">
          <div className="relative flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">התקבלו לעבודה</p>
              <p className="text-3xl font-semibold text-slate-900 mt-1 tabular-nums">{hiredCandidates}</p>
            </div>
            <CheckCircle className="h-6 w-6 text-slate-400" />
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Positions List */}
        <div className="col-span-1">
          <Card className="border border-slate-200 shadow-sm overflow-hidden">
            <CardHeader className="bg-slate-50 border-b border-slate-200 text-slate-900 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="flex items-center gap-2">
                  <Briefcase className="h-5 w-5" />
                  משרות ({activePositions})
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <Link href={`/dashboard/positions/bulk-upload?employerId=${employer.id}`}>
                    <Button size="sm" variant="secondary" className="bg-white hover:bg-slate-100 text-teal-800 border border-teal-200">
                      <FileText className="h-3.5 w-3.5 ml-1" />
                      עדכון מקובץ
                    </Button>
                  </Link>
                  <Link href={`/dashboard/positions/new?employerId=${employer.id}`}>
                    <Button size="sm" variant="secondary" className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-200">
                      <Plus className="h-4 w-4 ml-1" />
                      חדשה
                    </Button>
                  </Link>
                </div>
              </div>
              {inactivePositionsList.length > 0 && (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-1">
                  <button
                    type="button"
                    onClick={() => setPositionTab('active')}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      positionTab === 'active'
                        ? 'bg-white text-teal-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    פעילות ({activePositions})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPositionTab('inactive')}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      positionTab === 'inactive'
                        ? 'bg-white text-slate-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    לא פעילות / ארכיון ({inactivePositionsList.length})
                  </button>
                </div>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {displayedPositions.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">
                  <Briefcase className="h-12 w-12 mx-auto mb-2 opacity-30" />
                  <p>{positionTab === 'active' ? 'אין משרות פעילות ללקוח זה' : 'אין משרות בארכיון'}</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {displayedPositions.map((position) => {
                    const live = isPositionLive(position)
                    return (
                    <div 
                      key={position.id} 
                      className={`p-4 transition-colors cursor-pointer ${
                        selectedPositionId === position.id ? 'bg-teal-50 border-r-4 border-teal-700' : 'hover:bg-slate-50'
                      }`}
                      onClick={() => fetchMatchingCandidates(position.id)}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <h3 className={`font-semibold ${selectedPositionId === position.id ? 'text-teal-700' : 'text-slate-800'}`}>{position.title}</h3>
                          {position.location && (
                            <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1">
                              <MapPin className="h-3 w-3" />
                              {position.location}
                            </p>
                          )}
                        </div>
                        <button
                          onClick={(e) => handleTogglePosition(e, position.id, live)}
                          className={`px-2 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                            live 
                              ? "bg-green-100 text-green-700 hover:bg-green-200" 
                              : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                          }`}
                        >
                          {live ? "פעילה" : "סגורה"}
                        </button>
                      </div>
                      <div className="flex items-center gap-3 mt-2">
                        <Link 
                          href={`/dashboard/positions/${position.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="text-xs text-teal-700 hover:underline flex items-center gap-1"
                        >
                          <ExternalLink className="h-3 w-3" />
                          פתח משרה
                        </Link>
                        <Badge variant="outline" className="text-xs">
                          {position.applications.length} מועמדים
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          עודכן {new Date(position.updatedAt || position.createdAt).toLocaleDateString('he-IL')}
                        </span>
                      </div>
                    </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Panel - Applications or Matching Candidates */}
        <div className="col-span-2">
          {/* Panel Toggle */}
          <div className="flex items-center gap-2 mb-4">
            <Button
              variant={rightPanelView === 'applications' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setRightPanelView('applications')}
              className={rightPanelView === 'applications' ? 'bg-teal-700 hover:bg-teal-800' : ''}
            >
              <Users className="h-4 w-4 ml-2" />
              מועמדים שהגישו ({totalCandidates})
            </Button>
            <Button
              variant={rightPanelView === 'matches' ? 'default' : 'outline'}
              size="sm"
              onClick={() => {
                if (selectedPositionId) {
                  setRightPanelView('matches')
                } else if (activePositionsList.length > 0) {
                  fetchMatchingCandidates(activePositionsList[0].id)
                }
              }}
              className={rightPanelView === 'matches' ? 'bg-teal-700 hover:bg-teal-800' : ''}
            >
              <TrendingUp className="h-4 w-4 ml-2" />
              מועמדים מתאימים {matchingCandidates.length > 0 && `(${matchingCandidates.length})`}
            </Button>
          </div>

          {/* Matching Candidates View */}
          {rightPanelView === 'matches' && (
            <Card className="border border-slate-200 shadow-sm overflow-hidden">
              <CardHeader className="bg-slate-50 border-b border-slate-200 text-slate-900">
                <CardTitle className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5" />
                    {selectedPosition ? (
                      <span>מועמדים מתאימים ל: {selectedPosition.title}</span>
                    ) : (
                      <span>בחר משרה מהרשימה</span>
                    )}
                  </div>
                  {matchingCandidates.length > 0 && (
                    <Badge className="bg-white text-slate-700 border border-slate-200 text-base px-3">
                      {matchingCandidates.length}
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {!selectedPositionId ? (
                  <div className="p-8 text-center text-muted-foreground">
                    <Briefcase className="h-12 w-12 mx-auto mb-2 opacity-30" />
                    <p>לחץ על משרה ברשימה כדי לראות מועמדים מתאימים</p>
                  </div>
                ) : loadingMatches ? (
                  <div className="p-8 text-center">
                    <Loader2 className="h-8 w-8 animate-spin text-teal-700 mx-auto mb-3" />
                    <p className="text-muted-foreground">מחפש מועמדים מתאימים עם AI...</p>
                    <p className="text-xs text-gray-400 mt-1">50% מיקום | 25% תגיות | 25% AI Gemini</p>
                  </div>
                ) : matchingCandidates.length === 0 ? (
                  <div className="p-8 text-center text-muted-foreground">
                    <Users className="h-12 w-12 mx-auto mb-2 opacity-30" />
                    <p>לא נמצאו מועמדים מתאימים</p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[70vh] overflow-y-auto">
                    {matchingCandidates.slice(0, 30).map((candidate) => (
                      <div key={candidate.id} className="transition-colors">
                        {/* Candidate Row */}
                        <div 
                          className={`p-4 cursor-pointer hover:bg-slate-50 ${expandedCandidate === candidate.id ? 'bg-orange-50' : ''}`}
                          onClick={() => setExpandedCandidate(expandedCandidate === candidate.id ? null : candidate.id)}
                        >
                          <div className="flex items-center gap-4">
                            {/* Avatar + Info */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <h4 className="font-semibold text-slate-800 truncate">{candidate.name}</h4>
                                {candidate.hasApplied && (
                                  <Badge className="bg-green-100 text-green-700 text-xs">הגיש</Badge>
                                )}
                              </div>
                              <div className="flex items-center gap-3 mt-1">
                                {candidate.currentTitle && (
                                  <span className="text-sm text-gray-600">{candidate.currentTitle}</span>
                                )}
                                {candidate.city && (
                                  <span className="text-xs text-gray-500 flex items-center gap-1">
                                    <MapPin className="h-3 w-3" />
                                    {candidate.city}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Match Score */}
                            <div className={`${getMatchScoreColor(candidate.matchScore)} rounded-lg px-3 py-2 text-center border min-w-[65px]`}>
                              <div className="text-xl font-bold leading-none">{candidate.matchScore}%</div>
                              <div className="text-[10px] font-medium mt-0.5">התאמה</div>
                            </div>

                            {/* WhatsApp Button */}
                            {candidate.phone && selectedPosition && (
                              <div className="flex flex-col items-center gap-0.5">
                                <a
                                  href={getWhatsAppLink(candidate.phone, candidate.name, selectedPosition.title, selectedPosition.location)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    logWhatsAppSend(candidate.id, candidate.name, candidate.phone!, selectedPositionId || undefined, selectedPosition.title)
                                  }}
                                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-white bg-emerald-600 hover:bg-emerald-700 transition-all text-sm font-semibold whitespace-nowrap"
                                >
                                  <MessageCircle className="h-4 w-4" />
                                  <span>וואטסאפ</span>
                                </a>
                                {whatsAppLastSent[candidate.id] && (
                                  <span className="text-[10px] text-orange-600 font-medium whitespace-nowrap">
                                    📤 {formatLastSent(whatsAppLastSent[candidate.id])}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Expand arrow */}
                            {expandedCandidate === candidate.id ? (
                              <ChevronUp className="h-5 w-5 text-gray-400 flex-shrink-0" />
                            ) : (
                              <ChevronDown className="h-5 w-5 text-gray-400 flex-shrink-0" />
                            )}
                          </div>
                        </div>

                        {/* Expanded CV Summary */}
                        {expandedCandidate === candidate.id && (
                          <div className="px-4 pb-4 bg-slate-50 border-t border-slate-200">
                            <div className="grid grid-cols-2 gap-4 pt-4">
                              {/* Left: Contact + AI Info */}
                              <div className="space-y-3">
                                {/* Contact */}
                                <div className="bg-white rounded-lg p-3 border shadow-sm">
                                  <h5 className="font-semibold text-sm text-slate-700 mb-2 flex items-center gap-1">
                                    <Phone className="h-3.5 w-3.5" />
                                    פרטי קשר
                                  </h5>
                                  <div className="space-y-1 text-sm">
                                    {candidate.phone && (
                                      <a href={`tel:${candidate.phone}`} className="flex items-center gap-2 text-gray-600 hover:text-blue-600" dir="ltr">
                                        <Phone className="h-3 w-3" /> {candidate.phone}
                                      </a>
                                    )}
                                    {candidate.alternatePhone && (
                                      <a href={`tel:${candidate.alternatePhone}`} className="flex items-center gap-2 text-gray-600 hover:text-blue-600" dir="ltr">
                                        <Phone className="h-3 w-3" /> {candidate.alternatePhone}
                                      </a>
                                    )}
                                    {candidate.email && (
                                      <a href={`mailto:${candidate.email}`} className="flex items-center gap-2 text-gray-600 hover:text-blue-600" dir="ltr">
                                        <Mail className="h-3 w-3" /> {candidate.email}
                                      </a>
                                    )}
                                  </div>
                                </div>

                                {/* Score breakdown */}
                                {candidate.scoreBreakdown && (
                                  <div className="bg-white rounded-lg p-3 border shadow-sm">
                                    <h5 className="font-semibold text-sm text-slate-700 mb-2 flex items-center gap-1">
                                      <TrendingUp className="h-3.5 w-3.5" />
                                      פירוט ציון
                                    </h5>
                                    <div className="space-y-2 text-xs">
                                      <div className="flex justify-between items-center">
                                        <span>📍 מיקום (50%)</span>
                                        <span className="font-bold">{candidate.scoreBreakdown.location}/50</span>
                                      </div>
                                      <div className="w-full bg-gray-200 rounded-full h-1.5">
                                        <div className="bg-green-500 h-1.5 rounded-full" style={{ width: `${(candidate.scoreBreakdown.location / 50) * 100}%` }} />
                                      </div>
                                      <div className="flex justify-between items-center">
                                        <span>🏷️ תגיות (25%)</span>
                                        <span className="font-bold">{candidate.scoreBreakdown.tags}/25</span>
                                      </div>
                                      <div className="w-full bg-gray-200 rounded-full h-1.5">
                                        <div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${(candidate.scoreBreakdown.tags / 25) * 100}%` }} />
                                      </div>
                                      <div className="flex justify-between items-center">
                                        <span>🤖 AI (25%)</span>
                                        <span className="font-bold">{candidate.scoreBreakdown.geminiAI}/25</span>
                                      </div>
                                      <div className="w-full bg-gray-200 rounded-full h-1.5">
                                        <div className="bg-purple-500 h-1.5 rounded-full" style={{ width: `${(candidate.scoreBreakdown.geminiAI / 25) * 100}%` }} />
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Education */}
                                {candidate.educationStatus?.details && (
                                  <div className="flex items-center gap-2 text-sm text-amber-700 bg-amber-50 px-3 py-2 rounded-lg border border-amber-200">
                                    <span>🎓</span>
                                    <span>{candidate.educationStatus.details}</span>
                                  </div>
                                )}
                              </div>

                              {/* Right: CV Summary + Why Suitable */}
                              <div className="space-y-3">
                                {/* Why Suitable */}
                                {candidate.whySuitable && candidate.whySuitable.length > 0 && (
                                  <div className="bg-emerald-50 rounded-lg p-3 border border-emerald-200">
                                    <h5 className="font-semibold text-sm text-green-800 mb-2">💡 למה מתאים למשרה:</h5>
                                    <ul className="space-y-1">
                                      {(Array.isArray(candidate.whySuitable) ? candidate.whySuitable : [candidate.whySuitable]).map((reason: string, idx: number) => (
                                        <li key={idx} className="text-xs text-green-700 flex items-start gap-1">
                                          <span className="mt-0.5">•</span>
                                          <span>{reason}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {/* CV Summary */}
                                {getCvSummary(candidate) && (
                                  <div className="bg-white rounded-lg p-3 border shadow-sm">
                                    <h5 className="font-semibold text-sm text-slate-700 mb-2 flex items-center gap-1">
                                      <FileText className="h-3.5 w-3.5" />
                                      תקציר קורות חיים
                                    </h5>
                                    <p className="text-xs text-gray-600 whitespace-pre-wrap leading-relaxed" dir="auto">
                                      {getCvSummary(candidate)}
                                    </p>
                                  </div>
                                )}

                                {/* Comparison Tags */}
                                {candidate.comparisonTags && candidate.comparisonTags.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {candidate.comparisonTags.slice(0, 15).map((tag, idx) => (
                                      <span
                                        key={idx}
                                        className="text-[10px] px-2 py-0.5 rounded-full font-medium"
                                        style={{
                                          backgroundColor: `${tag.color}20`,
                                          color: tag.color,
                                          border: `1px solid ${tag.color}40`
                                        }}
                                      >
                                        {tag.name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Action Buttons */}
                            <div className="flex items-center gap-2 mt-4 pt-3 border-t border-orange-200">
                              <Link href={`/dashboard/candidates/${candidate.id}`} onClick={(e) => e.stopPropagation()}>
                                <Button size="sm" variant="outline" className="border-teal-700 text-teal-700 hover:bg-teal-50">
                                  <ExternalLink className="h-3.5 w-3.5 ml-1" />
                                  צפה במועמד
                                </Button>
                              </Link>
                              {candidate.resumeUrl && (
                                <a href={candidate.resumeUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                                  <Button size="sm" variant="outline">
                                    <Download className="h-3.5 w-3.5 ml-1" />
                                    קורות חיים
                                  </Button>
                                </a>
                              )}
                              {candidate.phone && selectedPosition && (
                                <a
                                  href={getWhatsAppLink(candidate.phone, candidate.name, selectedPosition.title, selectedPosition.location)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    logWhatsAppSend(candidate.id, candidate.name, candidate.phone!, selectedPositionId || undefined, selectedPosition.title)
                                  }}
                                >
                                  <Button size="sm" className="bg-green-600 hover:bg-green-700 text-white">
                                    <MessageCircle className="h-3.5 w-3.5 ml-1" />
                                    וואטסאפ למשרה
                                  </Button>
                                </a>
                              )}
                              {whatsAppLastSent[candidate.id] && (
                                <span className="text-xs text-orange-600 font-medium flex items-center gap-1">
                                  📤 נשלח {formatLastSent(whatsAppLastSent[candidate.id])}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Applications View */}
          {rightPanelView === 'applications' && (
          <Card className="border border-slate-200 shadow-sm overflow-hidden">
            <CardHeader className="bg-slate-50 border-b border-slate-200 text-slate-900">
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                מועמדים שהגישו ({totalCandidates})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {allApplications.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">
                  <Users className="h-12 w-12 mx-auto mb-2 opacity-30" />
                  <p>אין מועמדים שהגישו למשרות</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="bg-slate-50 border-b">
                      <tr>
                        <th className="text-right p-4 font-semibold text-slate-700">מועמד</th>
                        <th className="text-right p-4 font-semibold text-slate-700">משרה</th>
                        <th className="text-right p-4 font-semibold text-slate-700">סטטוס</th>
                        <th className="text-right p-4 font-semibold text-slate-700">התאמה</th>
                        <th className="text-right p-4 font-semibold text-slate-700">תאריך</th>
                        <th className="text-right p-4 font-semibold text-slate-700">פעולות</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {allApplications.map((app) => (
                        <tr key={app.id} className="hover:bg-slate-50 transition-colors">
                          <td className="p-4">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 bg-slate-200 rounded-full flex items-center justify-center">
                                <User className="h-5 w-5 text-slate-600" />
                              </div>
                              <div>
                                <p className="font-medium text-slate-800">{app.candidate.name}</p>
                                {app.candidate.currentTitle && (
                                  <p className="text-sm font-medium text-teal-700">{app.candidate.currentTitle}</p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="p-4">
                            <Link 
                              href={`/dashboard/positions/${app.positionId}`}
                              className="text-teal-700 hover:underline font-medium"
                            >
                              {app.positionTitle}
                            </Link>
                          </td>
                          <td className="p-4">
                            <Badge className={`${getStatusColor(app.status)} flex items-center gap-1 w-fit`}>
                              {getStatusIcon(app.status)}
                              {getStatusLabel(app.status)}
                            </Badge>
                          </td>
                          <td className="p-4">
                            {app.matchScore !== null && app.matchScore !== undefined ? (
                              <div className="flex items-center gap-2">
                                <div className="w-16 bg-slate-200 rounded-full h-2">
                                  <div 
                                    className="bg-teal-600 rounded-full h-2"
                                    style={{ width: `${Math.min(app.matchScore, 100)}%` }}
                                  />
                                </div>
                                <span className="text-sm font-semibold text-slate-700">{app.matchScore}%</span>
                              </div>
                            ) : (
                              <span className="text-sm text-slate-500">-</span>
                            )}
                          </td>
                          <td className="p-4">
                            <span className="text-sm font-medium text-slate-700 flex items-center gap-1">
                              <Calendar className="h-3 w-3 text-teal-700" />
                              {new Date(app.appliedAt).toLocaleDateString('he-IL')}
                            </span>
                          </td>
                          <td className="p-4">
                            <Link href={`/dashboard/candidates/${app.candidate.id}`}>
                              <Button variant="outline" size="sm" className="border-teal-700 text-teal-700 hover:bg-teal-50">
                                צפה
                              </Button>
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
          )}
        </div>
      </div>
    </div>
  )
}
