"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Loader2, Pause, Play, Trash2, Clock, Activity, CheckCircle2, Users, Repeat, CalendarClock, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY } from "@/lib/facebook-limits"
import { StatTile, Segmented, EmptyState, PageIntro } from "@/components/facebook/facebook-ui"

type Schedule = {
  id: string
  type: "ONCE" | "RECURRING"
  status: string
  active: boolean
  blockedReason: string | null
  nextRunAt: string
  groupIds: string[]
  post: { id: string; label: string | null; originalContent: string }
}

const STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING: { label: "ממתין", className: "bg-sky-50 text-sky-700" },
  RUNNING: { label: "בביצוע", className: "bg-amber-50 text-amber-700" },
  COMPLETED: { label: "הושלם", className: "bg-emerald-50 text-emerald-700" },
  PAUSED: { label: "מושהה", className: "bg-slate-100 text-slate-600" },
  FAILED: { label: "נכשל", className: "bg-rose-50 text-rose-700" },
}

type Filter = "upcoming" | "completed" | "paused" | "all"

const dayKey = (iso: string) => new Date(iso).toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" })

export default function FacebookSchedulesPage() {
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>("upcoming")

  const load = () => {
    fetch("/api/facebook/schedules", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setSchedules(d.schedules || []))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const toggleActive = async (id: string, active: boolean) => {
    setBusyId(id)
    setActionError(null)
    try {
      const res = await fetch(`/api/facebook/schedules/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        setActionError(errData.error || "עדכון התזמון נכשל")
      }
      load()
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (id: string) => {
    if (!confirm("למחוק את התזמון?")) return
    setBusyId(id)
    try {
      await fetch(`/api/facebook/schedules/${id}`, { method: "DELETE" })
      load()
    } finally {
      setBusyId(null)
    }
  }

  const stats = useMemo(() => {
    const upcoming = schedules.filter((s) => s.active && (s.status === "PENDING" || s.status === "RUNNING"))
    return {
      upcoming: upcoming.length,
      queuedGroups: upcoming.reduce((sum, s) => sum + s.groupIds.length, 0),
      completed: schedules.filter((s) => s.status === "COMPLETED").length,
      paused: schedules.filter((s) => !s.active || s.status === "PAUSED" || s.status === "FAILED").length,
    }
  }, [schedules])

  const visible = useMemo(() => {
    const list = schedules.filter((s) => {
      if (filter === "all") return true
      if (filter === "upcoming") return s.active && (s.status === "PENDING" || s.status === "RUNNING")
      if (filter === "completed") return s.status === "COMPLETED"
      return !s.active || s.status === "PAUSED" || s.status === "FAILED"
    })
    return list.sort((a, b) => new Date(a.nextRunAt).getTime() - new Date(b.nextRunAt).getTime())
  }, [schedules, filter])

  // קיבוץ לפי יום - מאפשר לראות בבירור שהמערכת לא חורגת מ-120 פוסטים ביום.
  const byDay = useMemo(() => {
    const map = new Map<string, Schedule[]>()
    for (const s of visible) map.set(dayKey(s.nextRunAt), [...(map.get(dayKey(s.nextRunAt)) ?? []), s])
    return [...map.entries()]
  }, [visible])

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> טוען תזמונים...</div>
  }

  return (
    <div className="space-y-6">
      <PageIntro
        title="תזמונים"
        description={`כל פרסום מפוצל אוטומטית לפוסטים של עד ${MAX_GROUPS_PER_POST} קבוצות, ולא יותר מ-${MAX_POSTS_PER_DAY} פוסטים ביום.`}
        actions={<Button asChild className="gap-2"><Link href="/dashboard/facebook-groups/posts/new"><CalendarClock className="h-4 w-4" /> פרסום חדש</Link></Button>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon={Clock} accent="bg-sky-100 text-sky-700" label="ממתינים לפרסום" value={stats.upcoming} selected={filter === "upcoming"} onClick={() => setFilter("upcoming")} />
        <StatTile icon={Users} accent="bg-violet-100 text-violet-700" label="קבוצות בתור" value={stats.queuedGroups} sub="סה״כ קבוצות בפוסטים הממתינים" />
        <StatTile icon={CheckCircle2} accent="bg-emerald-100 text-emerald-700" label="הושלמו" value={stats.completed} selected={filter === "completed"} onClick={() => setFilter("completed")} />
        <StatTile icon={Pause} accent="bg-slate-100 text-slate-700" label="מושהים / נכשלו" value={stats.paused} selected={filter === "paused"} onClick={() => setFilter("paused")} />
      </div>

      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { value: "upcoming", label: "קרובים", count: stats.upcoming },
          { value: "completed", label: "הושלמו", count: stats.completed },
          { value: "paused", label: "מושהים", count: stats.paused },
          { value: "all", label: "הכל", count: schedules.length },
        ]}
      />

      {actionError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {visible.length === 0 ? (
        <EmptyState icon={Activity} title="אין תזמונים בתצוגה זו" description="צור פרסום חדש - בחירת ״בחר הכל״ תפזר אותו אוטומטית על פני הימים הקרובים." actionHref="/dashboard/facebook-groups/posts/new" actionLabel="פרסום חדש" />
      ) : (
        <div className="space-y-6">
          {byDay.map(([day, items]) => (
            <section key={day} className="space-y-2">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-semibold text-[var(--text-strong)]">{day}</h3>
                <span className={cn("rounded-md px-1.5 text-xs tabular-nums", items.length >= MAX_POSTS_PER_DAY ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-[var(--text-muted)]")}>{items.length} / {MAX_POSTS_PER_DAY} פוסטים</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>
              <ol className="relative ms-3 space-y-2 border-s border-slate-200 ps-5">
                {items.map((schedule) => {
                  const meta = STATUS_META[schedule.status] ?? { label: schedule.status, className: "bg-slate-100 text-slate-600" }
                  const time = new Date(schedule.nextRunAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })
                  return (
                    <li key={schedule.id} className="relative">
                      <span className={cn("absolute -start-[27px] top-4 h-3 w-3 rounded-full border-2 border-white", schedule.status === "COMPLETED" ? "bg-emerald-500" : schedule.active ? "bg-[var(--t22-teal)]" : "bg-slate-300")} />
                      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                        <span className="w-12 shrink-0 text-sm font-semibold tabular-nums text-[var(--text-strong)]">{time}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate font-semibold text-[var(--text-strong)]">{schedule.post.label || "ללא שם"}</p>
                            <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", meta.className)}>{meta.label}</span>
                            {schedule.type === "RECURRING" && <span className="flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-[var(--text-muted)]"><Repeat className="h-3 w-3" /> מחזורי</span>}
                          </div>
                          <p className="mt-0.5 truncate text-sm text-[var(--text-muted)]">{schedule.post.originalContent}</p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--text-muted)]">
                            <span className="flex items-center gap-1"><Users className="h-3 w-3" /> {schedule.groupIds.length} קבוצות</span>
                            {schedule.blockedReason && (
                              <span
                                className={cn(
                                  "flex items-center gap-1",
                                  schedule.blockedReason === "POSITION_INACTIVE" ? "text-amber-700 font-semibold" : "text-rose-600"
                                )}
                              >
                                <AlertTriangle className="h-3 w-3" />
                                {schedule.blockedReason === "POSITION_INACTIVE"
                                  ? "המשרה באופליין — הפרסום נעצר אוטומטית"
                                  : schedule.blockedReason === "SESSION_EXPIRED"
                                    ? "החיבור לפייסבוק פג - יש להתחבר מחדש"
                                    : "חשד לחסימה - הפרסום הושהה"}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="flex gap-1.5">
                          <Button size="sm" variant="outline" className="h-9 w-9 p-0" onClick={() => toggleActive(schedule.id, !schedule.active)} disabled={busyId === schedule.id || schedule.status === "COMPLETED"} aria-label={schedule.active ? "השהה" : "הפעל"}>
                            {schedule.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                          </Button>
                          <Button size="sm" variant="ghost" className="h-9 w-9 p-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => remove(schedule.id)} disabled={busyId === schedule.id} aria-label="מחק">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
