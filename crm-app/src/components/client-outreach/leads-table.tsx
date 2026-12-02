"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import {
  ArrowRight,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Phone,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  XCircle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { GmailLogo } from "@/components/client-outreach/brand-logos"
import { BrandLoader } from "@/components/brand-loader"

type LeadStatus = "new" | "contacted" | "responded" | "not_relevant"

interface Lead {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  status: LeadStatus
  notes: string | null
  createdAt: string
  jobType: string | null
  seekingWorkers: boolean | null
  followUpAt: string | null
  handled: boolean
  recruitedAt: string | null
  emailSentAt: string | null
  autoCallEnabled: boolean
  voiceCallAttemptedAt: string | null
  voiceCallAt: string | null
  voiceCallInterested: boolean | null
  voiceCallResult: "answered" | "no_answer" | "busy" | "failed" | "voicemail" | null
}

type LeadPatch = Partial<{
  name: string | null
  status: LeadStatus
  notes: string | null
  jobType: string | null
  seekingWorkers: boolean | null
  followUpAt: string | null
  handled: boolean
  recruited: boolean
  autoCallEnabled: boolean
}>

type View =
  | "all"
  | "has_email"
  | "followup_today"
  | "needs_handling"
  | "interested"
  | "call_queue"
  | "called"
  | "answered"
  | "no_answer"
  | "email_sent"
  | "recruited"
  | "not_relevant"

const VIEW_LABELS: Record<View, string> = {
  all: "כל הלידים",
  has_email: "עם מייל",
  followup_today: "לחזור אליהם היום",
  needs_handling: "מחכים לטיפול",
  interested: "אמרו שמחפשים",
  call_queue: "צפויים לקבל שיחה",
  called: "חייגנו אליהם",
  answered: "היה מענה",
  no_answer: "לא היה מענה",
  email_sent: "נשלח מייל",
  recruited: "גויסו כלקוחות",
  not_relevant: "לא רלוונטי",
}

const VIEWS_BY_MODE: Record<"leads" | "calls", View[]> = {
  leads: ["all", "has_email", "followup_today", "needs_handling", "interested", "email_sent", "recruited", "not_relevant"],
  calls: ["called", "call_queue", "answered", "no_answer", "interested", "followup_today"],
}

const STATUS_LABELS: Record<LeadStatus, string> = {
  new: "חדש",
  contacted: "נוצר קשר",
  responded: "הגיב",
  not_relevant: "לא רלוונטי",
}

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"]
const PAGE_SIZE = 50
// חייב להתאים ל-CALL_RESULT_GRACE_MINUTES ב-lib/client-lead-calls.ts (לא מיובא - הקובץ ההוא טוען prisma)
const CALL_RESULT_GRACE_MS = 5 * 60 * 1000

type ChipTone = "green" | "amber" | "blue" | "slate" | "red"

/** תוצאת חיוג מפורשת (voiceCallResult) → צ'יפ: צבע + טקסט. */
const CALL_RESULT_CHIP: Record<NonNullable<Lead["voiceCallResult"]>, { tone: ChipTone; label: string }> = {
  answered: { tone: "green", label: "נענה" },
  no_answer: { tone: "red", label: "אין מענה" },
  busy: { tone: "amber", label: "תפוס" },
  failed: { tone: "red", label: "נכשל" },
  voicemail: { tone: "amber", label: "תא קולי" },
}

const selectClass =
  "h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

function formatDate(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleString("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function Chip({ tone, children }: { tone: ChipTone; children: React.ReactNode }) {
  const tones = {
    green: "bg-emerald-50 text-emerald-700 border-emerald-200",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    blue: "bg-sky-50 text-sky-700 border-sky-200",
    slate: "bg-slate-50 text-slate-600 border-slate-200",
    red: "bg-red-50 text-red-700 border-red-200",
  }
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  )
}

function callState(lead: Lead, now: number): { tone: ChipTone; label: string; date: string | null } {
  const attemptedOrAnswered = lead.voiceCallAt ?? lead.voiceCallAttemptedAt
  // תוצאה מפורשת (מהבוט / מ-Twilio / מרשת הביטחון) גוברת על הערכה לפי זמן
  if (lead.voiceCallAt || lead.voiceCallResult === "answered") {
    return { ...CALL_RESULT_CHIP.answered, date: attemptedOrAnswered }
  }
  if (lead.voiceCallResult) {
    return { ...CALL_RESULT_CHIP[lead.voiceCallResult], date: attemptedOrAnswered }
  }
  if (lead.voiceCallAttemptedAt) {
    const waiting = now - new Date(lead.voiceCallAttemptedAt).getTime() < CALL_RESULT_GRACE_MS
    return waiting
      ? { tone: "amber", label: "ממתין לתוצאה", date: lead.voiceCallAttemptedAt }
      : { ...CALL_RESULT_CHIP.no_answer, date: lead.voiceCallAttemptedAt }
  }
  if (!lead.phone) return { tone: "slate", label: "אין טלפון", date: null }
  if (lead.autoCallEnabled && lead.status !== "not_relevant") return { tone: "blue", label: "בתור לחיוג", date: null }
  return { tone: "slate", label: "לא חויג", date: null }
}

export function ClientLeadsTable({ mode }: { mode: "leads" | "calls" }) {
  const { data: session, status: sessionStatus } = useSession()
  const views = VIEWS_BY_MODE[mode]

  const [view, setView] = useState<View>(views[0])
  const [ready, setReady] = useState(false)
  const [search, setSearch] = useState("")
  const [q, setQ] = useState("")
  const [jobType, setJobType] = useState("")
  const [year, setYear] = useState("")
  const [month, setMonth] = useState("")
  const [day, setDay] = useState("")
  const [page, setPage] = useState(1)

  const [leads, setLeads] = useState<Lead[]>([])
  const [total, setTotal] = useState(0)
  const [emailQueue, setEmailQueue] = useState<Record<string, string>>({})
  const [viewCounts, setViewCounts] = useState<Record<string, number>>({})
  const [jobTypes, setJobTypes] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // "בחר את כולם": הפעולה חלה על כל מה שמתאים לסינון, גם מעבר לעמוד המוצג
  const [allMatching, setAllMatching] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [bulkDate, setBulkDate] = useState("")
  const [busy, setBusy] = useState(false)
  const [callingId, setCallingId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // התצוגה ההתחלתית מגיעה מהקישור (קוביות הלוח מובילות לכאן עם ?view=...)
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("view") as View | null
    if (requested && requested in VIEW_LABELS) setView(requested)
    setReady(true)
  }, [])

  const visibleViews = useMemo(() => (views.includes(view) ? views : [view, ...views]), [views, view])

  const loadStats = useCallback(() => {
    fetch("/api/client-leads/stats")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return
        setViewCounts(data.views || {})
        setJobTypes(data.jobTypes || [])
      })
      .catch(() => {})
  }, [])

  const loadLeads = useCallback(() => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams({ view, page: String(page), pageSize: String(PAGE_SIZE) })
    if (q) params.set("q", q)
    if (jobType) params.set("jobType", jobType)
    if (year) params.set("year", year)
    if (year && month) params.set("month", month)
    if (year && month && day) params.set("day", day)

    fetch(`/api/client-leads?${params.toString()}`)
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "טעינת הלידים נכשלה")
        setLeads(data.leads || [])
        setTotal(data.total || 0)
        setEmailQueue(data.emailQueue || {})
      })
      .catch((e) => setError(e instanceof Error ? e.message : "טעינת הלידים נכשלה"))
      .finally(() => setLoading(false))
  }, [view, page, q, jobType, year, month, day])

  useEffect(() => {
    if (!ready || session?.user?.role !== "ADMIN") return
    loadLeads()
  }, [ready, session?.user?.role, loadLeads])

  useEffect(() => {
    if (session?.user?.role !== "ADMIN") return
    loadStats()
  }, [session?.user?.role, loadStats])

  const clearSelection = () => {
    setSelected(new Set())
    setAllMatching(false)
  }

  const resetPaging = () => {
    setPage(1)
    clearSelection()
  }

  const selectionBody = () =>
    allMatching
      ? {
          filter: {
            view,
            q: q || null,
            jobType: jobType || null,
            year: year ? Number(year) : null,
            month: year && month ? Number(month) : null,
            day: year && month && day ? Number(day) : null,
          },
        }
      : { ids: [...selected] }

  const selectedCount = allMatching ? total : selected.size

  const runSelected = async () => {
    if (selectedCount === 0) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch("/api/client-leads/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(selectionBody()),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "הפעלת הרשימה נכשלה")
      const parts = [
        `${data.emailQueued} מיילים נכנסו לתור`,
        `${data.callQueued} לידים נכנסו לתור החיוג`,
      ]
      const skipped = data.emailAlreadySent + data.emailAlreadyQueued + data.callAlreadyDone + data.callAlreadyQueued
      if (skipped > 0) parts.push(`${skipped} כבר טופלו או כבר בתור`)
      if (data.notRelevant > 0) parts.push(`${data.notRelevant} לא רלוונטיים דולגו`)
      setNotice(`הרשימה הופעלה (${data.selected} לידים): ${parts.join(", ")}.`)
      clearSelection()
      loadLeads()
      loadStats()
    } catch (e) {
      setError(e instanceof Error ? e.message : "הפעלת הרשימה נכשלה")
    } finally {
      setBusy(false)
    }
  }

  const patchLead = async (id: string, patch: LeadPatch) => {
    setError(null)
    try {
      const res = await fetch(`/api/client-leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "העדכון נכשל")
      setLeads((prev) => prev.map((lead) => (lead.id === id ? { ...lead, ...data.lead } : lead)))
      loadStats()
    } catch (e) {
      setError(e instanceof Error ? e.message : "העדכון נכשל")
    }
  }

  const bulkPatch = async (patch: LeadPatch, label: string) => {
    if (selectedCount === 0) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch("/api/client-leads/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...selectionBody(), patch }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "העדכון נכשל")
      setNotice(`${label}: עודכנו ${data.updated} לידים.`)
      clearSelection()
      loadLeads()
      loadStats()
    } catch (e) {
      setError(e instanceof Error ? e.message : "העדכון נכשל")
    } finally {
      setBusy(false)
    }
  }

  const callNow = async (lead: Lead) => {
    setCallingId(lead.id)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/client-leads/${lead.id}/call`, { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "שגיאה בהתחלת השיחה")
      setNotice(`השיחה אל ${lead.name || lead.phone} יצאה.`)
      loadLeads()
      loadStats()
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה בהתחלת השיחה")
    } finally {
      setCallingId(null)
    }
  }

  if (sessionStatus === "loading") {
    return (
      <div className="p-6 flex items-center justify-center" dir="rtl">
        <BrandLoader size="md" title="טוען מערכת לידים..." rotateTips={false} />
      </div>
    )
  }

  if (session?.user?.role !== "ADMIN") {
    return (
      <div className="p-6 max-w-md mx-auto text-center space-y-3" dir="rtl">
        <ShieldAlert className="h-10 w-10 text-amber-500 mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">אין הרשאה</h1>
        <p className="text-slate-500">המסך זמין לאדמינים בלבד.</p>
      </div>
    )
  }

  const now = Date.now()
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const allOnPageSelected = leads.length > 0 && leads.every((lead) => selected.has(lead.id))
  const currentYear = new Date().getFullYear()
  const years = [currentYear, currentYear - 1, currentYear - 2]
  const columnCount = mode === "calls" ? 10 : 12

  return (
    <div className="p-6 max-w-[1500px] mx-auto space-y-5" dir="rtl">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/client-outreach">
            <Button variant="outline" size="sm">
              <ArrowRight className="h-4 w-4" />
              לוח גיוס לקוחות
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {mode === "calls" ? "שיחות ללקוחות פוטנציאליים" : "טבלת לידים"}
            </h1>
            <p className="text-sm text-slate-500">
              {mode === "calls"
                ? "מי קיבל שיחה, האם היה מענה, מי מעוניין ולמי צריך לחזור."
                : "כל הלידים במקום אחד: מה נשלח, מה קרה, ומה נשאר לטפל."}
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            loadLeads()
            loadStats()
          }}
          disabled={loading}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          רענון
        </Button>
      </div>

      <div className="flex gap-2 flex-wrap">
        {visibleViews.map((v) => (
          <Button
            key={v}
            size="sm"
            variant={view === v ? "default" : "outline"}
            onClick={() => {
              setView(v)
              resetPaging()
            }}
          >
            {VIEW_LABELS[v]}
            <span className="tabular-nums opacity-80">({viewCounts[v] ?? 0})</span>
          </Button>
        ))}
      </div>

      <Card>
        <CardContent className="p-4 flex items-end gap-3 flex-wrap">
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              setQ(search.trim())
              resetPaging()
            }}
          >
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">חיפוש</label>
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="שם, מייל, טלפון או הערה"
                className="w-56"
              />
            </div>
            <Button type="submit" size="sm" variant="outline">
              <Search className="h-4 w-4" />
              חפש
            </Button>
          </form>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">תחום</label>
            <select
              className={selectClass}
              value={jobType}
              onChange={(e) => {
                setJobType(e.target.value)
                resetPaging()
              }}
            >
              <option value="">כל התחומים</option>
              {jobTypes.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">נוצר בשנה</label>
            <select
              className={selectClass}
              value={year}
              onChange={(e) => {
                setYear(e.target.value)
                if (!e.target.value) {
                  setMonth("")
                  setDay("")
                }
                resetPaging()
              }}
            >
              <option value="">כל השנים</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">חודש</label>
            <select
              className={selectClass}
              value={month}
              disabled={!year}
              onChange={(e) => {
                setMonth(e.target.value)
                if (!e.target.value) setDay("")
                resetPaging()
              }}
            >
              <option value="">כל החודשים</option>
              {MONTHS.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">יום</label>
            <select
              className={selectClass}
              value={day}
              disabled={!year || !month}
              onChange={(e) => {
                setDay(e.target.value)
                resetPaging()
              }}
            >
              <option value="">כל הימים</option>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          {(q || jobType || year) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSearch("")
                setQ("")
                setJobType("")
                setYear("")
                setMonth("")
                setDay("")
                resetPaging()
              }}
            >
              נקה סינון
            </Button>
          )}
        </CardContent>
      </Card>

      {selectedCount === 0 && total > 0 && (
        <div>
          <Button size="sm" variant="outline" onClick={() => setAllMatching(true)}>
            <CheckSquare className="h-4 w-4" />
            סמן את כל הרשימה ({total})
          </Button>
        </div>
      )}

      {selectedCount > 0 && (
        <Card className="border-sky-200 bg-sky-50">
          <CardContent className="p-3 flex items-center gap-2 flex-wrap text-sm">
            <span className="font-semibold text-slate-900 tabular-nums">
              {allMatching ? `כל ${total} הלידים בתצוגה נבחרו` : `${selected.size} נבחרו`}
            </span>
            {!allMatching && total > selected.size && (
              <Button size="sm" variant="ghost" className="underline" onClick={() => setAllMatching(true)}>
                סמן את כל {total} הלידים בתצוגה
              </Button>
            )}
            <Button size="sm" disabled={busy} onClick={runSelected}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              הפעל מיילים ושיחות
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => bulkPatch({ handled: true }, "סומנו כטופלו")}>
              סמן טופל
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => bulkPatch({ seekingWorkers: true }, "סומנו כמחפשים עובדים")}>
              מחפשים עובדים
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => bulkPatch({ autoCallEnabled: true }, "נכנסו לתור החיוג")}>
              הכנס לתור חיוג
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => bulkPatch({ autoCallEnabled: false }, "הוצאו מתור החיוג")}>
              הוצא מתור חיוג
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => bulkPatch({ status: "not_relevant" }, "סומנו כלא רלוונטי")}>
              לא רלוונטי
            </Button>
            <span className="flex items-center gap-1">
              <input
                type="date"
                aria-label="תאריך חזרה לנבחרים"
                className={selectClass}
                value={bulkDate}
                onChange={(e) => setBulkDate(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !bulkDate}
                onClick={() => bulkPatch({ followUpAt: bulkDate }, "נקבע תאריך חזרה")}
              >
                קבע תאריך חזרה
              </Button>
            </span>
            <Button size="sm" variant="ghost" onClick={clearSelection}>
              בטל בחירה
            </Button>
          </CardContent>
        </Card>
      )}

      {error && (
        <div className="text-sm text-red-600 flex items-center gap-2">
          <XCircle className="h-4 w-4" />
          {error}
        </div>
      )}
      {notice && <p className="text-sm text-emerald-700">{notice}</p>}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-right text-xs font-semibold text-slate-500">
                <th className="p-3 w-10">
                  <Checkbox
                    aria-label="בחר את כל הלידים בעמוד"
                    checked={allMatching || allOnPageSelected}
                    onCheckedChange={(checked) => {
                      setAllMatching(false)
                      setSelected((prev) => {
                        const next = new Set(prev)
                        for (const lead of leads) {
                          if (checked) next.add(lead.id)
                          else next.delete(lead.id)
                        }
                        return next
                      })
                    }}
                  />
                </th>
                <th className="p-3">ליד</th>
                <th className="p-3">תחום</th>
                {mode === "leads" && <th className="p-3">נוצר</th>}
                {mode === "leads" && <th className="p-3">מייל</th>}
                <th className="p-3">שיחה</th>
                <th className="p-3">מחפשים עובדים</th>
                <th className="p-3">לחזור בתאריך</th>
                <th className="p-3">טופל</th>
                <th className="p-3">גויס</th>
                <th className="p-3">סטטוס</th>
                <th className="p-3">פעולות</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={columnCount} className="p-8 text-center text-slate-400">
                    <BrandLoader
                      size="sm"
                      title="טוען לידים ממאגר 22JOBS..."
                      subtitle="מסנכרן סטטוס שיחות, מיילים ומעקבים"
                      rotateTips={false}
                      className="py-4"
                    />
                  </td>
                </tr>
              )}
              {!loading && leads.length === 0 && (
                <tr>
                  <td colSpan={columnCount} className="p-8 text-center text-slate-500">
                    אין לידים בתצוגה הזו.{" "}
                    <Link href="/dashboard/client-outreach" className="font-semibold underline">
                      להזנת לידים חדשים
                    </Link>
                  </td>
                </tr>
              )}
              {!loading &&
                leads.map((lead) => {
                  const call = callState(lead, now)
                  const queuedAt = lead.email ? emailQueue[lead.email] : undefined
                  const followUpDue =
                    lead.followUpAt && !lead.handled && new Date(lead.followUpAt).getTime() <= now + 12 * 60 * 60 * 1000
                  return (
                    <LeadRows
                      key={lead.id}
                      lead={lead}
                      mode={mode}
                      call={call}
                      queuedAt={queuedAt}
                      followUpDue={Boolean(followUpDue)}
                      selected={allMatching || selected.has(lead.id)}
                      expanded={expanded === lead.id}
                      calling={callingId === lead.id}
                      jobTypes={jobTypes}
                      columnCount={columnCount}
                      onSelect={(checked) => {
                        // ביטול סימון של ליד אחד אחרי "סמן הכל": נשארים עם שאר הלידים שבעמוד
                        const base = allMatching ? new Set(leads.map((l) => l.id)) : null
                        setAllMatching(false)
                        setSelected((prev) => {
                          const next = base || new Set(prev)
                          if (checked) next.add(lead.id)
                          else next.delete(lead.id)
                          return next
                        })
                      }}
                      onToggleExpand={() => setExpanded((prev) => (prev === lead.id ? null : lead.id))}
                      onPatch={(patch) => patchLead(lead.id, patch)}
                      onCall={() => callNow(lead)}
                    />
                  )
                })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between text-sm text-slate-500">
        <span className="tabular-nums">
          {total} לידים בתצוגה · עמוד {page} מתוך {totalPages}
        </span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
            <ChevronRight className="h-4 w-4" />
            הקודם
          </Button>
          <Button size="sm" variant="outline" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
            הבא
            <ChevronLeft className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}

function LeadRows({
  lead,
  mode,
  call,
  queuedAt,
  followUpDue,
  selected,
  expanded,
  calling,
  jobTypes,
  columnCount,
  onSelect,
  onToggleExpand,
  onPatch,
  onCall,
}: {
  lead: Lead
  mode: "leads" | "calls"
  call: ReturnType<typeof callState>
  queuedAt: string | undefined
  followUpDue: boolean
  selected: boolean
  expanded: boolean
  calling: boolean
  jobTypes: string[]
  columnCount: number
  onSelect: (checked: boolean) => void
  onToggleExpand: () => void
  onPatch: (patch: LeadPatch) => void
  onCall: () => void
}) {
  const [notes, setNotes] = useState(lead.notes || "")
  const [jobTypeDraft, setJobTypeDraft] = useState(lead.jobType || "")
  const [nameDraft, setNameDraft] = useState(lead.name || "")
  const canCall = Boolean(lead.phone) && !lead.voiceCallAttemptedAt && !lead.voiceCallAt

  return (
    <>
      <tr className={`border-b border-slate-100 align-top ${selected ? "bg-sky-50/60" : ""}`}>
        <td className="p-3">
          <Checkbox
            aria-label={`בחר את ${lead.name || lead.email || lead.phone || "הליד"}`}
            checked={selected}
            onCheckedChange={(checked) => onSelect(Boolean(checked))}
          />
        </td>
        <td className="p-3 min-w-[200px]">
          <p className="font-semibold text-slate-900">{lead.name || "ללא שם"}</p>
          {lead.email && <p className="text-slate-500 break-all" dir="ltr">{lead.email}</p>}
          {lead.phone && <p className="text-slate-500 tabular-nums" dir="ltr">{lead.phone}</p>}
        </td>
        <td className="p-3 text-slate-700">{lead.jobType || "—"}</td>
        {mode === "leads" && <td className="p-3 text-slate-600 tabular-nums whitespace-nowrap">{formatDate(lead.createdAt)}</td>}
        {mode === "leads" && (
          <td className="p-3">
            {lead.emailSentAt ? (
              <span className="flex flex-col gap-1">
                <Chip tone="green">
                  <GmailLogo className="h-3 w-3 me-1" />
                  נשלח
                </Chip>
                <span className="text-xs text-slate-500 tabular-nums">{formatDate(lead.emailSentAt)}</span>
              </span>
            ) : queuedAt ? (
              <span className="flex flex-col gap-1">
                <Chip tone="blue">מתוזמן</Chip>
                <span className="text-xs text-slate-500 tabular-nums">{formatDateTime(queuedAt)}</span>
              </span>
            ) : lead.email ? (
              <Chip tone="slate">לא נשלח</Chip>
            ) : (
              <Chip tone="slate">אין מייל</Chip>
            )}
          </td>
        )}
        <td className="p-3">
          <span className="flex flex-col gap-1">
            <Chip tone={call.tone}>{call.label}</Chip>
            {call.date && <span className="text-xs text-slate-500 tabular-nums">{formatDateTime(call.date)}</span>}
            {lead.voiceCallInterested === true && <Chip tone="green">מעוניין</Chip>}
            {lead.voiceCallInterested === false && <Chip tone="slate">לא מעוניין</Chip>}
          </span>
        </td>
        <td className="p-3">
          <select
            aria-label="האם מחפשים עובדים"
            className={selectClass}
            value={lead.seekingWorkers === null ? "" : lead.seekingWorkers ? "yes" : "no"}
            onChange={(e) => onPatch({ seekingWorkers: e.target.value === "" ? null : e.target.value === "yes" })}
          >
            <option value="">לא ידוע</option>
            <option value="yes">כן</option>
            <option value="no">לא</option>
          </select>
        </td>
        <td className="p-3">
          <input
            type="date"
            aria-label="תאריך חזרה"
            className={`${selectClass} ${followUpDue ? "border-amber-400 bg-amber-50" : ""}`}
            value={lead.followUpAt ? lead.followUpAt.slice(0, 10) : ""}
            onChange={(e) => onPatch({ followUpAt: e.target.value || null })}
          />
        </td>
        <td className="p-3">
          <Checkbox aria-label="טופל" checked={lead.handled} onCheckedChange={(checked) => onPatch({ handled: Boolean(checked) })} />
        </td>
        <td className="p-3">
          <span className="flex flex-col gap-1">
            <Checkbox
              aria-label="גויס כלקוח"
              checked={Boolean(lead.recruitedAt)}
              onCheckedChange={(checked) => onPatch({ recruited: Boolean(checked) })}
            />
            {lead.recruitedAt && <span className="text-xs text-slate-500 tabular-nums">{formatDate(lead.recruitedAt)}</span>}
          </span>
        </td>
        <td className="p-3">
          <select
            aria-label="סטטוס"
            className={selectClass}
            value={lead.status}
            onChange={(e) => onPatch({ status: e.target.value as LeadStatus })}
          >
            {(Object.keys(STATUS_LABELS) as LeadStatus[]).map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </td>
        <td className="p-3">
          <span className="flex flex-col gap-1 items-start">
            <Button size="sm" variant="outline" onClick={onToggleExpand}>
              {expanded ? "סגור" : "הערות ופרטים"}
            </Button>
            {canCall && (
              <Button size="sm" variant="ghost" disabled={calling} onClick={onCall}>
                {calling ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                חייג עכשיו
              </Button>
            )}
          </span>
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-slate-100 bg-slate-50/60">
          <td colSpan={columnCount} className="p-4">
            <div className="grid gap-4 md:grid-cols-[1fr_260px]">
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1">הערות</label>
                <textarea
                  className="w-full min-h-[96px] rounded-lg border border-slate-300 bg-white p-2 text-sm"
                  value={notes}
                  maxLength={2000}
                  onChange={(e) => setNotes(e.target.value)}
                />
                <Button size="sm" className="mt-2" onClick={() => onPatch({ notes: notes.trim() || null })}>
                  שמור הערות
                </Button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">שם (חברה / איש קשר)</label>
                  <div className="flex gap-2">
                    <Input
                      aria-label="שם הליד"
                      value={nameDraft}
                      maxLength={200}
                      onChange={(e) => setNameDraft(e.target.value)}
                    />
                    <Button size="sm" variant="outline" onClick={() => onPatch({ name: nameDraft.trim() || null })}>
                      שמור
                    </Button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">תחום</label>
                  <div className="flex gap-2">
                    <Input
                      list={`job-types-${lead.id}`}
                      value={jobTypeDraft}
                      maxLength={100}
                      onChange={(e) => setJobTypeDraft(e.target.value)}
                    />
                    <datalist id={`job-types-${lead.id}`}>
                      {jobTypes.map((type) => (
                        <option key={type} value={type} />
                      ))}
                    </datalist>
                    <Button size="sm" variant="outline" onClick={() => onPatch({ jobType: jobTypeDraft.trim() || null })}>
                      שמור
                    </Button>
                  </div>
                </div>
                {lead.phone && lead.status !== "not_relevant" && !lead.voiceCallAttemptedAt && !lead.voiceCallAt && (
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <Checkbox
                      checked={lead.autoCallEnabled}
                      onCheckedChange={(checked) => onPatch({ autoCallEnabled: Boolean(checked) })}
                    />
                    בתור לחיוג אוטומטי
                  </label>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
