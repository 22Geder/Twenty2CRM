'use client'

import { Suspense, useState, useRef, useEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useDropzone } from 'react-dropzone'
import {
  Upload,
  FileText,
  CheckCircle2,
  XCircle,
  Loader2,
  MapPin,
  Briefcase,
  Building2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  Trash2,
  Plus,
  Sparkles,
  SkipForward,
  Save,
  Inbox,
  Merge,
  Check,
  ExternalLink,
  Search,
  X,
  Circle,
  ChevronsUpDown,
  Wallet,
  PowerOff,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmployerPickerCreate, type EmployerOption } from '@/components/employer-picker-create'
import { assessMatchingReadiness } from '@/lib/matching-engine'

// ── Types ────────────────────────────────────────────────
type DuplicateHandlingMode = 'update' | 'create' | 'skip'
type ReviewFilter = 'all' | 'new' | 'existing' | 'needs_attention' | 'skipped'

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
  enrichedFrom?: {
    source: 'upload-doc' | 'employer-history'
    sourceTitle: string
    fields: string[]
  }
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
  deactivated: number
  deactivatedPositions: Array<{ id: string; title: string; location?: string | null }>
  pausedFacebookSchedules: number
}

interface EmployerPositionBrief {
  id: string
  title: string
  location?: string | null
  active: boolean
}

interface EnrichedJobEntry {
  job: JobCard
  realIdx: number
  data: ParsedJob
  readiness: JobReadinessSummary
  isSkipped: boolean
  isConfirmed: boolean
  hasDuplicate: boolean
  isExistingToUpdate: boolean
  isNewToCreate: boolean
  needsAttention: boolean
}

// ── Constants ────────────────────────────────────────────
const EMPLOYMENT_TYPES = [
  'משרה מלאה', 'משרה חלקית', 'חוזה', 'זמני', 'לא צוין'
]

const FORMAT_LABELS = ['Word .docx/.doc', 'PDF', 'Excel', 'TXT/CSV']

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
        <div dir="rtl" className="max-w-6xl mx-auto p-4 md:p-8 space-y-6">
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-6 space-y-4">
            <div className="h-7 w-64 rounded-lg t22-skeleton" />
            <div className="h-4 w-96 max-w-full rounded-lg t22-skeleton" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-6 space-y-4">
              <div className="h-12 w-full rounded-xl t22-skeleton" />
              <div className="h-24 w-full rounded-xl t22-skeleton" />
              <div className="h-12 w-full rounded-xl t22-skeleton" />
            </div>
            <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-6 space-y-4">
              <div className="h-40 w-full rounded-2xl t22-skeleton" />
              <div className="h-52 w-full rounded-xl t22-skeleton" />
            </div>
          </div>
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
  const [isLoadingEmployers, setIsLoadingEmployers] = useState(true)
  const [selectedEmployerId, setSelectedEmployerId] = useState(initialEmployerParam)
  const [activeMode, setActiveMode] = useState(true)
  const [deactivateMissing, setDeactivateMissing] = useState(true)
  const [singleBlock, setSingleBlock] = useState(false)
  const [isParsing, setIsParsing] = useState(false)
  const [parseError, setParseError] = useState('')
  const [parseWarnings, setParseWarnings] = useState<string[]>([])
  const [isExtracting, setIsExtracting] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileEntry[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Step 2 state
  const [jobs, setJobs] = useState<JobCard[]>([])
  const [employerActivePositions, setEmployerActivePositions] = useState<EmployerPositionBrief[]>([])
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all')
  const [reviewSearch, setReviewSearch] = useState('')
  const [showStep2EmployerPicker, setShowStep2EmployerPicker] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saveResults, setSaveResults] = useState<SaveSummary | null>(null)

  // ── טעינת לקוחות + בחירה מ-URL ─────────────────────────
  useEffect(() => {
    setIsLoadingEmployers(true)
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
      .finally(() => {
        setIsLoadingEmployers(false)
      })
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
    setSaveError('')
    if (!newEmployerId) return

    try {
      const res = await fetch(`/api/employers/${newEmployerId}`, { cache: 'no-store' })
      if (!res.ok) return
      const empData = await res.json()
      const existingPositions: EmployerPositionBrief[] = Array.isArray(empData?.positions)
        ? empData.positions
        : []

      const sortedPositions = [...existingPositions].sort((a, b) => Number(b.active) - Number(a.active))
      setEmployerActivePositions(sortedPositions.filter((pos) => pos.active))

      setJobs((prev) =>
        prev.map((card) => {
          const merged = { ...card.parsed, ...(card.editData || {}) }
          const titleNorm = (merged.title || '').trim().toLowerCase()
          const locNorm = (merged.location || '').trim().toLowerCase()
          const match = sortedPositions.find((pos) => {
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
    setSaveError('')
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

      setEmployerActivePositions(
        Array.isArray(data.employerActivePositions) ? data.employerActivePositions : []
      )

      const cards: JobCard[] = (data.jobs || []).map((j: ParsedJob, idx: number) => ({
        id: `job-${idx}-${Date.now()}`,
        parsed: j,
        status: 'pending',
        duplicateAction: 'update',
      }))

      if (cards.length === 1) {
        setExpandedIds(new Set([cards[0].id]))
      } else {
        setExpandedIds(new Set())
      }

      setReviewFilter('all')
      setReviewSearch('')
      setJobs(cards)
      setStep('review')
    } catch {
      setParseError('שגיאת רשת בניתוח המשרות — נסו שוב')
    } finally {
      setIsParsing(false)
    }
  }

  // ── פתיחה / סגירה של כרטיס משרה ─────────────────────────
  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const closeExpanded = (id: string) => {
    setExpandedIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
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

  // מיזוג שתי משרות סמוכות לפי האינדקס המקורי במערך jobs
  const mergeWithNext = (realIdx: number) => {
    setJobs((prev) => {
      if (realIdx < 0 || realIdx >= prev.length - 1) return prev
      const first = prev[realIdx]
      const second = prev[realIdx + 1]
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
        duplicate: d1.duplicate || d2.duplicate || null,
      }

      const nextList = [...prev]
      nextList.splice(realIdx, 2, {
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
    closeExpanded(id)
  }

  const skipJob = (id: string) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, status: 'skipped' } : j)))
    closeExpanded(id)
  }

  const removeJob = (id: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== id))
    closeExpanded(id)
  }

  const confirmAll = () => {
    setJobs((prev) =>
      prev.map((j) =>
        j.status === 'pending' || j.status === 'editing' ? { ...j, status: 'confirmed' } : j
      )
    )
  }

  const resetForMoreUploads = () => {
    setStep('input')
    setJobs([])
    setEmployerActivePositions([])
    setDeactivateMissing(true)
    setExpandedIds(new Set())
    setReviewFilter('all')
    setReviewSearch('')
    setInputText('')
    setUploadedFiles([])
    setSaveResults(null)
    setSaveError('')
    setParseError('')
    setParseWarnings([])
  }

  // משרות קיימות של הלקוח שמופיעות בקובץ העדכון (גם אם המגייס סימן אותן בדילוג כי הן כפולות) — לא יעברו לאופליין
  const keepActivePositionIds = useMemo(() => {
    const ids = new Set<string>()
    for (const j of jobs) {
      if (j.parsed.duplicate?.id) {
        ids.add(j.parsed.duplicate.id)
      }
    }
    return Array.from(ids)
  }, [jobs])

  // משרות פעילות קיימות של הלקוח שאינן מופיעות בעדכון ולכן יעברו לאופליין בשמירת סנכרון מלא
  const positionsToDeactivate = useMemo(() => {
    const keepSet = new Set(keepActivePositionIds)
    return employerActivePositions.filter((pos) => pos.active && !keepSet.has(pos.id))
  }, [employerActivePositions, keepActivePositionIds])

  // ── שמירה / עדכון ב-DB ──────────────────────────────────
  const handleSave = async () => {
    setSaveError('')
    if (!selectedEmployerId) {
      setSaveError('יש לבחור לקוח לשיוך המשרות לפני השמירה')
      return
    }

    const toSave = jobs.filter(
      (j) => (j.status === 'confirmed' || j.status === 'pending') && j.duplicateAction !== 'skip'
    )
    const canSyncOfflineOnly =
      activeMode &&
      deactivateMissing &&
      keepActivePositionIds.length > 0 &&
      positionsToDeactivate.length > 0

    if (toSave.length === 0 && !canSyncOfflineOnly) {
      setSaveError('אין משרות פעילות לשמירה — אשרו או שחזרו לפחות משרה אחת שאינה בדילוג')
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
          deactivateMissing: activeMode ? deactivateMissing : false,
          keepActivePositionIds,
        }),
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        setSaveError(data.error || 'שגיאה בשמירת המשרות')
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
        deactivated: Number(data.deactivated || 0),
        deactivatedPositions: Array.isArray(data.deactivatedPositions) ? data.deactivatedPositions : [],
        pausedFacebookSchedules: Number(data.pausedFacebookSchedules || 0),
      })
      setStep('done')
    } catch {
      setSaveError('שגיאת רשת בשמירת המשרות — נסו שוב')
    } finally {
      setIsSaving(false)
    }
  }

  // ── עיבוד מאוחד לספירות, מוכנות וסינון (Single Source of Truth) ──
  const enrichedJobs = useMemo<EnrichedJobEntry[]>(() => {
    return jobs.map((job, realIdx) => {
      const data: ParsedJob = { ...job.parsed, ...(job.editData || {}) }
      const readiness = computeJobReadiness(data)
      const isSkipped = job.status === 'skipped' || job.duplicateAction === 'skip'
      const isConfirmed = job.status === 'confirmed' && !isSkipped
      const hasDuplicate = Boolean(job.parsed.duplicate)
      const isExistingToUpdate = !isSkipped && hasDuplicate && job.duplicateAction === 'update'
      const isNewToCreate = !isSkipped && (!hasDuplicate || job.duplicateAction === 'create')
      const needsAttention =
        !isSkipped && (!readiness.role.ok || !readiness.geography.ok || !readiness.requirements.ok)

      return {
        job,
        realIdx,
        data,
        readiness,
        isSkipped,
        isConfirmed,
        hasDuplicate,
        isExistingToUpdate,
        isNewToCreate,
        needsAttention,
      }
    })
  }, [jobs])

  const newToCreateCount = useMemo(
    () => enrichedJobs.filter((item) => item.isNewToCreate).length,
    [enrichedJobs]
  )
  const existingToUpdateCount = useMemo(
    () => enrichedJobs.filter((item) => item.isExistingToUpdate).length,
    [enrichedJobs]
  )
  const needsAttentionCount = useMemo(
    () => enrichedJobs.filter((item) => item.needsAttention).length,
    [enrichedJobs]
  )
  const skippedCount = useMemo(
    () => enrichedJobs.filter((item) => item.isSkipped).length,
    [enrichedJobs]
  )
  const confirmedCount = newToCreateCount + existingToUpdateCount
  const pendingApprovalCount = useMemo(
    () => enrichedJobs.filter((item) => !item.isSkipped && item.job.status === 'pending').length,
    [enrichedJobs]
  )

  const filteredJobs = useMemo(() => {
    const q = reviewSearch.trim().toLowerCase()
    return enrichedJobs.filter((entry) => {
      if (reviewFilter === 'new' && !entry.isNewToCreate) return false
      if (reviewFilter === 'existing' && !entry.isExistingToUpdate) return false
      if (reviewFilter === 'needs_attention' && !entry.needsAttention) return false
      if (reviewFilter === 'skipped' && !entry.isSkipped) return false

      if (!q) return true
      const titleMatch = entry.data.title?.toLowerCase().includes(q)
      const locMatch = entry.data.location?.toLowerCase().includes(q)
      const tagMatch = entry.data.tags?.some((t) => t.toLowerCase().includes(q))
      return Boolean(titleMatch || locMatch || tagMatch)
    })
  }, [enrichedJobs, reviewFilter, reviewSearch])

  const allVisibleExpanded =
    filteredJobs.length > 0 && filteredJobs.every((entry) => expandedIds.has(entry.job.id))

  const toggleExpandAllVisible = () => {
    if (filteredJobs.length === 0) return
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (allVisibleExpanded) {
        for (const entry of filteredJobs) {
          next.delete(entry.job.id)
        }
      } else {
        for (const entry of filteredJobs) {
          next.add(entry.job.id)
        }
      }
      return next
    })
  }

  const confidenceTone = (n: number) =>
    n >= 80
      ? 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800'
      : n >= 50
        ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
        : 'text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'

  const savedCount = saveResults?.saved ?? 0
  const updatedCount = saveResults?.updated ?? 0
  const duplicateSkippedCount = saveResults?.duplicates ?? 0
  const failedCount = saveResults?.failed ?? 0
  const deactivatedCount = saveResults?.deactivated ?? 0
  const deactivatedPositionsList = saveResults?.deactivatedPositions ?? []
  const pausedFacebookSchedulesCount = saveResults?.pausedFacebookSchedules ?? 0

  const stepIndex = step === 'input' ? 1 : step === 'review' ? 2 : 3

  // ═══════════════════════════════════════════════════════
  //  UNIFIED PAGE SHELL (Header + Stepper + Active Step)
  // ═══════════════════════════════════════════════════════
  return (
    <div dir="rtl" className="max-w-6xl mx-auto p-4 md:p-8 space-y-6">
      {/* Header + Stepper */}
      <header className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-5 md:p-6 space-y-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/70 dark:border-teal-800 flex items-center justify-center shrink-0">
              <Briefcase className="w-5 h-5 text-teal-700 dark:text-teal-400" />
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                עדכון והעלאת משרות ללקוח
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                חילוץ משרות מקבצי Word, PDF ו-Excel או מטקסט חופשי, עדכון משרות קיימות והכנה להתאמת מועמדים
              </p>
            </div>
          </div>

          <Link href="/dashboard/positions/email-imports">
            <Button
              variant="outline"
              className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 text-xs font-semibold gap-2 px-4 motion-reduce:transition-none"
            >
              <Inbox className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              ייבוא משרות ממייל
            </Button>
          </Link>
        </div>

        {/* Stepper + Live Context Pills */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="שלבי עדכון משרות" className="flex items-center gap-2 flex-wrap">
            {/* Step 1 */}
            {step === 'review' ? (
              <button
                type="button"
                onClick={() => setStep('input')}
                className="inline-flex items-center gap-2 rounded-full border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 px-3.5 py-1.5 text-xs font-semibold text-teal-900 dark:text-teal-200 hover:bg-teal-100/80 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40"
                title="חזרה לעריכת לקוח וקבצים"
              >
                <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                <span className="tabular-nums">1. לקוח וקבצים</span>
              </button>
            ) : (
              <span
                aria-current={stepIndex === 1 ? 'step' : undefined}
                className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold tabular-nums ${
                  stepIndex === 1
                    ? 'bg-teal-700 text-white'
                    : 'border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                }`}
              >
                {stepIndex > 1 && <Check className="w-3.5 h-3.5" />}
                <span>1. לקוח וקבצים</span>
              </span>
            )}

            <ChevronLeft className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" />

            {/* Step 2 */}
            <span
              aria-current={stepIndex === 2 ? 'step' : undefined}
              className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold tabular-nums ${
                stepIndex === 2
                  ? 'bg-teal-700 text-white'
                  : stepIndex > 2
                    ? 'border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              {stepIndex > 2 && <Check className="w-3.5 h-3.5" />}
              <span>2. סקירה ושיוך</span>
            </span>

            <ChevronLeft className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" />

            {/* Step 3 */}
            <span
              aria-current={stepIndex === 3 ? 'step' : undefined}
              className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold tabular-nums ${
                stepIndex === 3
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              <span>3. סיום</span>
            </span>
          </nav>

          {/* תגיות הקשר חיות כשנבחר לקוח */}
          {selectedEmployer && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 px-3 py-1 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Building2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                <span className="truncate max-w-[200px]">{selectedEmployer.name}</span>
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                  activeMode
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                }`}
              >
                {activeMode ? 'פעילות להתאמה' : 'טיוטה'}
              </span>
            </div>
          )}
        </div>
      </header>

      {/* ═══════════════════════════════════════════════════ */}
      {/*  STEP 1 — INPUT (פריסה דו-טורית מאוזנת)           */}
      {/* ═══════════════════════════════════════════════════ */}
      {step === 'input' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* עמודה ימנית: הגדרת לקוח, אפשרויות קליטה ו-CTA ראשי */}
          <section className="lg:col-span-5 lg:sticky lg:top-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-5 md:p-6 space-y-5 shadow-xs">
            <EmployerPickerCreate
              employers={employers}
              selectedEmployerId={selectedEmployerId}
              onSelect={setSelectedEmployerId}
              onEmployerCreated={handleEmployerCreated}
              loading={isLoadingEmployers}
              label="לקוח לשיוך המשרות"
            />

            <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-4">
              {/* Segmented: סטטוס שמירה */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  סטטוס המשרות עם השמירה
                </span>
                <div
                  role="radiogroup"
                  aria-label="סטטוס המשרות עם השמירה"
                  className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 p-1"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={activeMode}
                    onClick={() => setActiveMode(true)}
                    className={`min-h-11 rounded-lg px-3 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                      activeMode
                        ? 'bg-white dark:bg-slate-900 text-teal-900 dark:text-teal-200 shadow-xs border border-slate-200/80 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    פעילות להתאמה
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!activeMode}
                    onClick={() => setActiveMode(false)}
                    className={`min-h-11 rounded-lg px-3 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                      !activeMode
                        ? 'bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 shadow-xs border border-slate-200/80 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    טיוטה לא פעילה
                  </button>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeMode
                    ? 'המשרות ייפתחו להתאמת מועמדים מיד לאחר השמירה.'
                    : 'המשרות יישמרו כטיוטה פנימית ללא הפעלה במנוע ההתאמות.'}
                </p>
              </div>

              {/* Segmented: סנכרון משרות חסרות של הלקוח (כאשר שומרים כפעילות) */}
              {activeMode && (
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    סנכרון מול משרות קיימות של הלקוח
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="סנכרון מול משרות קיימות של הלקוח"
                    className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 p-1"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={deactivateMissing}
                      onClick={() => setDeactivateMissing(true)}
                      className={`min-h-11 rounded-lg px-2.5 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                        deactivateMissing
                          ? 'bg-white dark:bg-slate-900 text-teal-900 dark:text-teal-200 shadow-xs border border-slate-200/80 dark:border-slate-700'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      סנכרון מלא (חסרות לאופליין)
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!deactivateMissing}
                      onClick={() => setDeactivateMissing(false)}
                      className={`min-h-11 rounded-lg px-2.5 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                        !deactivateMissing
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs border border-slate-200/80 dark:border-slate-700'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      הוספה ועדכון בלבד
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {deactivateMissing
                      ? 'משרות של הלקוח שלא מופיעות בעדכון יעברו לאופליין ויוסרו מפרסום בקבוצות פייסבוק.'
                      : 'משאיר משרות פעילות קיימות של הלקוח ללא שינוי.'}
                  </p>
                </div>
              )}

              {/* Segmented: אופן קריאת המסמך */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  אופן קריאת המסמך / הטקסט
                </span>
                <div
                  role="radiogroup"
                  aria-label="אופן קריאת המסמך"
                  className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 p-1"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!singleBlock}
                    onClick={() => setSingleBlock(false)}
                    className={`min-h-11 rounded-lg px-3 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                      !singleBlock
                        ? 'bg-white dark:bg-slate-900 text-teal-900 dark:text-teal-200 shadow-xs border border-slate-200/80 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    מספר משרות במסמך
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={singleBlock}
                    onClick={() => setSingleBlock(true)}
                    className={`min-h-11 rounded-lg px-3 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                      singleBlock
                        ? 'bg-white dark:bg-slate-900 text-teal-900 dark:text-teal-200 shadow-xs border border-slate-200/80 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    משרה אחת בלבד
                  </button>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {singleBlock
                    ? 'מתאים לקובץ Word ארוך של משרה בודדת הכולל מספר כותרות משנה.'
                    : 'המערכת תזהה ותפצל אוטומטית מספר משרות מתוך הקבצים והטקסט.'}
                </p>
              </div>
            </div>

            {/* חיווי מוכנות לניתוח + CTA */}
            <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-4">
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    {selectedEmployerId ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" />
                    )}
                    <span className={selectedEmployerId ? 'font-semibold text-slate-900 dark:text-slate-100' : ''}>
                      {selectedEmployer ? `לקוח: ${selectedEmployer.name}` : 'בחירת לקוח לשיוך'}
                    </span>
                  </span>
                  <span className={selectedEmployerId ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-slate-400'}>
                    {selectedEmployerId ? 'מוכן' : 'חובה'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    {inputText.trim() ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" />
                    )}
                    <span className={inputText.trim() ? 'font-semibold text-slate-900 dark:text-slate-100' : ''}>
                      {inputText.trim() ? 'תוכן משרות הוזן' : 'קובץ משרות או טקסט'}
                    </span>
                  </span>
                  <span className="tabular-nums text-slate-500 dark:text-slate-400">
                    {inputText.trim()
                      ? `${inputText.length.toLocaleString('he-IL')} תווים`
                      : 'חובה'}
                  </span>
                </div>
              </div>

              {parseError && (
                <div className="flex items-start gap-2 text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-3.5 py-3 text-xs font-semibold">
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>{parseError}</span>
                </div>
              )}

              <Button
                type="button"
                onClick={handleParse}
                disabled={isParsing || isExtracting || !inputText.trim() || !selectedEmployerId}
                className="w-full min-h-12 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-sm shadow-xs gap-2 motion-reduce:transition-none disabled:opacity-50"
              >
                {isParsing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    מחלץ משרות ובודק מוכנות להתאמה...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    נתח משרות והמשך לסקירה
                  </>
                )}
              </Button>
            </div>
          </section>

          {/* עמודה שמאלית: קבצים ותוכן משרות */}
          <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-5 md:p-6 space-y-5 shadow-xs">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  קבצים ותוכן המשרות
                </h2>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                עד 20 קבצים במקביל · עד 25MB לקובץ
              </span>
            </div>

            {/* אזור גרירה והעלאה רגוע ונקי */}
            <div
              {...getRootProps()}
              className={`rounded-2xl border border-dashed p-6 transition-colors motion-reduce:transition-none ${
                isDragActive
                  ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/30'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 hover:border-teal-500/70 hover:bg-slate-50'
              }`}
            >
              <input {...getInputProps()} />

              {isExtracting ? (
                <div className="flex flex-col items-center justify-center py-6 gap-2.5 text-center">
                  <Loader2 className="w-6 h-6 text-teal-700 dark:text-teal-400 animate-spin" />
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    מחלץ טקסט מקבצי המשרות...
                  </p>
                </div>
              ) : isDragActive ? (
                <div className="flex flex-col items-center justify-center py-6 gap-2 text-center">
                  <Upload className="w-6 h-6 text-teal-700 dark:text-teal-400" />
                  <p className="text-sm font-semibold text-teal-900 dark:text-teal-200">
                    שחררו כאן את הקבצים לחילוץ אוטומטי
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-teal-700 dark:text-teal-400 shadow-xs">
                    <Upload className="w-5 h-5" />
                  </div>

                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      גררו לכאן קבצי משרות או בחרו מהמחשב
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      כל קובץ נוסף מתווסף לרשימה מבלי לדרוס קבצים קודמים
                    </p>
                  </div>

                  <div className="flex items-center justify-center gap-1.5 flex-wrap">
                    {FORMAT_LABELS.map((fmt) => (
                      <span
                        key={fmt}
                        className="rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-0.5 text-xs text-slate-600 dark:text-slate-300"
                        dir="ltr"
                      >
                        {fmt}
                      </span>
                    ))}
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-teal-600 hover:text-teal-800 text-xs font-semibold gap-2 px-5 motion-reduce:transition-none"
                  >
                    <Upload className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    {uploadedFiles.length > 0 ? 'הוספת קבצים נוספים' : 'בחירת קבצים מהמחשב'}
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
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                    קבצים שנטענו ({uploadedFiles.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30 rounded-lg px-1.5 py-0.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    הוסף קובץ
                  </button>
                </div>

                <div className="space-y-2">
                  {uploadedFiles.map((file) => (
                    <div
                      key={file.id}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                        file.error
                          ? 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
                          : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {file.error ? (
                          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                        <div className="min-w-0 flex items-center gap-2 flex-wrap">
                          <span className="font-semibold truncate">{file.fileName}</span>
                          {file.error ? (
                            <span className="text-rose-700 dark:text-rose-300">שגיאת חילוץ: {file.error}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 tabular-nums">
                              <span>חולץ</span>
                              <span>·</span>
                              <span>{file.chars.toLocaleString('he-IL')} תווים</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeUploadedFile(file.id)}
                        className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30"
                        aria-label={`הסר קובץ ${file.fileName}`}
                        title="הסר קובץ זה"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* אזור עריכת / הדבקת טקסט */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <label
                  htmlFor="bulk-jobs-textarea"
                  className="font-semibold text-slate-700 dark:text-slate-300"
                >
                  תוכן המשרות לעיבוד (ניתן להדביק או לערוך ישירות)
                </label>
                <div className="flex items-center gap-3">
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {inputText.length.toLocaleString('he-IL')} תווים
                  </span>
                  {(inputText || uploadedFiles.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setInputText('')
                        setUploadedFiles([])
                        setParseError('')
                      }}
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-600 font-semibold rounded-lg px-2 py-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      נקה הכל
                    </button>
                  )}
                </div>
              </div>

              <textarea
                id="bulk-jobs-textarea"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={`העלו קבצים למעלה או הדביקו כאן תיאור של משרה אחת או יותר:\n\nמחסנאי ממוחשב\nמיקום: אשדוד | שכר: 10,000-12,000 ₪\nדרישות:\n• רישיון מלגזה בתוקף - חובה\n• ניסיון במחסן ממוחשב - יתרון\n---\nנציג/ת שירות לקוחות\nמיקום: ראשון לציון | משרה מלאה`}
                rows={10}
                className="w-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl p-4 text-sm focus-visible:outline-none focus-visible:border-teal-600 focus-visible:ring-2 focus-visible:ring-teal-600/20 resize-y leading-relaxed"
                dir="auto"
              />

              <details className="group rounded-xl border border-slate-200/80 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2 list-none select-none">
                  <span>איך מפרידים ידנית בין משרות בטקסט חופשי?</span>
                  <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180 motion-reduce:transition-none shrink-0" />
                </summary>
                <p className="mt-2 leading-relaxed">
                  המערכת מפרידה אוטומטית בין משרות לפי כותרות ומבנה המסמך. אם ברצונכם לקבוע נקודת פיצול מדויקת ידנית בין שתי משרות, הוסיפו שורה נפרדת עם שלושה מקפים (<code className="text-teal-700 dark:text-teal-400 font-semibold" dir="ltr">---</code>).
                </p>
              </details>
            </div>
          </section>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════ */}
      {/*  STEP 2 — REVIEW (סקירה מהירה ונוחה של 5–30 משרות) */}
      {/* ═══════════════════════════════════════════════════ */}
      {step === 'review' && (
        <div className="space-y-5">
          {/* סרגל שיוך לקוח והגדרות פרסום */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-4 md:p-5 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 flex-wrap min-w-0">
                <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/70 dark:border-teal-800 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-slate-500 dark:text-slate-400">לקוח משויך למשרות</div>
                  <div className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {selectedEmployer?.name || 'לא נבחר לקוח'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {/* בורר מהיר לסטטוס שמירה */}
                <div
                  role="radiogroup"
                  aria-label="סטטוס פרסום בשמירה"
                  className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1 gap-1"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={activeMode}
                    onClick={() => setActiveMode(true)}
                    className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                      activeMode
                        ? 'bg-white dark:bg-slate-900 text-teal-900 dark:text-teal-200 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    פעילות להתאמה
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!activeMode}
                    onClick={() => setActiveMode(false)}
                    className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                      !activeMode
                        ? 'bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    טיוטה
                  </button>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowStep2EmployerPicker((v) => !v)}
                  className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 text-xs font-semibold px-4 motion-reduce:transition-none"
                >
                  {showStep2EmployerPicker ? 'סגור בחירת לקוח' : 'החלף לקוח'}
                </Button>
              </div>
            </div>

            {showStep2EmployerPicker && (
              <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
                <EmployerPickerCreate
                  employers={employers}
                  selectedEmployerId={selectedEmployerId}
                  onSelect={handleSelectEmployerInReview}
                  onEmployerCreated={handleEmployerCreated}
                  loading={isLoadingEmployers}
                  compact
                  label=""
                />
              </div>
            )}
          </section>

          {parseWarnings.length > 0 && (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
              {parseWarnings.map((warning, i) => (
                <div key={i} className="flex items-start gap-2 font-semibold">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>{warning}</span>
                </div>
              ))}
            </div>
          )}

          {/* כרטיס שקיפות סנכרון משרות קיימות של הלקוח */}
          {activeMode && deactivateMissing && positionsToDeactivate.length > 0 && (
            <section className="rounded-2xl border border-amber-200/90 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 flex items-center justify-center shrink-0">
                    <PowerOff className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-semibold text-amber-950 dark:text-amber-100 tabular-nums">
                      {positionsToDeactivate.length} משרות פעילות של הלקוח לא נמצאות בעדכון ויעברו לאופליין
                    </p>
                    <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
                      בעת השמירה הן ייסגרו להתאמת מועמדים ויוסרו אוטומטית מלוח הפרסום והתזמונים בקבוצות פייסבוק.
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDeactivateMissing(false)}
                  className="min-h-9 rounded-xl border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/50 text-xs font-semibold px-3.5 shrink-0 motion-reduce:transition-none"
                >
                  עבור להוספה בלבד
                </Button>
              </div>

              <details className="group rounded-xl border border-amber-200/80 dark:border-amber-800/80 bg-white/80 dark:bg-slate-900/70 px-3.5 py-2.5 text-xs">
                <summary className="cursor-pointer font-semibold text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 list-none select-none tabular-nums">
                  <span>צפייה במשרות שיעברו לאופליין ({positionsToDeactivate.length})</span>
                  <ChevronDown className="w-4 h-4 text-amber-700 dark:text-amber-400 transition-transform group-open:rotate-180 motion-reduce:transition-none shrink-0" />
                </summary>
                <ul className="mt-2.5 pt-2.5 border-t border-amber-100 dark:border-amber-900/60 divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
                  {positionsToDeactivate.map((pos) => (
                    <li key={pos.id} className="py-1.5 flex items-center justify-between gap-3 text-slate-700 dark:text-slate-200">
                      <span className="font-semibold truncate">{pos.title}</span>
                      {pos.location && (
                        <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 shrink-0">
                          <MapPin className="w-3 h-3" />
                          <span>{pos.location}</span>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          )}

          {activeMode && deactivateMissing && positionsToDeactivate.length === 0 && employerActivePositions.length > 0 && (
            <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 px-4 py-3 flex items-center justify-between gap-3 flex-wrap text-xs text-emerald-900 dark:text-emerald-200">
              <div className="flex items-center gap-2 font-semibold tabular-nums">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  כל המשרות הפעילות הקיימות של הלקוח ({employerActivePositions.length}) נמצאות בעדכון — אף משרה לא תעבור לאופליין.
                </span>
              </div>
            </div>
          )}

          {activeMode && !deactivateMissing && employerActivePositions.length > 0 && (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <RefreshCw className="w-4 h-4 text-slate-400 shrink-0" />
                <span>
                  מצב <span className="font-semibold text-slate-900 dark:text-slate-100">הוספה ועדכון בלבד</span> — משרות פעילות קיימות של הלקוח שלא הופיעו בקובץ יישארו פעילות.
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeactivateMissing(true)}
                className="min-h-9 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 hover:bg-slate-50 text-xs font-semibold px-3.5 shrink-0 motion-reduce:transition-none"
              >
                הפעל סנכרון מלא
              </Button>
            </div>
          )}

          {/* אריחי סינון לחיצים (KPI Filter Tiles) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3" role="tablist" aria-label="סינון משרות בסקירה">
            {(
              [
                { id: 'all' as const, label: 'הכל', count: jobs.length, countTone: 'text-slate-900 dark:text-slate-100' },
                { id: 'new' as const, label: 'חדשות ליצירה', count: newToCreateCount, countTone: 'text-emerald-700 dark:text-emerald-400' },
                { id: 'existing' as const, label: 'קיימות לעדכון', count: existingToUpdateCount, countTone: 'text-sky-700 dark:text-sky-400' },
                { id: 'needs_attention' as const, label: 'דורשות השלמה', count: needsAttentionCount, countTone: 'text-amber-700 dark:text-amber-400' },
                { id: 'skipped' as const, label: 'בדילוג', count: skippedCount, countTone: 'text-slate-500 dark:text-slate-400' },
              ]
            ).map((tile) => {
              const isActive = reviewFilter === tile.id
              return (
                <button
                  key={tile.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setReviewFilter(tile.id)}
                  className={`rounded-2xl border p-4 text-start transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                    isActive
                      ? 'bg-white dark:bg-slate-900 border-teal-600 dark:border-teal-500 ring-1 ring-teal-600/30 shadow-xs'
                      : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-700 hover:border-slate-300'
                  }`}
                >
                  <div className={`text-2xl font-semibold tabular-nums ${tile.countTone}`}>
                    {tile.count}
                  </div>
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mt-1">
                    {tile.label}
                  </div>
                </button>
              )
            })}
          </div>

          {/* שורת חיפוש וכלים */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={reviewSearch}
                onChange={(e) => setReviewSearch(e.target.value)}
                placeholder="חיפוש מהיר במשרות לפי כותרת, מיקום או תגיות..."
                className="ps-10 pe-9 min-h-11 rounded-xl border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              {reviewSearch && (
                <button
                  type="button"
                  onClick={() => setReviewSearch('')}
                  className="absolute end-2 top-1/2 -translate-y-1/2 min-h-8 min-w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
                  aria-label="נקה חיפוש במשרות"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <Button
                type="button"
                variant="outline"
                onClick={toggleExpandAllVisible}
                disabled={filteredJobs.length === 0}
                className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 text-xs font-semibold gap-1.5 px-3.5 motion-reduce:transition-none"
              >
                <ChevronsUpDown className="w-4 h-4 text-slate-500" />
                {allVisibleExpanded ? 'כווץ הכל' : 'הרחב הכל'}
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={confirmAll}
                disabled={pendingApprovalCount === 0}
                className="min-h-11 rounded-xl border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 text-xs font-semibold gap-1.5 px-4 tabular-nums motion-reduce:transition-none"
              >
                <CheckCircle2 className="w-4 h-4" />
                אשר הכל ({pendingApprovalCount})
              </Button>
            </div>
          </div>

          {/* רשימת כרטיסי משרות או מצב ריק בסינון */}
          {filteredJobs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 px-4 text-center space-y-3">
              <Search className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                לא נמצאו משרות התואמות לסינון או לחיפוש הנוכחי.
              </p>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setReviewFilter('all')
                    setReviewSearch('')
                  }}
                  className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 text-xs font-semibold px-4 motion-reduce:transition-none"
                >
                  נקה סינון
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              {filteredJobs.map((entry) => {
                const {
                  job,
                  realIdx,
                  data,
                  readiness: liveReadiness,
                  isSkipped,
                  isConfirmed,
                  hasDuplicate,
                } = entry
                const isExpanded = expandedIds.has(job.id)
                const nextJobInArray = realIdx < jobs.length - 1 ? jobs[realIdx + 1] : null
                const nextJobTitle = nextJobInArray
                  ? nextJobInArray.editData?.title || nextJobInArray.parsed.title
                  : ''

                const geoSummary = liveReadiness.geography.nationwide
                  ? 'כל הארץ'
                  : liveReadiness.geography.remote
                    ? 'עבודה מרחוק'
                    : liveReadiness.geography.measurableCities.length > 0
                      ? `${liveReadiness.geography.measurableCities.slice(0, 2).join(', ')} (${liveReadiness.geography.radiusKm} ק״מ)`
                      : ''

                return (
                  <article
                    key={job.id}
                    className={`rounded-2xl border transition-colors motion-reduce:transition-none ${
                      isSkipped
                        ? 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 opacity-70'
                        : isConfirmed
                          ? 'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 shadow-xs'
                          : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 shadow-xs'
                    }`}
                  >
                    {/* שורת תקציר הכרטיס */}
                    <div
                      className="flex flex-col md:flex-row md:items-start justify-between gap-4 p-4 md:p-5 cursor-pointer"
                      onClick={() => toggleExpanded(job.id)}
                    >
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        {/* מספר סידורי מקורי */}
                        <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center text-xs font-semibold tabular-nums shrink-0 mt-0.5">
                          {realIdx + 1}
                        </div>

                        <div className="min-w-0 flex-1 space-y-2.5">
                          {/* שורה ראשית: כותרת + תגית חדשה/קיימת + מיקום/שכר/סוג העסקה */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                              {data.title || 'משרה ללא כותרת'}
                            </h3>

                            {hasDuplicate ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-2.5 py-0.5 text-xs font-semibold text-sky-800 dark:text-sky-200">
                                קיימת אצל הלקוח
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                                חדשה
                              </span>
                            )}

                            {isConfirmed && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-0.5 text-xs font-semibold">
                                <Check className="w-3 h-3" />
                                מאושרת
                              </span>
                            )}

                            {isSkipped && (
                              <span className="inline-flex items-center rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2.5 py-0.5 text-xs font-semibold">
                                בדילוג
                              </span>
                            )}

                            {data.enrichedFrom && (
                              <span
                                title={`הושלם מ: ${data.enrichedFrom.sourceTitle} (${data.enrichedFrom.fields.join(', ')})`}
                                className="inline-flex items-center gap-1 rounded-full bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 px-2.5 py-0.5 text-xs font-semibold text-teal-800 dark:text-teal-200"
                              >
                                <Sparkles className="w-3 h-3 shrink-0" />
                                {data.enrichedFrom.source === 'upload-doc'
                                  ? 'שולב מקובץ Word'
                                  : 'הושלם מהיסטוריית הלקוח'}
                              </span>
                            )}
                          </div>

                          {/* מטא-דאטה: מיקום, שכר, סוג העסקה, ציון שלמות */}
                          <div className="flex items-center gap-2 flex-wrap text-xs text-slate-600 dark:text-slate-300">
                            {data.location && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1">
                                <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                {data.location}
                              </span>
                            )}
                            {data.salaryRange && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 tabular-nums">
                                <Wallet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                {data.salaryRange}
                              </span>
                            )}
                            {data.employmentType && data.employmentType !== 'לא צוין' && (
                              <span className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1">
                                {data.employmentType}
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-xs font-semibold tabular-nums ${confidenceTone(
                                data.confidence
                              )}`}
                              title="ציון שלמות חילוץ"
                            >
                              שלמות {data.confidence}%
                            </span>
                          </div>

                          {/* בורר פעולה מיידי בשורה עצמה כשנמצאה משרה קיימת */}
                          {hasDuplicate && (
                            <div
                              className="flex items-center gap-2 flex-wrap rounded-xl border border-sky-200/80 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 px-3 py-2 text-xs"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="text-sky-950 dark:text-sky-200 font-semibold">
                                משרה תואמת בתיק (&quot;{job.parsed.duplicate?.title}&quot;):
                              </span>
                              <div className="inline-flex items-center rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 p-0.5 gap-0.5">
                                {(
                                  [
                                    { mode: 'update' as const, label: 'עדכן קיימת' },
                                    { mode: 'create' as const, label: 'צור כנוספת' },
                                    { mode: 'skip' as const, label: 'דלג' },
                                  ]
                                ).map((opt) => (
                                  <button
                                    key={opt.mode}
                                    type="button"
                                    onClick={() => updateDuplicateAction(job.id, opt.mode)}
                                    className={`min-h-8 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${
                                      job.duplicateAction === opt.mode
                                        ? 'bg-teal-700 text-white'
                                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* תגיות מוכנות התאמת מועמדים */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                                liveReadiness.role.ok
                                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                                  : 'border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                              }`}
                            >
                              {liveReadiness.role.ok ? (
                                <>
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                  <span>מקצוע: {liveReadiness.role.labels.slice(0, 2).join(', ')}</span>
                                </>
                              ) : (
                                <>
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>חסר זיהוי מקצוע בכותרת</span>
                                </>
                              )}
                            </span>

                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums ${
                                liveReadiness.geography.ok
                                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                                  : 'border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                              }`}
                            >
                              {liveReadiness.geography.ok ? (
                                <>
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    מיקום: {geoSummary}
                                    {liveReadiness.geography.shuttleCities.length > 0
                                      ? ` + הסעות (${liveReadiness.geography.shuttleCities.length})`
                                      : ''}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>חסר מיקום מדיד (12 ק״מ)</span>
                                </>
                              )}
                            </span>

                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums ${
                                liveReadiness.requirements.ok
                                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                                  : 'border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                              }`}
                            >
                              {liveReadiness.requirements.ok ? (
                                <>
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                  <span>דרישות: {liveReadiness.requirements.total}</span>
                                </>
                              ) : (
                                <>
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>חסרות דרישות</span>
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* כפתורי פעולה של הכרטיס */}
                      <div
                        className="flex items-center gap-1.5 shrink-0 self-end md:self-start"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!isSkipped && !isConfirmed && (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => confirmJob(job.id)}
                              className="min-h-10 rounded-xl border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 text-xs font-semibold gap-1.5 px-3 motion-reduce:transition-none"
                              title="אשר משרה"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              אשר
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => skipJob(job.id)}
                              className="min-h-10 rounded-xl border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 text-xs font-semibold gap-1 px-3 motion-reduce:transition-none"
                              title="דלג על משרה זו"
                            >
                              <SkipForward className="w-3.5 h-3.5" />
                              דלג
                            </Button>
                          </>
                        )}

                        {isConfirmed && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setJobs((prev) =>
                                prev.map((j) => (j.id === job.id ? { ...j, status: 'pending' } : j))
                              )
                            }
                            className="min-h-10 rounded-xl border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 text-xs font-semibold gap-1 px-3 motion-reduce:transition-none"
                            title="בטל אישור"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            בטל אישור
                          </Button>
                        )}

                        {isSkipped && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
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
                            className="min-h-10 rounded-xl border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 hover:bg-teal-50 text-xs font-semibold px-3 motion-reduce:transition-none"
                          >
                            שחזר
                          </Button>
                        )}

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => toggleExpanded(job.id)}
                          className="min-h-10 rounded-xl border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 text-xs font-semibold gap-1 px-3 motion-reduce:transition-none"
                          aria-expanded={isExpanded}
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="w-4 h-4" />
                              סגור
                            </>
                          ) : (
                            <>
                              <ChevronDown className="w-4 h-4" />
                              עריכה
                            </>
                          )}
                        </Button>

                        <button
                          type="button"
                          onClick={() => removeJob(job.id)}
                          className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30"
                          title="הסר משרה מהרשימה"
                          aria-label={`הסר את המשרה ${data.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* טופס עריכה מורחב ב-3 קבוצות ברורות */}
                    {isExpanded && (
                      <div className="border-t border-slate-200/80 dark:border-slate-800 p-4 md:p-6 space-y-6 bg-slate-50/40 dark:bg-slate-800/20 rounded-b-2xl">
                        {liveReadiness.issues.length > 0 && (
                          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
                            <div className="font-semibold">המלצות לחיזוק התאמת המועמדים במשרה זו:</div>
                            {liveReadiness.issues.map((issue, issueIdx) => (
                              <div key={issueIdx} className="flex items-start gap-2">
                                <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                <span>{issue}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* קבוצה 1: פרטי ליבה ומיקום */}
                        <div className="space-y-3">
                          <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            1. פרטי ליבה ומיקום
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5">
                            <div className="lg:col-span-5 space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                שם המשרה <span className="text-rose-600">*</span>
                              </label>
                              <Input
                                value={data.title}
                                onChange={(e) => updateEdit(job.id, 'title', e.target.value)}
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>

                            <div className="lg:col-span-3 space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                מיקום (עיר / אזור)
                              </label>
                              <Input
                                value={data.location}
                                onChange={(e) => updateEdit(job.id, 'location', e.target.value)}
                                placeholder="אשדוד / חיפה / כל הארץ"
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>

                            <div className="lg:col-span-2 space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                סוג העסקה
                              </label>
                              <select
                                value={data.employmentType}
                                onChange={(e) => updateEdit(job.id, 'employmentType', e.target.value)}
                                className="w-full min-h-11 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-sm focus-visible:outline-none focus-visible:border-teal-600 focus-visible:ring-2 focus-visible:ring-teal-600/20"
                              >
                                {EMPLOYMENT_TYPES.map((t) => (
                                  <option key={t} value={t}>
                                    {t}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="lg:col-span-2 space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                מספר תקנים
                              </label>
                              <Input
                                type="number"
                                min={1}
                                max={500}
                                value={data.openings || 1}
                                onChange={(e) =>
                                  updateEdit(job.id, 'openings', Math.max(1, Number(e.target.value) || 1))
                                }
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm tabular-nums"
                              />
                            </div>
                          </div>
                        </div>

                        {/* קבוצה 2: תנאי העסקה ואיש קשר */}
                        <div className="border-t border-slate-200/70 dark:border-slate-800 pt-5 space-y-3">
                          <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            2. תנאי העסקה ואיש קשר
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                שכר
                              </label>
                              <Input
                                value={data.salaryRange}
                                onChange={(e) => updateEdit(job.id, 'salaryRange', e.target.value)}
                                placeholder="לדוגמה: 10,000–12,000 ₪"
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                שעות עבודה
                              </label>
                              <Input
                                value={data.workHours}
                                onChange={(e) => updateEdit(job.id, 'workHours', e.target.value)}
                                placeholder="לדוגמה: 08:00–17:00"
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                הסעות / הגעה
                              </label>
                              <Input
                                value={data.transportation}
                                onChange={(e) => updateEdit(job.id, 'transportation', e.target.value)}
                                placeholder="הסעות מאשקלון וקריית גת / הגעה עצמאית"
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                תנאים נלווים
                              </label>
                              <Input
                                value={data.benefits}
                                onChange={(e) => updateEdit(job.id, 'benefits', e.target.value)}
                                placeholder="ארוחות, בונוסים, קרן השתלמות..."
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                שם איש קשר
                              </label>
                              <Input
                                value={data.contactName}
                                onChange={(e) => updateEdit(job.id, 'contactName', e.target.value)}
                                placeholder="שם איש הקשר אצל הלקוח"
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                אימייל איש קשר לשליחת מועמדים
                              </label>
                              <Input
                                type="email"
                                dir="ltr"
                                value={data.contactEmail || ''}
                                onChange={(e) => updateEdit(job.id, 'contactEmail', e.target.value)}
                                placeholder="hr@client.co.il"
                                className="min-h-11 rounded-xl bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm"
                              />
                            </div>
                          </div>
                        </div>

                        {/* קבוצה 3: תיאור, דרישות ותגיות */}
                        <div className="border-t border-slate-200/70 dark:border-slate-800 pt-5 space-y-4">
                          <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            3. תיאור, דרישות ותגיות
                          </h4>

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                תיאור התפקיד
                              </label>
                              <textarea
                                value={data.description}
                                onChange={(e) => updateEdit(job.id, 'description', e.target.value)}
                                rows={5}
                                className="w-full min-h-32 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 text-sm focus-visible:outline-none focus-visible:border-teal-600 focus-visible:ring-2 focus-visible:ring-teal-600/20 resize-y leading-relaxed"
                                dir="auto"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                                דרישות התפקיד (מומלץ לציין חובה / יתרון בכל שורה)
                              </label>
                              <textarea
                                value={data.requirements}
                                onChange={(e) => updateEdit(job.id, 'requirements', e.target.value)}
                                rows={5}
                                className="w-full min-h-32 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 text-sm focus-visible:outline-none focus-visible:border-teal-600 focus-visible:ring-2 focus-visible:ring-teal-600/20 resize-y leading-relaxed"
                                dir="auto"
                              />
                            </div>
                          </div>

                          {/* תגיות נבחרות */}
                          <div className="space-y-2">
                            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                              תגיות נבחרות ({data.tags.length}/15)
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              {data.tags.map((tag, ti) => (
                                <span
                                  key={`${tag}-${ti}`}
                                  className="inline-flex items-center gap-1.5 text-xs font-semibold bg-teal-50 dark:bg-teal-950/50 text-teal-900 dark:text-teal-200 border border-teal-200 dark:border-teal-800 rounded-lg px-2.5 py-1.5"
                                >
                                  <span>{tag}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const newTags = data.tags.filter((_, i) => i !== ti)
                                      updateEdit(job.id, 'tags', newTags)
                                    }}
                                    className="text-teal-700 dark:text-teal-300 hover:text-rose-600 rounded-lg p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40"
                                    aria-label={`הסר תגית ${tag}`}
                                  >
                                    <X className="w-3 h-3" />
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

                          {/* תגיות מוצעות */}
                          {data.suggestedTags && data.suggestedTags.length > 0 && (
                            <div className="space-y-1.5">
                              <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                                תגיות מוצעות מהטקסט ({data.suggestedTags.length}) — לחצו להוספה
                              </span>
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
                                    className="inline-flex items-center gap-1 text-xs bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 hover:border-teal-600 hover:text-teal-800 disabled:opacity-40 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
                                  >
                                    <Plus className="w-3 h-3" />
                                    {tag}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {data.rejectedTags && data.rejectedTags.length > 0 && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-start gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                              <span>תגיות שסוננו באימות מול טקסט המקור: {data.rejectedTags.join(', ')}</span>
                            </div>
                          )}

                          {/* פאנל מתקפל להצגת טקסט המקור של המשרה */}
                          {data.originalText && (
                            <details className="group rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs">
                              <summary className="cursor-pointer font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2 list-none select-none">
                                <span>הצג טקסט מקור שחולץ למשרה זו</span>
                                <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180 motion-reduce:transition-none shrink-0" />
                              </summary>
                              <pre
                                dir="auto"
                                className="mt-3 whitespace-pre-wrap font-sans text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-h-56 overflow-y-auto border-t border-slate-100 dark:border-slate-800 pt-3"
                              >
                                {data.originalText}
                              </pre>
                            </details>
                          )}
                        </div>

                        {/* פעולות סיום עריכה + מיזוג בטוח לפי אינדקס מקורי */}
                        <div className="border-t border-slate-200/70 dark:border-slate-800 pt-4 flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Button
                              type="button"
                              onClick={() => confirmJob(job.id)}
                              className="min-h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold gap-1.5 px-4 motion-reduce:transition-none"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              אשר משרה וסגור עריכה
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => skipJob(job.id)}
                              className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-xs font-semibold gap-1.5 px-4 motion-reduce:transition-none"
                            >
                              <SkipForward className="w-4 h-4" />
                              סמן לדילוג
                            </Button>
                          </div>

                          {nextJobInArray && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => mergeWithNext(realIdx)}
                              className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-teal-600 hover:text-teal-800 text-xs font-semibold gap-1.5 px-3.5 tabular-nums motion-reduce:transition-none"
                            >
                              <Merge className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[260px]">
                                מזג עם המשרה הבאה (#{realIdx + 2}: {nextJobTitle})
                              </span>
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          {saveError && (
            <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          {/* סרגל שמירה תחתון צף — משטח ה-Glass היחיד במסך */}
          <div className="sticky bottom-4 z-30 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md rounded-2xl border border-slate-200/80 dark:border-slate-700 p-4 shadow-lg flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                סה״כ {confirmedCount} משרות לשמירה תחת{' '}
                <span className="text-teal-800 dark:text-teal-300">
                  {selectedEmployer?.name || 'הלקוח הנבחר'}
                </span>
              </div>
              <div className="flex items-center gap-3 flex-wrap text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  {newToCreateCount} חדשות ייווצרו
                </span>
                <span>·</span>
                <span className="text-sky-700 dark:text-sky-400 font-semibold">
                  {existingToUpdateCount} קיימות יעודכנו
                </span>
                {activeMode && deactivateMissing && positionsToDeactivate.length > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                      {positionsToDeactivate.length} יעברו לאופליין
                    </span>
                  </>
                )}
                {skippedCount > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-slate-500">{skippedCount} בדילוג</span>
                  </>
                )}
              </div>
            </div>

            <Button
              type="button"
              onClick={handleSave}
              disabled={
                isSaving ||
                !selectedEmployerId ||
                (confirmedCount === 0 &&
                  !(
                    activeMode &&
                    deactivateMissing &&
                    keepActivePositionIds.length > 0 &&
                    positionsToDeactivate.length > 0
                  ))
              }
              className="min-h-12 px-7 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-sm gap-2 tabular-nums motion-reduce:transition-none disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  מעדכן ושומר משרות...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  שמור ועדכן משרות ({confirmedCount})
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════ */}
      {/*  STEP 3 — DONE (כרטיס סיום אלגנטי ושימושי)         */}
      {/* ═══════════════════════════════════════════════════ */}
      {step === 'done' && (
        <section className="max-w-2xl mx-auto rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-6 md:p-8 space-y-6 shadow-xs">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                עדכון המשרות הושלם בהצלחה
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                כל המשרות שנבחרו שויכו ללקוח{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {selectedEmployer?.name || 'הלקוח הנבחר'}
                </span>
              </p>
            </div>
          </div>

          {/* אריחי תוצאה נקיים */}
          <div
            className={`grid gap-3 ${
              duplicateSkippedCount > 0 || failedCount > 0
                ? 'grid-cols-2 sm:grid-cols-4'
                : 'grid-cols-1 sm:grid-cols-3'
            }`}
          >
            <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30 p-4">
              <div className="text-3xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {savedCount}
              </div>
              <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 mt-1">
                משרות חדשות נוצרו
              </div>
            </div>

            <div className="rounded-2xl border border-sky-200/80 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 p-4">
              <div className="text-3xl font-semibold tabular-nums text-sky-700 dark:text-sky-400">
                {updatedCount}
              </div>
              <div className="text-xs font-semibold text-sky-900 dark:text-sky-200 mt-1">
                משרות קיימות עודכנו
              </div>
            </div>

            <div className="rounded-2xl border border-amber-200/80 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 p-4">
              <div className="text-3xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {deactivatedCount}
              </div>
              <div className="text-xs font-semibold text-amber-900 dark:text-amber-200 mt-1">
                הועברו לאופליין
              </div>
            </div>

            {(duplicateSkippedCount > 0 || failedCount > 0) && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4">
                <div
                  className={`text-3xl font-semibold tabular-nums ${
                    failedCount > 0
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {duplicateSkippedCount + failedCount}
                </div>
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mt-1">
                  {failedCount > 0 ? `דולגו / נכשלו (${failedCount} שגיאות)` : 'משרות דולגו'}
                </div>
              </div>
            )}
          </div>

          {/* פירוט משרות שהועברו לאופליין והוסרו מלוח פייסבוק */}
          {(deactivatedPositionsList.length > 0 || pausedFacebookSchedulesCount > 0) && (
            <div className="rounded-2xl border border-amber-200/80 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-950 dark:text-amber-100">
                  <PowerOff className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span>משרות שהועברו לאופליין והוסרו מלוח הפרסום בקבוצות פייסבוק</span>
                </div>
                {pausedFacebookSchedulesCount > 0 && (
                  <span className="rounded-full bg-amber-100 dark:bg-amber-900/60 px-2.5 py-0.5 text-xs font-semibold text-amber-900 dark:text-amber-200 tabular-nums">
                    {pausedFacebookSchedulesCount} תזמוני פייסבוק נעצרו
                  </span>
                )}
              </div>

              {deactivatedPositionsList.length > 0 && (
                <ul className="divide-y divide-amber-200/60 dark:divide-amber-800/60 max-h-44 overflow-y-auto text-xs">
                  {deactivatedPositionsList.map((pos) => (
                    <li key={pos.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {pos.title}
                        </span>
                        {pos.location && (
                          <span className="text-slate-500 dark:text-slate-400 shrink-0">
                            · {pos.location}
                          </span>
                        )}
                      </div>
                      <span className="rounded-full bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 px-2.5 py-0.5 text-amber-800 dark:text-amber-300 font-semibold shrink-0">
                        באופליין · הוסר מפייסבוק
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* רשימת המשרות שנשמרו / עודכנו */}
          {jobs.some((j) => j.status === 'saved' || j.status === 'updated' || j.status === 'error') && (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 divide-y divide-slate-200/70 dark:divide-slate-800 max-h-64 overflow-y-auto">
              {jobs
                .filter((j) => j.status === 'saved' || j.status === 'updated' || j.status === 'error')
                .map((j) => {
                  const title = j.editData?.title || j.parsed.title
                  if (j.status === 'error') {
                    return (
                      <div
                        key={j.id}
                        className="px-4 py-3 text-xs flex items-center justify-between gap-3 text-rose-700 dark:text-rose-300"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <XCircle className="w-4 h-4 shrink-0" />
                          <span className="font-semibold truncate">{title}</span>
                          {j.error && <span className="text-rose-600">({j.error})</span>}
                        </div>
                        <span className="rounded-full bg-rose-100 dark:bg-rose-950 px-2.5 py-0.5 font-semibold shrink-0">
                          שגיאה
                        </span>
                      </div>
                    )
                  }

                  return (
                    <div
                      key={j.id}
                      className="px-4 py-3 text-xs flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CheckCircle2
                          className={`w-4 h-4 shrink-0 ${
                            j.status === 'updated'
                              ? 'text-sky-600 dark:text-sky-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        />
                        <span className="text-slate-900 dark:text-slate-100 font-semibold truncate">
                          {title}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-semibold shrink-0 ${
                            j.status === 'updated'
                              ? 'bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-200'
                              : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200'
                          }`}
                        >
                          {j.status === 'updated' ? 'עודכנה' : 'נוצרה'}
                        </span>
                      </div>

                      {j.savedPositionId && (
                        <Link
                          href={`/dashboard/positions/${j.savedPositionId}`}
                          className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-semibold shrink-0"
                        >
                          <span>פתיחת משרה</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      )}
                    </div>
                  )
                })}
            </div>
          )}

          {/* שורת פעולות המשך */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {selectedEmployerId && (
              <Link href={`/dashboard/employers/${selectedEmployerId}`}>
                <Button className="min-h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold gap-2 px-5 motion-reduce:transition-none">
                  <Building2 className="w-4 h-4" />
                  לתיק הלקוח
                </Button>
              </Link>
            )}

            <Button
              type="button"
              variant="outline"
              onClick={resetForMoreUploads}
              className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 text-xs font-semibold gap-2 px-4 motion-reduce:transition-none"
            >
              <Plus className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              העלאה נוספת ללקוח זה
            </Button>

            <Link href="/dashboard/positions">
              <Button
                variant="outline"
                className="min-h-11 rounded-xl border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 text-xs font-semibold gap-2 px-4 motion-reduce:transition-none"
              >
                <Briefcase className="w-4 h-4" />
                לכל המשרות
              </Button>
            </Link>
          </div>
        </section>
      )}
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
        className="min-h-8 text-xs font-semibold inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-teal-800 border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-600 rounded-lg px-2.5 py-1.5 bg-white dark:bg-slate-900 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
      >
        <Plus className="w-3.5 h-3.5" />
        הוסף תגית
      </button>
    )
  }

  return (
    <div className="inline-flex items-center gap-1.5">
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
        className="min-h-8 text-xs bg-white dark:bg-slate-900 border border-teal-600 rounded-lg px-2.5 py-1 text-slate-900 dark:text-slate-100 w-32 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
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
        className="min-h-8 min-w-8 inline-flex items-center justify-center rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
        aria-label="אשר הוספת תגית"
      >
        <Check className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => {
          setAdding(false)
          setVal('')
        }}
        className="min-h-8 min-w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/30"
        aria-label="בטל הוספת תגית"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}
