"use client"

// לוג פרסום לפייסבוק: טבלה עם חיפוש חופשי, סינון סטטוס, טווח תאריכים וייצוא CSV.
// כל שורה = ניסיון פרסום אחד של פוסט בקבוצה.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { CheckCircle2, XCircle, Clock, MinusCircle, Search, Download, RefreshCw, ExternalLink, ListChecks } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { StatTile, Segmented, GroupAvatar, EmptyState, PageIntro } from "@/components/facebook/facebook-ui"

type LogStatus = "SUCCESS" | "FAILED" | "PENDING" | "SKIPPED"
type StatusFilter = "ALL" | LogStatus

interface LogRow {
  id: string
  status: LogStatus
  errorMessage: string | null
  variant: string | null
  imageRef: string | null
  completedAt: string | null
  createdAt: string
  post: { id: string; label: string | null; positionId: string | null; targetCity: string | null }
  group: { id: string; name: string; city: string | null; url: string | null; imageUrl: string | null }
}

interface Summary { total: number; success: number; failed: number; pending: number; skipped: number }

const STATUS_META: Record<LogStatus, { label: string; icon: React.ElementType; className: string }> = {
  SUCCESS: { label: "פורסם", icon: CheckCircle2, className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  FAILED: { label: "נכשל", icon: XCircle, className: "bg-rose-50 text-rose-700 ring-rose-200" },
  PENDING: { label: "ממתין", icon: Clock, className: "bg-amber-50 text-amber-700 ring-amber-200" },
  SKIPPED: { label: "דולג", icon: MinusCircle, className: "bg-slate-100 text-slate-600 ring-slate-200" },
}

const TAKE_OPTIONS = [100, 200, 500] as const

const MARK_LABEL: Record<string, string> = {
  GROUP_REMOVED: "הפוסט נמחק (14 יום בלי פרסום בקבוצה)",
  GROUP_BLOCKED: "הקבוצה חסמה (14 יום)",
  GROUP_BANNED: "הקבוצה אוסרת פרסום (לתמיד)",
}

function formatDateTime(value: string | null) {
  if (!value) return "—"
  return new Date(value).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })
}

function toIsoStart(date: string) {
  return date ? new Date(`${date}T00:00:00`).toISOString() : undefined
}

function toIsoEnd(date: string) {
  return date ? new Date(`${date}T23:59:59.999`).toISOString() : undefined
}

function csvEscape(value: string | null | undefined) {
  const text = value ?? ""
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export default function FacebookPublishLogPage() {
  const [logs, setLogs] = useState<LogRow[]>([])
  const [summary, setSummary] = useState<Summary>({ total: 0, success: 0, failed: 0, pending: 0, skipped: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [qInput, setQInput] = useState("")
  const [q, setQ] = useState("")
  const [status, setStatus] = useState<StatusFilter>("ALL")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [take, setTake] = useState<(typeof TAKE_OPTIONS)[number]>(200)

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 350)
    return () => clearTimeout(t)
  }, [qInput])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (q) params.set("q", q)
      if (status !== "ALL") params.set("status", status)
      const fromIso = toIsoStart(from)
      const toIso = toIsoEnd(to)
      if (fromIso) params.set("from", fromIso)
      if (toIso) params.set("to", toIso)
      params.set("take", String(take))
      const res = await fetch(`/api/facebook/publish-log?${params.toString()}`, { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || "טעינת הלוג נכשלה")
      setLogs(data.logs ?? [])
      setSummary(data.summary ?? { total: 0, success: 0, failed: 0, pending: 0, skipped: 0 })
    } catch (e) {
      setError(e instanceof Error ? e.message : "טעינת הלוג נכשלה")
    } finally {
      setLoading(false)
    }
  }, [q, status, from, to, take])

  useEffect(() => { void load() }, [load])

  const successRate = summary.total > 0 ? Math.round((summary.success / summary.total) * 100) : 0

  const statusOptions = useMemo(
    () => [
      { value: "ALL" as const, label: "הכל", count: summary.total },
      { value: "SUCCESS" as const, label: "פורסם", count: summary.success },
      { value: "FAILED" as const, label: "נכשל", count: summary.failed },
      { value: "PENDING" as const, label: "ממתין", count: summary.pending },
      { value: "SKIPPED" as const, label: "דולג", count: summary.skipped },
    ],
    [summary],
  )

  const mark = async (logId: string, value: string) => {
    const res = await fetch("/api/facebook/publish-log/mark", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ logId, mark: value }) })
    if (!res.ok) setError((await res.json())?.error || "הסימון נכשל")
    else void load()
  }

  const exportCsv = () => {
    const header = ["סטטוס", "קבוצה", "עיר קבוצה", "פוסט", "עיר יעד", "נוצר", "הושלם", "שגיאה", "נוסח", "תמונה", "קישור קבוצה"]
    const rows = logs.map((row) => [
      STATUS_META[row.status].label,
      row.group.name,
      row.group.city ?? "",
      row.post.label ?? "",
      row.post.targetCity ?? "",
      formatDateTime(row.createdAt),
      formatDateTime(row.completedAt),
      MARK_LABEL[row.errorMessage ?? ""] ?? row.errorMessage ?? "",
      row.variant ?? "",
      row.imageRef ?? "",
      row.group.url ?? "",
    ])
    const csv = [header, ...rows].map((r) => r.map(csvEscape).join(",")).join("\n")
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `facebook-publish-log-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const clearFilters = () => {
    setQInput("")
    setQ("")
    setStatus("ALL")
    setFrom("")
    setTo("")
  }

  const hasFilters = Boolean(q || status !== "ALL" || from || to)

  return (
    <div dir="rtl" className="space-y-6">
      <PageIntro
        title="לוג פרסום"
        description="כל ניסיון פרסום — באיזו קבוצה, מתי, והאם הצליח. אפשר לחפש לפי קבוצה, עיר או שם פוסט."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={cn("ml-1 h-4 w-4", loading && "animate-spin")} />
              רענון
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={logs.length === 0}>
              <Download className="ml-1 h-4 w-4" />
              ייצוא CSV
            </Button>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile icon={ListChecks} accent="bg-sky-500" label="סה״כ ניסיונות" value={summary.total} sub={hasFilters ? "לפי הסינון הנוכחי" : "כל הזמן"} selected={status === "ALL"} onClick={() => setStatus("ALL")} />
        <StatTile icon={CheckCircle2} accent="bg-emerald-500" label="פורסמו" value={summary.success} sub={`${successRate}% הצלחה`} selected={status === "SUCCESS"} onClick={() => setStatus("SUCCESS")} />
        <StatTile icon={XCircle} accent="bg-rose-500" label="נכשלו" value={summary.failed} sub="בדוק/י את הודעת השגיאה" selected={status === "FAILED"} onClick={() => setStatus("FAILED")} />
        <StatTile icon={Clock} accent="bg-amber-500" label="ממתינים" value={summary.pending} sub="יפורסמו בריצה הבאה" selected={status === "PENDING"} onClick={() => setStatus("PENDING")} />
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <Input
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="חיפוש לפי קבוצה, עיר או שם פוסט…"
              className="pr-9"
              aria-label="חיפוש בלוג"
            />
          </div>
          <Segmented value={status} onChange={setStatus} options={statusOptions} />
          <div className="flex items-center gap-2">
            <label className="text-xs text-[var(--text-muted)]">מ־</label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-[150px]" aria-label="מתאריך" />
            <label className="text-xs text-[var(--text-muted)]">עד</label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-[150px]" aria-label="עד תאריך" />
          </div>
          <select
            value={take}
            onChange={(e) => setTake(Number(e.target.value) as (typeof TAKE_OPTIONS)[number])}
            className="h-10 rounded-xl border border-[var(--border)] bg-white px-3 text-sm"
            aria-label="כמות שורות"
          >
            {TAKE_OPTIONS.map((n) => <option key={n} value={n}>{n} שורות</option>)}
          </select>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>נקה סינון</Button>
          )}
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      <Card>
        <CardContent className="p-0">
          {loading && logs.length === 0 ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />)}
            </div>
          ) : logs.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title={hasFilters ? "לא נמצאו תוצאות" : "עדיין אין פרסומים"}
                description={hasFilters ? "נסה/י לשנות את החיפוש או טווח התאריכים." : "ברגע שפוסט יפורסם מלוח הפרסום — הוא יופיע כאן."}
                actionHref={hasFilters ? undefined : "/dashboard/facebook-groups/board"}
                actionLabel={hasFilters ? undefined : "ללוח הפרסום"}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-xs text-[var(--text-muted)]">
                  <tr className="text-right">
                    <th className="px-4 py-3 font-semibold">סטטוס</th>
                    <th className="px-4 py-3 font-semibold">קבוצה</th>
                    <th className="px-4 py-3 font-semibold">פוסט</th>
                    <th className="px-4 py-3 font-semibold">מועד</th>
                    <th className="px-4 py-3 font-semibold">הערה</th>
                    <th className="px-2 py-3" />
                  </tr>
                </thead>
                <tbody className={cn(loading && "opacity-60")}>
                  {logs.map((row) => {
                    const meta = STATUS_META[row.status]
                    const Icon = meta.icon
                    return (
                      <tr key={row.id} className="border-t border-[var(--border)] transition-colors hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1", meta.className)}>
                            <Icon className="h-3.5 w-3.5" />
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <GroupAvatar name={row.group.name} imageUrl={row.group.imageUrl} size="sm" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[var(--text)]" title={row.group.name}>{row.group.name}</div>
                              {row.group.city && <div className="text-xs text-[var(--text-muted)]">{row.group.city}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{row.post.label || "פוסט ללא שם"}</div>
                          <div className="text-xs text-[var(--text-muted)]">
                            {row.post.targetCity ? `יעד: ${row.post.targetCity}` : row.post.positionId ? "מלוח הפרסום" : "פוסט חופשי"}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div>{formatDateTime(row.completedAt ?? row.createdAt)}</div>
                          {row.variant && <div className="text-xs text-[var(--text-muted)]">נוסח {row.variant}{row.imageRef ? ` · תמונה ${row.imageRef.split("/").pop()}` : ""}</div>}
                          {row.status === "SUCCESS" && (
                            <select
                              value=""
                              onChange={(e) => e.target.value && void mark(row.id, e.target.value)}
                              className="mt-1 h-8 rounded-lg border border-[var(--border)] bg-white px-2 text-xs"
                              aria-label="דיווח על הפוסט"
                            >
                              <option value="">דיווח…</option>
                              {Object.entries(MARK_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                          )}
                          {row.completedAt && row.completedAt !== row.createdAt && (
                            <div className="text-xs text-[var(--text-muted)]">נוצר {formatDateTime(row.createdAt)}</div>
                          )}
                        </td>
                        <td className="max-w-[320px] px-4 py-3">
                          {row.errorMessage ? (
                            <span className="line-clamp-2 text-xs text-rose-700" title={row.errorMessage}>{MARK_LABEL[row.errorMessage] ?? row.errorMessage}</span>
                          ) : (
                            <span className="text-xs text-[var(--text-muted)]">—</span>
                          )}
                        </td>
                        <td className="px-2 py-3">
                          {row.group.url && (
                            <Link href={row.group.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-slate-100 hover:text-[var(--text)]" aria-label="פתח קבוצה בפייסבוק">
                              <ExternalLink className="h-4 w-4" />
                            </Link>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {logs.length >= take && (
        <p className="text-center text-xs text-[var(--text-muted)]">מוצגות {take} השורות האחרונות. צמצם/י את טווח התאריכים או הגדל/י את כמות השורות.</p>
      )}
    </div>
  )
}
