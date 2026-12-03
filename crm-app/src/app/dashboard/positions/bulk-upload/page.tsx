'use client'

import { Suspense, useState, useRef, useEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useDropzone } from 'react-dropzone'
import {
  Upload, FileText, CheckCircle2, XCircle, Loader2,
  MapPin, Briefcase, Building2, AlertCircle,
  ChevronDown, ChevronUp, Edit3, Trash2, Plus,
  Sparkles, SkipForward, Save, RefreshCw, FileSpreadsheet,
  FileType, FileType2, Inbox, Merge, Check, ExternalLink
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { EmployerPickerCreate, type EmployerOption } from '@/components/employer-picker-create'
import { assessMatchingReadiness } from '@/lib/matching-engine'

// ── Types ────────────────────────────────────────────────
type DuplicateHandlingMode = 'update' | 'create' | 'skip'

interface JobReadinessSummary {
  ready: boolean
  role: {
    ok: boolean
    labels: string[]
  }
  geography: {
    ok: boolean
    cities: string[]
    measurableCities: string[]
    shuttleCities: string[]
    nationwide: boolean
    remote: boolean
    radiusKm: number
  }
  requirements: {
    ok: boolean
    total: number
    marked: number
  }
  issues: string[]
}

interface ParsedJob {
  title: string
  location: string
  description: string
  requirements: string
  employmentType: string
  salaryRange: string
  workHours: string
  benefits: string
  transportation: string
  contactName: string
  contactEmail?: string
  tags: string[]
  suggestedTags: string[]
  openings: number
  originalText: string
  confidence: number
  rejectedTags?: string[]
  warnings?: string[]
  duplicate?: { id: string; title: string; active: boolean } | null
  readiness?: JobReadinessSummary
}

interface JobCard {
  id: string
  parsed: ParsedJob
  status: 'pending' | 'editing' | 'confirmed' | 'skipped' | 'saved' | 'updated' | 'duplicate' | 'error'
  duplicateAction: DuplicateHandlingMode
  savedPositionId?: string
  error?: string
  editData?: Partial<ParsedJob>
}

interface UploadedFileEntry {
  id: string
  fileName: string
  chars: number
  text: string
  error?: string
}

interface ExtractedFileApiItem {
  fileName: string
  chars: number
  text: string
  error?: string
}

interface BulkSaveResultItem {
  id: string
  title: string
  status: 'saved' | 'updated' | 'duplicate' | 'error'
  error?: string
}

interface SaveSummary {
  saved: number
  updated: number
  duplicates: number
  failed: number
}

interface EmployerPositionBrief {
  id: string
  title: string
  location?: string | null
  active: boolean
}

// ── Constants ────────────────────────────────────────────
const EMPLOYMENT_TYPES = [
  'משרה מלאה', 'משרה חלקית', 'חוזה', 'זמני', 'לא צוין'
]

function computeJobReadiness(job: ParsedJob): JobReadinessSummary {
  const r = assessMatchingReadiness({
    title: job.title,
    location: job.location || null,
    description: job.description || null,
    requirements: job.requirements || null,
    workHours: job.workHours || null,
    transportation: job.transportation || null,
    tags: (job.tags || []).map((name) => ({ name })),
  })
  return {
    ready: r.ready,
    role: { ok: r.roleRecognized, labels: r.roleLabels },
    geography: {
      ok: r.geography.ok,
      cities: r.geography.cities,
      measurableCities: r.geography.measurableCities,
      shuttleCities: r.geography.shuttleCities,
      nationwide: r.geography.nationwide,
      remote: r.geography.remote,
      radiusKm: r.geography.radiusKm,
    },
    requirements: {
      ok: r.requirementsTotal > 0,
      total: r.requirementsTotal,
      marked: r.requirementsMarked,
    },
    issues: r.issues,
  }
}

function appendTextSegments(currentText: string, newSegments: string[]): string {
  const cleanSegments = newSegments.map((s) => s.trim()).filter(Boolean)
  if (cleanSegments.length === 0) return currentText
  const joinedNew = cleanSegments.join('\n\n---\n\n')
  if (!currentText.trim()) return joinedNew
  return `${currentText.trim()}\n\n---\n\n${joinedNew}`
}

function removeTextSegment(currentText: string, segmentToRemove: string): string {
  const cleanSegment = segmentToRemove.trim()
  if (!cleanSegment || !currentText.trim()) return currentText
  const idx = currentText.indexOf(cleanSegment)
  if (idx === -1) return currentText

  const before = currentText.slice(0, idx).replace(/(?:\s*\n---\n\s*|\s*---\s*)$/, '').trim()
  const after = currentText.slice(idx + cleanSegment.length).replace(/^(?:\s*\n---\n\s*|\s*---\s*)/, '').trim()

  if (before && after) return `${before}\n\n---\n\n${after}`
  return before || after
}

export default function BulkPositionsPage() {
  return (
    <Suspense
      fallback={
        <div dir="rtl" className="min-h-screen p-8 flex items-center justify-center text-slate-500 gap-2">
          <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
          <span>טוען מסך עדכון משרות...</span>
        </div>
      }
    >
      <BulkPositionsContent />
    </Suspense>
  )
}

function BulkPositionsContent() {
  const searchParams = useSearchParams()
  const initialEmployerParam = searchParams.get('employerId') || ''

  const [step, setStep] = useState<'input' | 'review' | 'done'>('input')

  // Step 1 state
  const [inputText, setInputText] = useState('')
  const [employers, setEmployers] = useState<EmployerOption[]>([])
  const [selectedEmployerId, setSelectedEmployerId] = useState(initialEmployerParam)
  const [activeMode, setActiveMode] = useState(true)
  const [singleBlock, setSingleBlock] = useState(false)
  const [isParsing, setIsParsing] = useState(false)
  const [parseError, setParseError] = useState('')
  const [parseWarnings, setParseWarnings] = useState<string[]>([])
  const [isExtracting, setIsExtracting] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileEntry[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Step 2 state
  const [jobs, setJobs] = useState<JobCard[]>([])
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [showStep2EmployerPicker, setShowStep2EmployerPicker] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveResults, setSaveResults] = useState<SaveSummary | null>(null)

  // ── טעינת לקוחות + בחירה מ-URL ─────────────────────────
  useEffect(() => {
    fetch('/api/employers?limit=500', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        const rawList: EmployerOption[] = Array.isArray(data) ? data : data.employers || []
        const mapped: EmployerOption[] = rawList.map((e) => ({
          id: e.id,
          name: e.name,
          email: e.email,
          phone: e.phone,
          website: e.website,
          activePositions: e.activePositions,
          _count: e._count,
        }))
        setEmployers(mapped)
        if (initialEmployerParam && mapped.some((emp) => emp.id === initialEmployerParam)) {
          setSelectedEmployerId(initialEmployerParam)
        }
      })
      .catch(() => {})
  }, [initialEmployerParam])

  const selectedEmployer = useMemo(
    () => employers.find((emp) => emp.id === selectedEmployerId) || null,
    [employers, selectedEmployerId]
  )

  const handleEmployerCreated = useCallback((created: EmployerOption) => {
    setEmployers((prev) => {
      if (prev.some((emp) => emp.id === created.id)) return prev
      return [...prev, created]
    })
  }, [])

  // אם המשתמש מחליף לקוח בשלב הסקירה — נרענן זיהוי משרות קיימות מול הלקוח החדש
  const handleSelectEmployerInReview = useCallback(async (newEmployerId: string) => {
    setSelectedEmployerId(newEmployerId)
    setShowStep2EmployerPicker(false)
    if (!newEmployerId) return

    try {
      const res = await fetch(`/api/employers/${newEmployerId}`, { cache: 'no-store' })
      if (!res.ok) return
      const empData = await res.json()
      const existingPositions: EmployerPositionBrief[] = Array.isArray(empData?.positions)
        ? empData.positions
        : []

      setJobs((prev) =>
        prev.map((card) => {
          const merged = { ...card.parsed, ...(card.editData || {}) }
          const titleNorm = (merged.title || '').trim().toLowerCase()
          const locNorm = (merged.location || '').trim().toLowerCase()
          const match = existingPositions.find((pos) => {
            const posTitle = (pos.title || '').trim().toLowerCase()
            const posLoc = (pos.location || '').trim().toLowerCase()
            return posTitle === titleNorm && posLoc === locNorm
          })
          return {
            ...card,
            parsed: {
              ...card.parsed,
              duplicate: match ? { id: match.id, title: match.title, active: match.active } : null,
            },
            duplicateAction: match ? 'update' : card.duplicateAction,
          }
        })
      )
    } catch {
      // שקט - בשמירה יבוצע זיהוי מדויק בצד השרת
    }
  }, [])

  // ── חילוץ טקסט ממספר קבצים (Word / PDF / Excel / TXT / CSV) ──
  const extractFromFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return

    setIsExtracting(true)
    setParseError('')

    try {
      const fd = new FormData()
      for (const file of files) {
        fd.append('files', file)
      }

      const res = await fetch('/api/positions/extract-text', { method: 'POST', body: fd })
      const data = await res.json().catch(() => ({}))

      const returnedFiles: ExtractedFileApiItem[] = Array.isArray(data.files)
        ? data.files
        : data.text
          ? [{ fileName: data.fileName || files[0].name, chars: data.chars || data.text.length, text: data.text }]
          : []

      if (!res.ok && returnedFiles.length === 0) {
        setParseError(data.error || 'שגיאה בחילוץ טקסט מהקבצים')
        return
      }

      const timestamp = Date.now()
      const entries: UploadedFileEntry[] = returnedFiles.map((item, idx) => ({
        id: `file-${timestamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: item.fileName,
        chars: item.chars || 0,
        text: item.text || '',
        error: item.error,
      }))

      setUploadedFiles((prev) => [...prev, ...entries])

      const validTexts = entries.map((e) => e.text).filter((t) => t.trim().length >= 5)
      if (validTexts.length > 0) {
        setInputText((prev) => appendTextSegments(prev, validTexts))
      }

      const failedEntries = entries.filter((e) => e.error)
      if (validTexts.length === 0 && failedEntries.length > 0) {
        setParseError(failedEntries[0].error || 'לא ניתן לחלץ טקסט מהקבצים שנבחרו')
      }
    } catch {
      setParseError('שגיאת רשת בחילוץ הקבצים — נסו שוב')
    } finally {
      setIsExtracting(false)
    }
  }, [])

  const removeUploadedFile = (fileId: string) => {
    const target = uploadedFiles.find((f) => f.id === fileId)
    setUploadedFiles((prev) => prev.filter((f) => f.id !== fileId))
    if (target?.text) {
      setInputText((prev) => removeTextSegment(prev, target.text))
    }
  }

  // ── Dropzone (עד 20 קבצים יחד) ─────────────────────────
  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      if (acceptedFiles.length > 0) {
        extractFromFiles(acceptedFiles)
      }
    },
    [extractFromFiles]
  )

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'application/pdf': ['.pdf'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'application/msword': ['.doc'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
      'application/vnd.ms-excel': ['.xls'],
      'text/plain': ['.txt', '.text'],
      'text/csv': ['.csv'],
    },
    maxFiles: 20,
    maxSize: 25 * 1024 * 1024,
    noClick: true,
  })

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : []
    if (selected.length > 0) {
      extractFromFiles(selected)
    }
    e.target.value = ''
  }

  // ── ניתוח המשרות ────────────────────────────────────────
  const handleParse = async () => {
    if (!selectedEmployerId) {
      setParseError('חובה לבחור לקוח קיים או ליצור לקוח חדש לפני הניתוח')
      return
    }
    if (!inputText.trim()) {
      setParseError('יש להעלות קובץ Word / PDF / Excel או להדביק טקסט עם פרטי המשרות')
      return
    }

    setParseError('')
    setParseWarnings([])
    setIsParsing(true)

    try {
      const res = await fetch('/api/positions/bulk-parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: inputText,
          employerId: selectedEmployerId,
          singleBlock,
        }),
      })
      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        setParseError(data.error || 'שגיאה בניתוח המשרות')
        return
      }

      if (Array.isArray(data.warnings)) {
        setParseWarnings(data.warnings)
      }

      const cards: JobCard[] = (data.jobs || []).map((j: ParsedJob, idx: number) => ({
        id: `job-${idx}-${Date.now()}`,
        parsed: j,
        status: 'pending',
        duplicateAction: 'update',
      }))

      if (cards.length === 1) {
        setExpandedId(cards[0].id)
      } else {
        setExpandedId(null)
      }

      setJobs(cards)
      setStep('review')
    } catch {
      setParseError('שגיאת רשת בניתוח המשרות — נסו שוב')
    } finally {
      setIsParsing(false)
    }
  }

  // ── עדכון שדה במשרה ─────────────────────────────────────
  const updateEdit = <K extends keyof ParsedJob>(id: string, field: K, value: ParsedJob[K]) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === id
          ? { ...j, editData: { ...(j.editData || {}), [field]: value } }
          : j
      )
    )
  }

  const updateDuplicateAction = (id: string, mode: DuplicateHandlingMode) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === id
          ? {
              ...j,
              duplicateAction: mode,
              status: mode === 'skip' ? 'skipped' : j.status === 'skipped' ? 'pending' : j.status,
            }
          : j
      )
    )
  }

  // מיזוג שתי משרות סמוכות אם פוצלו בטעות
  const mergeWithNext = (index: number) => {
    setJobs((prev) => {
      if (index < 0 || index >= prev.length - 1) return prev
      const first = prev[index]
      const second = prev[index + 1]
      const d1 = { ...first.parsed, ...(first.editData || {}) }
      const d2 = { ...second.parsed, ...(second.editData || {}) }

      const mergedTags = Array.from(new Set([...(d1.tags || []), ...(d2.tags || [])])).slice(0, 15)
      const mergedSuggested = Array.from(
        new Set([...(d1.suggestedTags || []), ...(d2.suggestedTags || [])])
      )
        .filter((t) => !mergedTags.includes(t))
        .slice(0, 15)

      const mergedJob: ParsedJob = {
        ...d1,
        location: d1.location || d2.location,
        employmentType: d1.employmentType !== 'לא צוין' ? d1.employmentType : d2.employmentType,
        salaryRange: d1.salaryRange || d2.salaryRange,
        workHours: d1.workHours || d2.workHours,
        benefits: [d1.benefits, d2.benefits].filter(Boolean).join('\n'),
        transportation: d1.transportation || d2.transportation,
        contactName: d1.contactName || d2.contactName,
        contactEmail: d1.contactEmail || d2.contactEmail,
        description: [d1.description, d2.title !== d1.title ? d2.title : '', d2.description]
          .filter(Boolean)
          .join('\n\n'),
        requirements: [d1.requirements, d2.requirements].filter(Boolean).join('\n'),
        tags: mergedTags,
        suggestedTags: mergedSuggested,
        originalText: [d1.originalText, d2.originalText].filter(Boolean).join('\n\n'),
      }

      const nextList = [...prev]
      nextList.splice(index, 2, {
        ...first,
        parsed: mergedJob,
        editData: undefined,
      })
      return nextList
    })
  }

  // ── אישור / דילוג ────────────────────────────────────────
  const confirmJob = (id: string) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, status: 'confirmed' } : j)))
    setExpandedId(null)
  }

  const skipJob = (id: string) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, status: 'skipped' } : j)))
    setExpandedId(null)
  }

  const removeJob = (id: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== id))
  }

  const confirmAll = () => {
    setJobs((prev) =>
      prev.map((j) =>
        j.status === 'pending' || j.status === 'editing' ? { ...j, status: 'confirmed' } : j
      )
    )
  }

  // ── שמירה / עדכון ב-DB ──────────────────────────────────
  const handleSave = async () => {
    if (!selectedEmployerId) {
      alert('יש לבחור לקוח לשיוך המשרות')
      return
    }

    const toSave = jobs.filter(
      (j) => (j.status === 'confirmed' || j.status === 'pending') && j.duplicateAction !== 'skip'
    )
    if (toSave.length === 0) {
      alert('אין משרות לשמירה — יש לאשר לפחות משרה אחת שלא סומנה לדילוג')
      return
    }

    setIsSaving(true)

    const payload = toSave.map((j) => ({
      ...j.parsed,
      ...(j.editData || {}),
      duplicateAction: j.parsed.duplicate ? j.duplicateAction : 'update',
    }))

    try {
      const res = await fetch('/api/positions/bulk-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobs: payload,
          employerId: selectedEmployerId,
          active: activeMode,
          onDuplicate: 'update',
        }),
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        alert(data.error || 'שגיאה בשמירת המשרות')
        return
      }

      const resultMap = new Map<string, BulkSaveResultItem>()
      ;((data.results || []) as BulkSaveResultItem[]).forEach((r, idx) => {
        const cardId = toSave[idx]?.id
        if (cardId) resultMap.set(cardId, r)
      })

      setJobs((prev) =>
        prev.map((j) => {
          const r = resultMap.get(j.id)
          if (!r) return j
          return {
            ...j,
            status: r.status,
            savedPositionId: r.id || undefined,
            error: r.error,
          }
        })
      )

      setSaveResults({
        saved: Number(data.saved || 0),
        updated: Number(data.updated || 0),
        duplicates: Number(data.duplicates || 0),
        failed: Number(data.failed || 0),
      })
      setStep('done')
    } catch {
      alert('שגיאת רשת בשמירת המשרות — נסו שוב')
    } finally {
      setIsSaving(false)
    }
  }

  // ── ספירות וחיוויים ──────────────────────────────────────
  const actionableJobs = jobs.filter(
    (j) => (j.status === 'confirmed' || j.status === 'pending') && j.duplicateAction !== 'skip'
  )
  const confirmedCount = actionableJobs.length
  const existingToUpdateCount = actionableJobs.filter(
    (j) => Boolean(j.parsed.duplicate) && j.duplicateAction === 'update'
  ).length
  const newToCreateCount = confirmedCount - existingToUpdateCount
  const skippedCount = jobs.filter((j) => j.status === 'skipped' || j.duplicateAction === 'skip').length

  const confidenceColor = (n: number) =>
    n >= 80 ? 'text-emerald-700 bg-emerald-50 border-emerald-200' :
    n >= 50 ? 'text-amber-700 bg-amber-50 border-amber-200' :
    'text-red-700 bg-red-50 border-red-200'

  // ═══════════════════════════════════════════════════════
  //  STEP 1 — INPUT (בחירת/יצירת לקוח + קבצים / טקסט)
  // ═══════════════════════════════════════════════════════
  if (step === 'input') {
    return (
      <div dir="rtl" className="min-h-screen p-4 md:p-6 space-y-6 max-w-4xl mx-auto">
        {/* כותרת עליונה */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 bg-teal-50 border border-teal-100 rounded-xl flex items-center justify-center shrink-0">
              <Briefcase className="w-5 h-5 text-teal-700" />
            </div>
            <div>
              <h1 className="text-xl md:text-2xl font-bold text-slate-900">עדכון והעלאת משרות ללקוח</h1>
              <p className="text-sm text-slate-600 mt-0.5">
                העלו קבצי Word, PDF או Excel — המערכת תחלץ את המשרות, תעדכן קיימות ותכין להתאמת מועמדים
              </p>
            </div>
          </div>
          <Link href="/dashboard/positions/email-imports">
            <Button variant="outline" size="sm" className="border-slate-300 bg-white text-slate-700 hover:bg-slate-50 gap-1.5">
              <Inbox className="w-4 h-4 text-teal-700" />
              ייבוא משרות ממייל
            </Button>
          </Link>
        </div>

        {/* שלב א׳: בחירת לקוח קיים או יצירת לקוח חדש */}
        <Card className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <CardContent className="p-5 space-y-4">
            <EmployerPickerCreate
              employers={employers}
              selectedEmployerId={selectedEmployerId}
              onSelect={setSelectedEmployerId}
              onEmployerCreated={handleEmployerCreated}
              label="1. בחירת לקוח קיים או פתיחת לקוח חדש (חובה)"
            />

            <div className="border-t border-slate-100 pt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={activeMode}
                  onChange={(e) => setActiveMode(e.target.checked)}
                  className="accent-teal-700 w-4 h-4"
                />
                <span>
                  שמור כמשרות <span className="text-teal-800 font-semibold">פעילות במערכת</span> להתאמת מועמדים מיד עם השמירה
                </span>
              </label>
              {!activeMode && (
                <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1">
                  יישמר כטיוטה לא פעילה
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        {/* שלב ב׳: העלאת קבצי Word / PDF / Excel או הדבקת טקסט */}
        <Card className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <CardHeader className="pb-2 px-5 pt-5">
            <CardTitle className="text-slate-900 text-sm font-semibold flex items-center justify-between gap-2 flex-wrap">
              <span className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-teal-700" />
                2. העלאת קבצי משרות (Word / PDF / Excel) או הזנת טקסט
              </span>
              <span className="text-xs font-normal text-slate-500">
                ניתן לבחור או לגרור מספר קבצים במקביל (עד 20 קבצים)
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="px-5 pb-5 space-y-4">
            {/* אזור גרירה והעלאה */}
            <div
              {...getRootProps()}
              className={`relative border-2 border-dashed rounded-xl transition-colors ${
                isDragActive
                  ? 'border-teal-500 bg-teal-50/50'
                  : 'border-slate-300 bg-slate-50/70 hover:border-teal-400 hover:bg-slate-50'
              }`}
            >
              <input {...getInputProps()} />

              {isExtracting ? (
                <div className="flex flex-col items-center justify-center py-8 gap-2">
                  <Loader2 className="w-7 h-7 text-teal-700 animate-spin" />
                  <span className="text-sm font-medium text-slate-700">מחלץ טקסט מקבצי המשרות...</span>
                </div>
              ) : isDragActive ? (
                <div className="flex flex-col items-center justify-center py-8 gap-2">
                  <Upload className="w-7 h-7 text-teal-700" />
                  <span className="text-sm font-semibold text-teal-800">שחררו את הקבצים כאן לחילוץ אוטומטי</span>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-6 px-4 gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 bg-blue-50 border border-blue-100 rounded-xl flex items-center justify-center" title="Word (.docx / .doc)">
                      <FileType2 className="w-5 h-5 text-blue-600" />
                    </div>
                    <div className="w-10 h-10 bg-red-50 border border-red-100 rounded-xl flex items-center justify-center" title="PDF">
                      <FileType className="w-5 h-5 text-red-600" />
                    </div>
                    <div className="w-10 h-10 bg-emerald-50 border border-emerald-100 rounded-xl flex items-center justify-center" title="Excel / CSV">
                      <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                    </div>
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-semibold text-slate-800">
                      גררו לכאן קבצי Word (DOCX / DOC), PDF, Excel או TXT
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      כל קובץ נוסף יצטרף אוטומטית לרשימה בלי לדרוס קבצים קודמים · עד 25MB לקובץ
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="border-slate-300 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-800 gap-1.5"
                  >
                    <Upload className="w-4 h-4" />
                    {uploadedFiles.length > 0 ? 'הוסף קבצים נוספים' : 'בחר קבצים מהמחשב'}
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".docx,.doc,.pdf,.xlsx,.xls,.txt,.text,.csv"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </div>
              )}
            </div>

            {/* רשימת הקבצים שנטענו */}
            {uploadedFiles.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span className="font-semibold text-slate-700">
                    קבצים שחולצו ({uploadedFiles.length}):
                  </span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-teal-700 hover:underline font-medium flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    הוסף קובץ נוסף
                  </button>
                </div>
                <div className="space-y-1.5">
                  {uploadedFiles.map((file) => (
                    <div
                      key={file.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        file.error
                          ? 'border-red-200 bg-red-50 text-red-800'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {file.error ? (
                          <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                        <span className="font-medium truncate">{file.fileName}</span>
                        {file.error ? (
                          <span className="text-red-600">({file.error})</span>
                        ) : (
                          <span className="text-slate-400 shrink-0">
                            {file.chars.toLocaleString()} תווים
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeUploadedFile(file.id)}
                        className="text-slate-400 hover:text-red-600 p-1 rounded transition-colors shrink-0"
                        title="הסר קובץ זה"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* מתג משרה בודדת */}
            <div className="flex items-center justify-between gap-3 flex-wrap rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={singleBlock}
                  onChange={(e) => setSingleBlock(e.target.checked)}
                  className="accent-teal-700 w-3.5 h-3.5"
                />
                <span className="font-medium">הקובץ / הטקסט מכיל משרה אחת בלבד</span>
                <span className="text-slate-500 hidden sm:inline">
                  (מומלץ למסמך Word ארוך של משרה בודדת עם תתי-כותרות)
                </span>
              </label>
              <span className="text-[11px] text-slate-500">
                להפרדה ידנית בין מספר משרות: שורת <code className="text-teal-700 font-semibold">---</code>
              </span>
            </div>

            {/* תיבת טקסט לעריכה או הדבקה ישירה */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>תוכן המשרות (ניתן גם להדביק או לערוך ישירות):</span>
                <div className="flex items-center gap-3">
                  <span>{inputText.length.toLocaleString()} תווים</span>
                  {(inputText || uploadedFiles.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setInputText('')
                        setUploadedFiles([])
                        setParseError('')
                      }}
                      className="text-slate-500 hover:text-red-600 flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      נקה הכל
                    </button>
                  )}
                </div>
              </div>

              <textarea
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={`העלו קובץ Word / PDF / Excel למעלה, או הדביקו כאן תיאור משרה אחד או יותר:

מחסנאי ממוחשב
מיקום: אשדוד | שכר: 10,000-12,000 ₪
דרישות:
• רישיון מלגזה בתוקף - חובה
• ניסיון במחסן ממוחשב - יתרון
---
נציג/ת שירות לקוחות
מיקום: ראשון לציון | משרה מלאה
...`}
                rows={9}
                className="w-full bg-white text-slate-800 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 resize-y leading-relaxed"
                dir="auto"
              />
            </div>
          </CardContent>
        </Card>

        {parseError && (
          <div className="flex items-center gap-2 text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{parseError}</span>
          </div>
        )}

        <Button
          onClick={handleParse}
          disabled={isParsing || !inputText.trim() || !selectedEmployerId}
          className="w-full bg-teal-700 hover:bg-teal-800 text-white font-semibold py-3 h-12 rounded-xl shadow-xs disabled:opacity-50 disabled:cursor-not-allowed text-base"
        >
          {isParsing ? (
            <>
              <Loader2 className="w-5 h-5 ml-2 animate-spin" />
              מחלץ משרות ובודק מוכנות להתאמת מועמדים...
            </>
          ) : (
            <>
              <Sparkles className="w-5 h-5 ml-2" />
              נתח משרות והמשך לסקירה ועדכון
            </>
          )}
        </Button>
      </div>
    )
  }

  // ═══════════════════════════════════════════════════════
  //  STEP 2 — REVIEW (סקירה, שיוך ללקוח, עדכון קיימות, מוכנות)
  // ═══════════════════════════════════════════════════════
  if (step === 'review') {
    return (
      <div dir="rtl" className="min-h-screen p-4 md:p-6 space-y-4 max-w-4xl mx-auto">
        {/* כותרת עליונה */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-teal-50 border border-teal-100 rounded-xl flex items-center justify-center">
              <Edit3 className="w-5 h-5 text-teal-700" />
            </div>
            <div>
              <h1 className="text-lg md:text-xl font-bold text-slate-900">
                סקירה ועדכון — {jobs.length} משרות שזוהו
              </h1>
              <p className="text-xs md:text-sm text-slate-600">
                בדקו את הפרטים, את חיווי המוכנות להתאמה ואת הפעולה למשרות קיימות לפני השמירה
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={confirmAll}
              className="border-emerald-300 text-emerald-700 hover:bg-emerald-50 gap-1"
            >
              <CheckCircle2 className="w-4 h-4" />
              אשר הכל ({jobs.filter((j) => j.status === 'pending').length})
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStep('input')}
              className="border-slate-300 bg-white text-slate-700 hover:bg-slate-50 gap-1"
            >
              <RefreshCw className="w-4 h-4" />
              חזרה לקבצים / טקסט
            </Button>
          </div>
        </div>

        {/* סרגל שיוך בולט ללקוח + אפשרות החלפה גם בשלב הסקירה */}
        <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 flex-wrap">
              <Building2 className="w-4 h-4 text-teal-700" />
              <span className="text-sm text-slate-700">משויך ללקוח:</span>
              <span className="text-sm font-bold text-teal-950 bg-white border border-teal-200 rounded-lg px-2.5 py-1">
                {selectedEmployer?.name || 'לא נבחר לקוח'}
              </span>
              <span className="text-xs text-slate-600">
                · סטטוס בשמירה:{' '}
                <strong className={activeMode ? 'text-emerald-700' : 'text-amber-700'}>
                  {activeMode ? 'משרות פעילות' : 'טיוטה לא פעילה'}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                <input
                  type="checkbox"
                  checked={activeMode}
                  onChange={(e) => setActiveMode(e.target.checked)}
                  className="accent-teal-700 w-3.5 h-3.5"
                />
                פעילות להתאמה
              </label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowStep2EmployerPicker((v) => !v)}
                className="h-8 border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs"
              >
                {showStep2EmployerPicker ? 'סגור בחירת לקוח' : 'החלף לקוח'}
              </Button>
            </div>
          </div>

          {showStep2EmployerPicker && (
            <div className="rounded-xl bg-white border border-slate-200 p-3">
              <EmployerPickerCreate
                employers={employers}
                selectedEmployerId={selectedEmployerId}
                onSelect={handleSelectEmployerInReview}
                onEmployerCreated={handleEmployerCreated}
                compact
                label=""
              />
            </div>
          )}
        </div>

        {parseWarnings.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 space-y-1">
            {parseWarnings.map((warning, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>{warning}</span>
              </div>
            ))}
          </div>
        )}

        {/* סיכום מהיר */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
            <div className="text-xl font-bold text-slate-900">{jobs.length}</div>
            <div className="text-xs text-slate-500">סה״כ זוהו</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
            <div className="text-xl font-bold text-emerald-700">{newToCreateCount}</div>
            <div className="text-xs text-slate-500">משרות חדשות ליצירה</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
            <div className="text-xl font-bold text-blue-700">{existingToUpdateCount}</div>
            <div className="text-xs text-slate-500">קיימות לעדכון</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
            <div className="text-xl font-bold text-slate-500">{skippedCount}</div>
            <div className="text-xs text-slate-500">בדילוג</div>
          </div>
        </div>

        {/* כרטיסי משרות */}
        <div className="space-y-3">
          {jobs.map((job, idx) => {
            const data: ParsedJob = { ...job.parsed, ...(job.editData || {}) }
            const liveReadiness = computeJobReadiness(data)
            const isExpanded = expandedId === job.id
            const isSkipped = job.status === 'skipped' || job.duplicateAction === 'skip'
            const isConfirmed = job.status === 'confirmed' && !isSkipped
            const hasDuplicate = Boolean(job.parsed.duplicate)

            const geoSummary = liveReadiness.geography.nationwide
              ? 'כל הארץ'
              : liveReadiness.geography.remote
                ? 'עבודה מרחוק'
                : liveReadiness.geography.measurableCities.length > 0
                  ? `${liveReadiness.geography.measurableCities.join(', ')} (${liveReadiness.geography.radiusKm} ק״מ)`
                  : ''

            return (
              <div key={job.id} className="space-y-2">
                <Card
                  className={`rounded-xl border transition-colors ${
                    isSkipped
                      ? 'border-slate-200 bg-slate-50/60 opacity-60'
                      : isConfirmed
                        ? 'border-emerald-300 bg-emerald-50/20'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  {/* שורת כותרת */}
                  <div
                    className="flex items-start gap-3 px-4 py-3.5 cursor-pointer"
                    onClick={() => setExpandedId(isExpanded ? null : job.id)}
                  >
                    <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-xs font-medium text-slate-600 shrink-0 mt-0.5">
                      {idx + 1}
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      {/* כותרת + מיקום + סטטוס כפילות */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-slate-900 font-semibold text-sm">{data.title}</span>
                        {data.location && (
                          <span className="text-slate-600 text-xs flex items-center gap-1 bg-slate-100 rounded-md px-2 py-0.5">
                            <MapPin className="w-3 h-3 text-slate-500" />
                            {data.location}
                          </span>
                        )}
                        {data.employmentType && data.employmentType !== 'לא צוין' && (
                          <Badge variant="secondary" className="text-xs bg-slate-100 text-slate-700 border border-slate-200 font-normal">
                            {data.employmentType}
                          </Badge>
                        )}
                        {hasDuplicate && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-xs font-medium text-blue-800">
                            קיימת אצל הלקוח
                          </span>
                        )}
                      </div>

                      {/* בורר פעולה כשמשרה כבר קיימת אצל הלקוח */}
                      {hasDuplicate && (
                        <div
                          className="flex items-center gap-2 flex-wrap rounded-lg border border-blue-100 bg-blue-50/50 px-2.5 py-1.5 text-xs"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="text-blue-900 font-medium">
                            נמצאה משרה קיימת (&quot;{job.parsed.duplicate?.title}&quot;):
                          </span>
                          <select
                            value={job.duplicateAction}
                            onChange={(e) =>
                              updateDuplicateAction(job.id, e.target.value as DuplicateHandlingMode)
                            }
                            className="rounded-md border border-blue-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:outline-none focus:border-teal-600"
                          >
                            <option value="update">עדכן משרה קיימת (מומלץ)</option>
                            <option value="create">צור כמשרה נוספת</option>
                            <option value="skip">דלג אל תשמור</option>
                          </select>
                        </div>
                      )}

                      {/* תגיות חיווי מוכנות להתאמת מועמדים (matching-engine) */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            liveReadiness.role.ok
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {liveReadiness.role.ok ? (
                            <>
                              <Check className="w-3 h-3" />
                              מקצוע: {liveReadiness.role.labels.slice(0, 2).join(', ')}
                            </>
                          ) : (
                            'מקצוע לא מזוהה בכותרת'
                          )}
                        </span>

                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            liveReadiness.geography.ok
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {liveReadiness.geography.ok ? (
                            <>
                              <Check className="w-3 h-3" />
                              {geoSummary}
                              {liveReadiness.geography.shuttleCities.length > 0
                                ? ` + הסעות (${liveReadiness.geography.shuttleCities.length})`
                                : ''}
                            </>
                          ) : (
                            'חסרה עיר מדידה במיקום'
                          )}
                        </span>

                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            liveReadiness.requirements.ok
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {liveReadiness.requirements.ok ? (
                            <>
                              <Check className="w-3 h-3" />
                              דרישות: {liveReadiness.requirements.total}
                            </>
                          ) : (
                            'חסרות דרישות מפורטות'
                          )}
                        </span>
                      </div>

                      {/* תגיות המשרה */}
                      {data.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {data.tags.slice(0, 6).map((t) => (
                            <span
                              key={t}
                              className="text-[11px] bg-slate-100 text-slate-700 border border-slate-200 rounded px-1.5 py-0.5"
                            >
                              {t}
                            </span>
                          ))}
                          {data.tags.length > 6 && (
                            <span className="text-[11px] text-slate-500">+{data.tags.length - 6}</span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* ציון ביטחון */}
                    <div
                      className={`text-xs font-mono border rounded-md px-2 py-0.5 shrink-0 ${confidenceColor(
                        data.confidence
                      )}`}
                      title="ציון שלמות חילוץ"
                    >
                      {data.confidence}%
                    </div>

                    {/* כפתורי פעולה */}
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {!isSkipped && !isConfirmed && (
                        <>
                          <button
                            type="button"
                            onClick={() => confirmJob(job.id)}
                            className="w-7 h-7 flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50 transition-colors"
                            title="אשר משרה"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => skipJob(job.id)}
                            className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 transition-colors"
                            title="דלג"
                          >
                            <SkipForward className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      {isConfirmed && (
                        <button
                          type="button"
                          onClick={() =>
                            setJobs((prev) =>
                              prev.map((j) => (j.id === job.id ? { ...j, status: 'pending' } : j))
                            )
                          }
                          className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 transition-colors"
                          title="בטל אישור"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      )}
                      {isSkipped && (
                        <button
                          type="button"
                          onClick={() =>
                            setJobs((prev) =>
                              prev.map((j) =>
                                j.id === job.id
                                  ? {
                                      ...j,
                                      status: 'pending',
                                      duplicateAction:
                                        j.duplicateAction === 'skip' ? 'update' : j.duplicateAction,
                                    }
                                  : j
                              )
                            )
                          }
                          className="text-xs text-teal-700 hover:underline px-2 font-medium"
                        >
                          שחזר
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeJob(job.id)}
                        className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        title="הסר מהרשימה"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : job.id)}
                        className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                        aria-label="פתח או סגור עריכת משרה"
                      >
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* פרטים מורחבים לעריכה מלאה */}
                  {isExpanded && (
                    <div className="border-t border-slate-200 px-4 py-4 space-y-4 bg-slate-50/30">
                      {liveReadiness.issues.length > 0 && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1 text-xs text-amber-900">
                          <div className="font-semibold">המלצות לשיפור התאמת מועמדים במשרה זו:</div>
                          {liveReadiness.issues.map((issue, issueIdx) => (
                            <div key={issueIdx} className="flex items-start gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                              <span>{issue}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">שם משרה *</label>
                          <Input
                            value={data.title}
                            onChange={(e) => updateEdit(job.id, 'title', e.target.value)}
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">מיקום (עיר / יישוב)</label>
                          <Input
                            value={data.location}
                            onChange={(e) => updateEdit(job.id, 'location', e.target.value)}
                            placeholder="לדוגמה: אשדוד / חיפה / כל הארץ"
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">סוג משרה</label>
                          <select
                            value={data.employmentType}
                            onChange={(e) => updateEdit(job.id, 'employmentType', e.target.value)}
                            className="w-full bg-white text-slate-900 border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-teal-600"
                          >
                            {EMPLOYMENT_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">שכר</label>
                          <Input
                            value={data.salaryRange}
                            onChange={(e) => updateEdit(job.id, 'salaryRange', e.target.value)}
                            placeholder="לדוגמה: 10,000–12,000 ₪"
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">שעות עבודה</label>
                          <Input
                            value={data.workHours}
                            onChange={(e) => updateEdit(job.id, 'workHours', e.target.value)}
                            placeholder="לדוגמה: 08:00-17:00"
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">הסעות / אופן הגעה</label>
                          <Input
                            value={data.transportation}
                            onChange={(e) => updateEdit(job.id, 'transportation', e.target.value)}
                            placeholder="לדוגמה: הסעות מאשקלון וקריית גת / הגעה עצמאית"
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">תנאים נלווים</label>
                          <Input
                            value={data.benefits}
                            onChange={(e) => updateEdit(job.id, 'benefits', e.target.value)}
                            placeholder="ארוחות, בונוסים, קרן השתלמות..."
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">מספר תקנים</label>
                          <Input
                            type="number"
                            min={1}
                            max={500}
                            value={data.openings || 1}
                            onChange={(e) =>
                              updateEdit(job.id, 'openings', Math.max(1, Number(e.target.value) || 1))
                            }
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">שם איש קשר</label>
                          <Input
                            value={data.contactName}
                            onChange={(e) => updateEdit(job.id, 'contactName', e.target.value)}
                            placeholder="שם איש הקשר אצל הלקוח"
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-slate-700 block mb-1">מייל איש קשר לשליחת מועמדים</label>
                          <Input
                            type="email"
                            dir="ltr"
                            value={data.contactEmail || ''}
                            onChange={(e) => updateEdit(job.id, 'contactEmail', e.target.value)}
                            placeholder="hr@client.co.il"
                            className="bg-white border-slate-200 text-slate-900 text-sm rounded-lg"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-slate-700 block mb-1">תיאור התפקיד</label>
                        <textarea
                          value={data.description}
                          onChange={(e) => updateEdit(job.id, 'description', e.target.value)}
                          rows={4}
                          className="w-full bg-white text-slate-900 border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-teal-600 resize-y"
                          dir="auto"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-slate-700 block mb-1">
                          דרישות התפקיד (מומלץ לציין חובה / יתרון)
                        </label>
                        <textarea
                          value={data.requirements}
                          onChange={(e) => updateEdit(job.id, 'requirements', e.target.value)}
                          rows={3}
                          className="w-full bg-white text-slate-900 border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-teal-600 resize-y"
                          dir="auto"
                        />
                      </div>

                      {/* תגיות */}
                      <div>
                        <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                          תגיות נבחרות ({data.tags.length}/15)
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {data.tags.map((tag, ti) => (
                            <span
                              key={`${tag}-${ti}`}
                              className="flex items-center gap-1 text-xs bg-teal-50 text-teal-900 border border-teal-200 rounded-md px-2 py-1"
                            >
                              {tag}
                              <button
                                type="button"
                                onClick={() => {
                                  const newTags = data.tags.filter((_, i) => i !== ti)
                                  updateEdit(job.id, 'tags', newTags)
                                }}
                                className="text-teal-700 hover:text-red-600"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                          {data.tags.length < 15 && (
                            <AddTagButton
                              onAdd={(tag) =>
                                updateEdit(
                                  job.id,
                                  'tags',
                                  Array.from(new Set([...data.tags, tag])).slice(0, 15)
                                )
                              }
                            />
                          )}
                        </div>
                      </div>

                      {/* תגיות מוצעות נוספות */}
                      {data.suggestedTags && data.suggestedTags.length > 0 && (
                        <div>
                          <label className="text-xs font-semibold text-slate-500 block mb-1">
                            תגיות מוצעות נוספות ({data.suggestedTags.length}) — לחצו להוספה
                          </label>
                          <div className="flex flex-wrap gap-1.5">
                            {data.suggestedTags.map((tag, si) => (
                              <button
                                key={`${tag}-${si}`}
                                type="button"
                                disabled={data.tags.length >= 15}
                                onClick={() => {
                                  if (data.tags.includes(tag) || data.tags.length >= 15) return
                                  updateEdit(job.id, 'tags', [...data.tags, tag])
                                  updateEdit(
                                    job.id,
                                    'suggestedTags',
                                    data.suggestedTags.filter((_, i) => i !== si)
                                  )
                                }}
                                className="flex items-center gap-1 text-xs bg-white text-slate-600 border border-dashed border-slate-300 rounded-md px-2 py-1 hover:border-teal-500 hover:text-teal-800 disabled:opacity-40 transition-colors"
                              >
                                <Plus className="w-3 h-3" />
                                {tag}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {data.rejectedTags && data.rejectedTags.length > 0 && (
                        <div className="text-xs text-slate-400 flex items-start gap-1">
                          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                          <span>תגיות שסוננו באימות המקור: {data.rejectedTags.join(', ')}</span>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            onClick={() => confirmJob(job.id)}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            אשר משרה
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => skipJob(job.id)}
                            className="border-slate-300 text-slate-600 gap-1"
                          >
                            <SkipForward className="w-4 h-4" />
                            דלג
                          </Button>
                        </div>

                        {idx < jobs.length - 1 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => mergeWithNext(idx)}
                            className="border-slate-300 text-slate-600 hover:text-teal-800 gap-1 text-xs"
                          >
                            <Merge className="w-3.5 h-3.5" />
                            מזג עם המשרה הבאה (#{idx + 2})
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </Card>
              </div>
            )
          })}
        </div>

        {/* סרגל שמירה תחתון דביק */}
        <div className="sticky bottom-4 rounded-xl border border-slate-200 bg-white/95 backdrop-blur p-4 flex items-center justify-between gap-4 shadow-md flex-wrap">
          <div className="text-sm text-slate-600">
            <span className="text-slate-900 font-semibold">{confirmedCount}</span> משרות יישמרו תחת{' '}
            <span className="font-semibold text-teal-900">{selectedEmployer?.name || 'הלקוח'}</span>
            {existingToUpdateCount > 0 && (
              <span className="text-blue-700"> · {existingToUpdateCount} מתוכן יעודכנו</span>
            )}
            {skippedCount > 0 && <span className="text-slate-500"> · {skippedCount} בדילוג</span>}
          </div>
          <Button
            onClick={handleSave}
            disabled={isSaving || confirmedCount === 0 || !selectedEmployerId}
            className="bg-teal-700 hover:bg-teal-800 text-white font-semibold px-7 py-2.5 rounded-xl disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 ml-2 animate-spin" />
                מעדכן ושומר משרות...
              </>
            ) : (
              <>
                <Save className="w-4 h-4 ml-2" />
                שמור ועדכן ({confirmedCount} משרות)
              </>
            )}
          </Button>
        </div>
      </div>
    )
  }

  // ═══════════════════════════════════════════════════════
  //  STEP 3 — DONE (סיכום וקישורים ישירים)
  // ═══════════════════════════════════════════════════════
  const savedCount = saveResults?.saved ?? 0
  const updatedCount = saveResults?.updated ?? 0
  const duplicateSkippedCount = saveResults?.duplicates ?? 0
  const failedCount = saveResults?.failed ?? 0

  return (
    <div dir="rtl" className="min-h-screen p-6 flex items-center justify-center">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 text-center space-y-6 shadow-xs">
        <div className="w-16 h-16 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-9 h-9 text-emerald-600" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-2xl font-bold text-slate-900">עדכון המשרות הושלם</h2>
          <p className="text-sm text-slate-600">
            עבור הלקוח:{' '}
            <span className="font-semibold text-slate-900">
              {selectedEmployer?.name || 'הלקוח הנבחר'}
            </span>
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 text-center">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
            <div className="text-2xl font-bold text-emerald-700">{savedCount}</div>
            <div className="text-xs text-emerald-900 font-medium">משרות חדשות נוצרו</div>
          </div>
          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3">
            <div className="text-2xl font-bold text-blue-700">{updatedCount}</div>
            <div className="text-xs text-blue-900 font-medium">משרות קיימות עודכנו</div>
          </div>
        </div>

        {(duplicateSkippedCount > 0 || failedCount > 0) && (
          <p className="text-xs text-slate-500">
            {duplicateSkippedCount > 0 && <span>{duplicateSkippedCount} דולגו · </span>}
            {failedCount > 0 && <span className="text-red-600 font-medium">{failedCount} נכשלו</span>}
          </p>
        )}

        {/* רשימת המשרות שנוצרו / עודכנו */}
        {jobs.some((j) => j.status === 'saved' || j.status === 'updated' || j.status === 'error') && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 text-right space-y-1.5 max-h-56 overflow-y-auto p-3.5">
            {jobs
              .filter((j) => j.status === 'saved' || j.status === 'updated')
              .map((j) => {
                const title = j.editData?.title || j.parsed.title
                return (
                  <div key={j.id} className="text-xs flex items-center justify-between gap-2 py-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          j.status === 'updated' ? 'text-blue-600' : 'text-emerald-600'
                        }`}
                      />
                      <span className="text-slate-800 font-medium truncate">{title}</span>
                      <span
                        className={`text-[11px] px-1.5 py-0.5 rounded ${
                          j.status === 'updated'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {j.status === 'updated' ? 'עודכנה' : 'חדשה'}
                      </span>
                    </div>
                    {j.savedPositionId && (
                      <Link
                        href={`/dashboard/positions/${j.savedPositionId}`}
                        className="text-teal-700 hover:underline flex items-center gap-0.5 shrink-0"
                      >
                        למשרה
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                )
              })}
            {jobs
              .filter((j) => j.status === 'error')
              .map((j) => (
                <div key={j.id} className="text-xs flex items-center gap-2 text-red-600 py-1">
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {j.editData?.title || j.parsed.title} — {j.error}
                  </span>
                </div>
              ))}
          </div>
        )}

        <div className="flex flex-wrap gap-2.5 justify-center pt-1">
          {selectedEmployerId && (
            <Link href={`/dashboard/employers/${selectedEmployerId}`}>
              <Button className="bg-teal-700 hover:bg-teal-800 text-white gap-1.5">
                <Building2 className="w-4 h-4" />
                לתיק הלקוח ({selectedEmployer?.name || 'מעסיק'})
              </Button>
            </Link>
          )}
          <Link href="/dashboard/positions">
            <Button variant="outline" className="border-slate-300 text-slate-700 gap-1.5">
              <Briefcase className="w-4 h-4" />
              לכל המשרות
            </Button>
          </Link>
          <Button
            variant="outline"
            onClick={() => {
              setStep('input')
              setJobs([])
              setInputText('')
              setUploadedFiles([])
              setSaveResults(null)
              setParseError('')
              setParseWarnings([])
            }}
            className="border-slate-300 text-slate-700 gap-1.5"
          >
            <Plus className="w-4 h-4" />
            העלאה נוספת
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────
//  כפתור הוספת תגית מותאמת
// ─────────────────────────────────────────────────────────
function AddTagButton({ onAdd }: { onAdd: (tag: string) => void }) {
  const [adding, setAdding] = useState(false)
  const [val, setVal] = useState('')

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="text-xs flex items-center gap-1 text-slate-600 hover:text-teal-800 border border-dashed border-slate-300 hover:border-teal-500 rounded-md px-2 py-1 bg-white transition-colors"
      >
        <Plus className="w-3 h-3" />
        הוסף תגית
      </button>
    )
  }

  return (
    <div className="flex items-center gap-1">
      <input
        autoFocus
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && val.trim()) {
            e.preventDefault()
            onAdd(val.trim())
            setVal('')
            setAdding(false)
          }
          if (e.key === 'Escape') {
            setAdding(false)
            setVal('')
          }
        }}
        placeholder="שם תגית..."
        className="text-xs bg-white border border-teal-500 rounded-md px-2 py-1 text-slate-800 w-28 focus:outline-none"
      />
      <button
        type="button"
        onClick={() => {
          if (val.trim()) {
            onAdd(val.trim())
            setVal('')
          }
          setAdding(false)
        }}
        className="text-xs text-teal-700 hover:text-teal-900 font-bold px-1"
      >
        ✓
      </button>
    </div>
  )
}
