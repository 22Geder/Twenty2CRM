"use client"

// לוח פרסום לפי מעסיק/משרה: כל משרה פעילה כבר "מוכנה" - עם הטקסט שלה וכל קבוצות הדרושים של העיר שלה.
// המגייס רק מסמן ומאשר. מה שטרם פורסם צף למעלה, מה שפורסם שוקע למטה. תזמון/פרסום ישירות מהרשימה, בלי להיכנס למשרה.
// עיצוב לפי premium-ui-design + apple-design-crm: כרטיס אחד = accent אחד, RTL לוגי, transform/opacity בלבד, reduced-motion.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Loader2, Search, Send, CalendarClock, Repeat, CheckSquare, Square, ChevronDown, ChevronUp, Pencil, RotateCcw,
  Building2, MapPin, Sparkles, CheckCircle2, Clock, AlertTriangle, X, Users,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { StatTile, Segmented, GroupAvatar, CategoryBadge, EmptyState, PageIntro } from "@/components/facebook/facebook-ui"
import { BOARD_STATE_LABEL, type Board, type BoardPosition, type PositionPublishState } from "@/lib/facebook-publish-board-core"
import { MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY } from "@/lib/facebook-limits"

type Filter = "ALL" | "NEVER" | "PUBLISHED" | "IN_PROGRESS" | "NO_GROUPS"
type PublishMode = "NOW" | "ONCE" | "RECURRING"

const STATE_TONE: Record<PositionPublishState, { chip: string; icon: React.ElementType }> = {
  NEVER: { chip: "bg-amber-50 text-amber-700 border-amber-200", icon: Sparkles },
  IN_PROGRESS: { chip: "bg-sky-50 text-sky-700 border-sky-200", icon: Clock },
  PUBLISHED: { chip: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
  NO_GROUPS: { chip: "bg-slate-100 text-slate-600 border-slate-200", icon: AlertTriangle },
}

const DAY_LABELS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"]

function formatDate(iso: string | null): string {
  if (!iso) return "-"
  return new Date(iso).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })
}

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toggleInSet(set: Set<string>, id: string): Set<string> {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export default function FacebookPublishBoardPage() {
  const [board, setBoard] = useState<Board | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("ALL")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [collapsedEmployers, setCollapsedEmployers] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<{ positionId: string; content: string } | null>(null)
  const [mode, setMode] = useState<PublishMode>("NOW")
  const [scheduledAt, setScheduledAt] = useState(() => toLocalInputValue(new Date(Date.now() + 60 * 60 * 1000)))
  const [recTime, setRecTime] = useState("09:00")
  const [recFrequency, setRecFrequency] = useState<"DAILY" | "WEEKLY">("DAILY")
  const [recDays, setRecDays] = useState<number[]>([0, 1, 2, 3, 4])
  const [submitting, setSubmitting] = useState(false)
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch("/api/facebook/board", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "שגיאה")
      setBoard(data)
    } catch (e) {
      setError(e instanceof Error ? e.message : "טעינת הלוח נכשלה")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 7000)
    return () => clearTimeout(t)
  }, [toast])

  const normalizedQuery = query.trim().toLowerCase()
  const matches = useCallback((p: BoardPosition, employerName: string) => {
    if (filter !== "ALL" && p.state !== filter) return false
    if (!normalizedQuery) return true
    const hay = `${p.title} ${p.location ?? ""} ${p.city ?? ""} ${employerName} ${p.recruiterName ?? ""} ${p.groups.map((g) => g.name).join(" ")}`.toLowerCase()
    return hay.includes(normalizedQuery)
  }, [filter, normalizedQuery])

  const visibleEmployers = useMemo(() => {
    if (!board) return []
    return board.employers
      .map((e) => ({ ...e, positions: e.positions.filter((p) => matches(p, e.employerName)) }))
      .filter((e) => e.positions.length > 0)
  }, [board, matches])

  const visiblePublishable = useMemo(
    () => visibleEmployers.flatMap((e) => e.positions).filter((p) => p.state !== "NO_GROUPS"),
    [visibleEmployers]
  )
  const allVisibleSelected = visiblePublishable.length > 0 && visiblePublishable.every((p) => selected.has(p.positionId))
  const selectedGroupTotal = useMemo(() => {
    if (!board) return 0
    return board.employers.flatMap((e) => e.positions).filter((p) => selected.has(p.positionId)).reduce((sum, p) => sum + p.groups.length, 0)
  }, [board, selected])
  const estimatedPosts = Math.ceil(selectedGroupTotal / MAX_GROUPS_PER_POST)
  const estimatedDays = Math.max(1, Math.ceil(estimatedPosts / (MAX_POSTS_PER_DAY / MAX_GROUPS_PER_POST)))

  const selectAllVisible = () => {
    if (allVisibleSelected) setSelected(new Set())
    else setSelected(new Set(visiblePublishable.map((p) => p.positionId)))
  }
  const selectEmployer = (positions: BoardPosition[]) => {
    const ids = positions.filter((p) => p.state !== "NO_GROUPS").map((p) => p.positionId)
    const allIn = ids.every((id) => selected.has(id))
    setSelected((prev) => { const next = new Set(prev); ids.forEach((id) => (allIn ? next.delete(id) : next.add(id))); return next })
  }

  async function publish(positionIds: string[], overrideMode?: PublishMode) {
    const useMode = overrideMode ?? mode
    if (positionIds.length === 0 || submitting) return
    setSubmitting(true)
    try {
      const body: Record<string, unknown> = { positionIds, mode: useMode }
      if (useMode === "ONCE") body.scheduledAt = new Date(scheduledAt).toISOString()
      if (useMode === "RECURRING") body.recurrenceRule = { frequency: recFrequency, time: recTime, ...(recFrequency === "WEEKLY" ? { daysOfWeek: recDays } : {}), timezone: "Asia/Jerusalem" }
      const res = await fetch("/api/facebook/board/publish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "הפרסום נכשל")
      setToast({ kind: "ok", text: data.message })
      setSelected(new Set())
      await load()
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "הפרסום נכשל" })
    } finally {
      setSubmitting(false)
    }
  }

  async function saveEdit(positionId: string, patch: { content?: string; resetContent?: boolean; groupIds?: string[] | null }) {
    try {
      const res = await fetch(`/api/facebook/board/${positionId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "העדכון נכשל")
      setEditing(null)
      await load()
      setToast({ kind: "ok", text: "נשמר" })
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "העדכון נכשל" })
    }
  }

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> טוען לוח פרסום...</div>
  }
  if (error || !board) {
    return <EmptyState icon={AlertTriangle} title="לא הצלחנו לטעון את לוח הפרסום" description={error ?? undefined} actionHref="/dashboard/facebook-groups" actionLabel="חזרה לסקירה" />
  }

  const { summary } = board

  return (
    <div className="space-y-6 pb-28">
      <PageIntro
        title="לוח פרסום לפי מעסיק ומשרה"
        description={`כל משרה פעילה מוכנה לפרסום עם 10 הקבוצות הגדולות ביותר (לפי מספר חברים) מתוך קבוצות העיר והתחום שלה. משרות חדשות תמיד למעלה - הטייס האוטומטי מפרסם אותן ראשונות ואז את השאר. עד ${MAX_GROUPS_PER_POST} קבוצות לפוסט ועד ${MAX_POSTS_PER_DAY} פרסומים ביום - המערכת מפזרת אוטומטית.`}
        actions={<Button variant="outline" size="sm" onClick={load}><RotateCcw className="h-3.5 w-3.5" /> רענון</Button>}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={Sparkles} accent="bg-amber-50 text-amber-700" label="ממתינות לפרסום" value={summary.unpublished} sub="משרות שעדיין לא פורסמו באף קבוצה" selected={filter === "NEVER"} onClick={() => setFilter(filter === "NEVER" ? "ALL" : "NEVER")} />
        <StatTile icon={CheckCircle2} accent="bg-emerald-50 text-emerald-700" label="פורסמו" value={summary.published} sub={`${summary.publishedThisWeek} פורסמו בשבוע האחרון`} selected={filter === "PUBLISHED"} onClick={() => setFilter(filter === "PUBLISHED" ? "ALL" : "PUBLISHED")} />
        <StatTile icon={Clock} accent="bg-sky-50 text-sky-700" label="בתהליך" value={summary.inProgress} sub="בתור של הקרון - יוצאות בדקות הקרובות" selected={filter === "IN_PROGRESS"} onClick={() => setFilter(filter === "IN_PROGRESS" ? "ALL" : "IN_PROGRESS")} />
        <StatTile icon={AlertTriangle} accent="bg-slate-100 text-slate-600" label="בלי קבוצות" value={summary.noGroups} sub="לא זוהתה עיר או אין קבוצות לעיר" selected={filter === "NO_GROUPS"} onClick={() => setFilter(filter === "NO_GROUPS" ? "ALL" : "NO_GROUPS")} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="חיפוש משרה, מעסיק, עיר או קבוצה..." className="h-10 rounded-xl pe-9" aria-label="חיפוש" />
        </div>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: "ALL", label: "הכל", count: summary.totalPositions },
            { value: "NEVER", label: "טרם פורסם", count: summary.unpublished },
            { value: "PUBLISHED", label: "פורסם", count: summary.published },
            { value: "IN_PROGRESS", label: "בתהליך", count: summary.inProgress },
            { value: "NO_GROUPS", label: "בלי קבוצות", count: summary.noGroups },
          ]}
        />
        <Button variant="outline" size="sm" onClick={selectAllVisible} disabled={visiblePublishable.length === 0}>
          {allVisibleSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
          {allVisibleSelected ? "בטל בחירה" : `בחר הכל (${visiblePublishable.length})`}
        </Button>
      </div>

      {visibleEmployers.length === 0 ? (
        <EmptyState title={summary.totalPositions === 0 ? "אין משרות פעילות" : "לא נמצאו משרות מתאימות לסינון"} description={summary.totalPositions === 0 ? "משרות פעילות יופיעו כאן אוטומטית עם קבוצות היעד שלהן." : "נסו חיפוש אחר או סינון 'הכל'."} />
      ) : (
        <div className="space-y-5">
          {visibleEmployers.map((employer) => {
            const collapsed = collapsedEmployers.has(employer.employerId)
            const publishable = employer.positions.filter((p) => p.state !== "NO_GROUPS")
            const employerAllSelected = publishable.length > 0 && publishable.every((p) => selected.has(p.positionId))
            return (
              <section key={employer.employerId} className="space-y-3" aria-label={employer.employerName}>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" onClick={() => setCollapsedEmployers((s) => toggleInSet(s, employer.employerId))} className="flex items-center gap-2 text-start" aria-expanded={!collapsed}>
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--t22-teal)]/10 text-[var(--t22-teal)]"><Building2 className="h-4 w-4" /></div>
                    <div>
                      <h3 className="font-semibold text-[var(--text-strong)]">{employer.employerName}</h3>
                      <p className="text-xs text-[var(--text-muted)]">{employer.positions.length} משרות · {employer.unpublishedCount} ממתינות לפרסום</p>
                    </div>
                    {collapsed ? <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" /> : <ChevronUp className="h-4 w-4 text-[var(--text-muted)]" />}
                  </button>
                  <div className="ms-auto flex items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={() => selectEmployer(employer.positions)} disabled={publishable.length === 0}>
                      {employerAllSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />} בחר את כל המעסיק
                    </Button>
                  </div>
                </div>

                {!collapsed && (
                  <div className="grid gap-3 lg:grid-cols-2">
                    {employer.positions.map((p) => {
                      const tone = STATE_TONE[p.state]
                      const StateIcon = tone.icon
                      const isSelected = selected.has(p.positionId)
                      const isExpanded = expanded.has(p.positionId)
                      const isEditing = editing?.positionId === p.positionId
                      const disabled = p.state === "NO_GROUPS"
                      return (
                        <Card
                          key={p.positionId}
                          className={cn(
                            "rounded-2xl transition-[border-color,box-shadow,opacity] duration-200 motion-reduce:transition-none",
                            isSelected && "border-[var(--t22-teal)] ring-2 ring-[var(--t22-teal)]/25",
                            p.state === "PUBLISHED" && !isSelected && "opacity-80"
                          )}
                        >
                          <CardContent className="space-y-3 p-5">
                            <div className="flex items-start gap-3">
                              <button
                                type="button"
                                onClick={() => !disabled && setSelected((s) => toggleInSet(s, p.positionId))}
                                disabled={disabled}
                                aria-pressed={isSelected}
                                aria-label={isSelected ? "בטל בחירה" : "בחר משרה"}
                                className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors duration-150", isSelected ? "border-[var(--t22-teal)] bg-[var(--t22-teal)] text-white" : "border-slate-300 bg-white text-transparent hover:border-[var(--t22-teal)]", disabled && "cursor-not-allowed opacity-40")}
                              >
                                <CheckCircle2 className="h-4 w-4" />
                              </button>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="truncate font-semibold text-[var(--text-strong)]">{p.title}</h4>
                                  <span className={cn("inline-flex h-6 items-center gap-1 rounded-md border px-2 text-xs font-medium", tone.chip)}>
                                    <StateIcon className="h-3 w-3" /> {BOARD_STATE_LABEL[p.state]}
                                  </span>
                                  {p.hasRecurring && <span className="inline-flex h-6 items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 text-xs font-medium text-violet-700"><Repeat className="h-3 w-3" /> חוזר</span>}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                                  <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" /> {p.city ?? (p.location || "ללא מיקום")}{p.city && p.location && p.location !== p.city ? ` (${p.location})` : ""}</span>
                                  <CategoryBadge category={p.category} />
                                  {p.recruiterName && <span>מגייס/ת: {p.recruiterName}</span>}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
                              <button type="button" onClick={() => setExpanded((s) => toggleInSet(s, p.positionId))} className="inline-flex items-center gap-1 font-semibold text-[var(--text-strong)] hover:underline" aria-expanded={isExpanded}>
                                <Users className="h-3.5 w-3.5" /> {p.groups.length} קבוצות יעד{p.groupsOverridden ? " (ידני)" : ""}
                                {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                              </button>
                              {p.state === "PUBLISHED" && <span>פורסם לאחרונה: <span dir="ltr">{formatDate(p.lastPublishedAt)}</span> · {p.successCount} הצלחות{p.failedCount ? ` · ${p.failedCount} כשלונות` : ""}</span>}
                              {p.state === "IN_PROGRESS" && p.nextRunAt && <span>ריצה הבאה: <span dir="ltr">{formatDate(p.nextRunAt)}</span></span>}
                              {p.state === "NO_GROUPS" && <span>{p.city ? `אין קבוצות דרושים מסונכרנות ל${p.city}` : "לא זוהתה עיר בשדה המיקום של המשרה"}</span>}
                            </div>

                            {isExpanded && (
                              <div className="space-y-3 rounded-xl bg-slate-50 p-3">
                                {p.groups.length > 0 ? (
                                  <ul className="grid gap-1.5 sm:grid-cols-2">
                                    {p.groups.map((g) => (
                                      <li key={g.id} className="flex items-center gap-2 text-xs">
                                        <GroupAvatar name={g.name} imageUrl={g.imageUrl} size="sm" />
                                        <span className="truncate text-[var(--text-strong)]">{g.name}</span>
                                        {g.memberCount != null && <span className="ms-auto shrink-0 tabular-nums text-[var(--text-muted)]">{g.memberCount.toLocaleString("he-IL")}</span>}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="text-xs text-[var(--text-muted)]">אין קבוצות. ניתן לתייג עיר לקבוצות במסך <Link href="/dashboard/facebook-groups/groups" className="underline">קבוצות</Link>.</p>
                                )}
                                {p.groupsOverridden && (
                                  <Button variant="ghost" size="sm" onClick={() => saveEdit(p.positionId, { groupIds: null })}><RotateCcw className="h-3.5 w-3.5" /> חזרה לבחירה אוטומטית לפי עיר</Button>
                                )}
                                <div className="border-t border-slate-200 pt-3">
                                  <div className="mb-1 flex items-center justify-between">
                                    <p className="text-xs font-semibold text-[var(--text-strong)]">תוכן הפוסט</p>
                                    {!isEditing && (
                                      <div className="flex gap-1">
                                        <Button variant="ghost" size="sm" onClick={() => setEditing({ positionId: p.positionId, content: p.content ?? "" })}><Pencil className="h-3.5 w-3.5" /> ערוך</Button>
                                        {p.postId && <Button variant="ghost" size="sm" onClick={() => saveEdit(p.positionId, { resetContent: true })}><RotateCcw className="h-3.5 w-3.5" /> רענן מהמשרה</Button>}
                                      </div>
                                    )}
                                  </div>
                                  {isEditing && editing ? (
                                    <div className="space-y-2">
                                      <Textarea value={editing.content} onChange={(e) => setEditing({ positionId: p.positionId, content: e.target.value })} rows={10} className="rounded-xl text-sm" dir="rtl" />
                                      <div className="flex gap-2">
                                        <Button size="sm" onClick={() => saveEdit(p.positionId, { content: editing.content })} disabled={!editing.content.trim()}>שמור</Button>
                                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>ביטול</Button>
                                      </div>
                                    </div>
                                  ) : (
                                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white p-3 font-sans text-xs leading-relaxed text-[var(--text-body)]" dir="rtl">
                                      {p.content ?? "הטקסט ייווצר אוטומטית מפרטי המשרה (כולל טלפון המגייס 0507358667) ברגע הפרסום הראשון. לחצו 'ערוך' כדי לראות ולשנות מראש."}
                                    </pre>
                                  )}
                                </div>
                              </div>
                            )}

                            {!disabled && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                <Button size="sm" onClick={() => publish([p.positionId], "NOW")} disabled={submitting}>
                                  <Send className="h-3.5 w-3.5" /> {p.state === "PUBLISHED" ? "פרסם שוב" : "פרסם עכשיו"}
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => { setSelected(new Set([p.positionId])); setMode("ONCE") }} disabled={submitting}>
                                  <CalendarClock className="h-3.5 w-3.5" /> תזמן
                                </Button>
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}

      {toast && (
        <div role="status" className={cn("fixed bottom-28 start-1/2 z-40 flex max-w-xl -translate-x-1/2 items-start gap-2 rounded-xl border px-4 py-3 text-sm shadow-lg", toast.kind === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800")}>
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="סגור"><X className="h-4 w-4" /></button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] backdrop-blur" dir="rtl">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-6 py-3">
            <div className="text-sm">
              <p className="font-semibold text-[var(--text-strong)]">{selected.size} משרות נבחרו</p>
              <p className="text-xs text-[var(--text-muted)]">{selectedGroupTotal} קבוצות · ~{estimatedPosts} פוסטים · {estimatedDays} {estimatedDays === 1 ? "יום" : "ימים"} לפחות</p>
            </div>
            <Segmented<PublishMode>
              value={mode}
              onChange={setMode}
              options={[
                { value: "NOW", label: <><Send className="h-3.5 w-3.5" /> עכשיו</> },
                { value: "ONCE", label: <><CalendarClock className="h-3.5 w-3.5" /> במועד</> },
                { value: "RECURRING", label: <><Repeat className="h-3.5 w-3.5" /> חוזר</> },
              ]}
            />
            {mode === "ONCE" && (
              <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className="h-9 w-auto rounded-lg" dir="ltr" aria-label="מועד פרסום" />
            )}
            {mode === "RECURRING" && (
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<"DAILY" | "WEEKLY"> value={recFrequency} onChange={setRecFrequency} options={[{ value: "DAILY", label: "יומי" }, { value: "WEEKLY", label: "שבועי" }]} />
                <Input type="time" value={recTime} onChange={(e) => setRecTime(e.target.value)} className="h-9 w-auto rounded-lg" dir="ltr" aria-label="שעה" />
                {recFrequency === "WEEKLY" && (
                  <div className="flex gap-1" role="group" aria-label="ימים">
                    {DAY_LABELS.map((label, day) => {
                      const on = recDays.includes(day)
                      return (
                        <button key={day} type="button" aria-pressed={on} onClick={() => setRecDays((prev) => (on ? prev.filter((d) => d !== day) : [...prev, day].sort()))} className={cn("h-8 w-8 rounded-lg text-xs font-semibold transition-colors", on ? "bg-[var(--t22-teal)] text-white" : "bg-slate-100 text-[var(--text-muted)]")}>{label}</button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            <div className="ms-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>נקה</Button>
              <Button onClick={() => publish([...selected])} disabled={submitting || (mode === "RECURRING" && recFrequency === "WEEKLY" && recDays.length === 0)}>
                {submitting ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Send className="h-4 w-4" />}
                {mode === "NOW" ? "פרסם עכשיו" : mode === "ONCE" ? "תזמן" : "הגדר פרסום חוזר"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
