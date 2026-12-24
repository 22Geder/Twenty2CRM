"use client"

// לוח החלוקה היומי: אחראי מחלק בבוקר, כל עובד מפרסם ידנית מהחשבון שלו ומסמן את התוצאה.

import { useCallback, useEffect, useMemo, useState } from "react"
import { Copy, Download, ExternalLink, Loader2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { PageIntro, EmptyState } from "@/components/facebook/facebook-ui"
import { cn } from "@/lib/utils"

type Status = "PLANNED" | "PUBLISHED" | "SKIPPED" | "NOT_MEMBER" | "POST_REMOVED" | "GROUP_BLOCKED" | "GROUP_BANNED" | "ACCOUNT_BLOCKED"
type Task = {
  id: string; slotAt: string; workerId: string; workerName: string; groupName: string; groupUrl: string; positionTitle: string; city: string | null
  content: string; variant: string; imageTemplate: string | null; contactType: string; status: Status; publishedAt: string | null
  postUrl: string | null; comments: number | null; inquiries: number | null; suitable: number | null; note: string | null
}
type Worker = { id: string; name: string }

const STATUS_LABEL: Record<Status, string> = {
  PLANNED: "מתוכנן", PUBLISHED: "פורסם", SKIPPED: "דולג", NOT_MEMBER: "לא חבר בקבוצה", POST_REMOVED: "הפוסט נמחק",
  GROUP_BLOCKED: "הקבוצה חסמה", GROUP_BANNED: "הקבוצה אוסרת פרסום", ACCOUNT_BLOCKED: "פייסבוק חסם",
}
const STATUS_CLASS: Record<Status, string> = {
  PLANNED: "bg-slate-100 text-slate-700", PUBLISHED: "bg-emerald-50 text-emerald-700", SKIPPED: "bg-slate-100 text-slate-500",
  NOT_MEMBER: "bg-slate-100 text-slate-500", POST_REMOVED: "bg-rose-50 text-rose-700", GROUP_BLOCKED: "bg-rose-50 text-rose-700",
  GROUP_BANNED: "bg-rose-50 text-rose-700", ACCOUNT_BLOCKED: "bg-rose-50 text-rose-700",
}
const CONTACT_LABEL: Record<string, string> = { phone: "טלפון", whatsapp: "וואטסאפ בלי מספר", link: "קישור וואטסאפ", comments: "כתבו בתגובות" }
const PER_WORKER_DEFAULT = 8

const time = (iso: string) => new Date(iso).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })

function csv(tasks: Task[]) {
  const cell = (v: string | number | null) => `"${String(v ?? "").replace(/"/g, '""')}"`
  const header = ["תאריך", "שעה", "עובד", "קבוצה", "משרה", "עיר", "גרסת טקסט", "תמונה", "טלפון/קישור", "קישור לפוסט", "תגובות", "פניות וואטסאפ", "מתאימים", "סטטוס", "הערה"]
  const rows = tasks.map((t) => [
    new Date(t.slotAt).toLocaleDateString("he-IL"), time(t.publishedAt ?? t.slotAt), t.workerName, t.groupName, t.positionTitle, t.city, t.variant,
    t.imageTemplate ?? "בלי", CONTACT_LABEL[t.contactType] ?? t.contactType, t.postUrl, t.comments, t.inquiries, t.suitable, STATUS_LABEL[t.status], t.note,
  ])
  return "\uFEFF" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\n")
}

export default function FacebookTeamBoardPage() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [isAdmin, setIsAdmin] = useState(false)
  const [day, setDay] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [perWorker, setPerWorker] = useState(PER_WORKER_DEFAULT)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async (forDay: string) => {
    try {
      const res = await fetch(`/api/facebook/team${forDay ? `?day=${forDay}` : ""}`, { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setTasks(data.tasks)
      setWorkers(data.workers)
      setIsAdmin(data.isAdmin)
      if (!forDay) setDay(data.today)
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error && e.message ? e.message : "טעינת הלוח נכשלה" })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load(day) }, [load, day])

  const generate = async () => {
    if (tasks.some((t) => t.status === "PLANNED") && !window.confirm("לחלק מחדש? משימות שעוד לא בוצעו יוחלפו.")) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch("/api/facebook/team", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workerIds: selected, perWorker }) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setMessage({ ok: true, text: [`חולקו ${data.created} משימות`, ...data.regions, ...data.unavailable].join(" · ") })
      await load(day)
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error && e.message ? e.message : "החלוקה נכשלה" })
    } finally {
      setBusy(false)
    }
  }

  const update = async (id: string, body: Record<string, unknown>) => {
    setMessage(null)
    const res = await fetch(`/api/facebook/team/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const data = await res.json()
    if (!res.ok) setMessage({ ok: false, text: data.error || "העדכון נכשל" })
    else if (body.replace && !data.replaced) setMessage({ ok: false, text: "אין קבוצה חלופית מתאימה היום" })
    await load(day)
  }

  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([csv(tasks)], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `facebook-team-${day}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const byWorker = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const t of tasks) map.set(t.workerId, [...(map.get(t.workerId) ?? []), t])
    return [...map.values()]
  }, [tasks])

  if (loading) return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> טוען את הלוח...</div>

  return (
    <div className="space-y-6">
      <PageIntro
        title="לוח צוות"
        description="כל עובד מפרסם ידנית מהחשבון שלו. לפני פרסום: בודקים את כללי הקבוצה. אחרי פרסום: מסמנים כאן ועונים לתגובות תוך שעה."
        actions={
          <div className="flex items-center gap-2">
            <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="w-[160px]" aria-label="תאריך" />
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={tasks.length === 0}><Download className="me-1 h-4 w-4" />ייצוא</Button>
          </div>
        }
      />

      {isAdmin && (
        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Users className="h-5 w-5 text-[var(--t22-teal)]" /> חלוקת היום</CardTitle>
            <CardDescription>בוחרים מי עובד היום. עם 3 עובדים ומעלה כל אחד מקבל אזור. עובד שדיווח על חסימה לא יקבל משימות 48 שעות.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {workers.map((w) => {
                const on = selected.includes(w.id)
                return (
                  <button
                    key={w.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSelected((s) => (on ? s.filter((id) => id !== w.id) : [...s, w.id]))}
                    className={cn("rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors duration-150", on ? "border-[var(--t22-teal)] bg-[var(--t22-teal)] text-white" : "border-slate-200 text-[var(--text-strong)] hover:bg-slate-50")}
                  >
                    {w.name}
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm text-[var(--text-muted)]" htmlFor="per-worker">פוסטים לעובד (עד 12)</label>
              <Input id="per-worker" type="number" min={1} max={12} value={perWorker} onChange={(e) => setPerWorker(Number(e.target.value))} className="w-20" />
              <Button onClick={generate} disabled={busy || selected.length === 0}>{busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}חלק את היום</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {message && <p role="status" className={cn("rounded-xl px-4 py-2.5 text-sm", message.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800")}>{message.text}</p>}

      {byWorker.length === 0 ? (
        <EmptyState title="אין משימות ליום הזה" description={isAdmin ? "בחרו עובדים ולחצו 'חלק את היום'." : "האחראי עוד לא חילק את היום."} />
      ) : (
        byWorker.map((list) => (
          <section key={list[0].workerId} className="space-y-3">
            <h2 className="text-lg font-semibold text-[var(--text-strong)]">
              {list[0].workerName} <span className="text-sm font-normal tabular-nums text-[var(--text-muted)]">{list.filter((t) => t.status === "PUBLISHED").length}/{list.length} פורסמו</span>
            </h2>
            {list.map((task) => <TaskCard key={task.id} task={task} onUpdate={update} />)}
          </section>
        ))
      )}
    </div>
  )
}

function TaskCard({ task, onUpdate }: { task: Task; onUpdate: (id: string, body: Record<string, unknown>) => Promise<void> }) {
  const [copied, setCopied] = useState(false)
  const [postUrl, setPostUrl] = useState(task.postUrl ?? "")
  const [results, setResults] = useState({ comments: task.comments ?? "", inquiries: task.inquiries ?? "", suitable: task.suitable ?? "" })
  const planned = task.status === "PLANNED"
  const replyBy = task.status === "PUBLISHED" && task.publishedAt && task.comments === null ? new Date(new Date(task.publishedAt).getTime() + 60 * 60 * 1000) : null

  const copy = async () => {
    await navigator.clipboard.writeText(task.content)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  const num = (v: number | string) => (v === "" ? null : Number(v))
  const block = () => {
    const note = window.prompt("מה פייסבוק כתב? (צריך גם לשלוח צילום מסך לאבירן)")
    if (note !== null) void onUpdate(task.id, { status: "ACCOUNT_BLOCKED", note })
  }

  return (
    <Card className="rounded-2xl">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-lg font-semibold tabular-nums text-[var(--text-strong)]">{time(task.slotAt)}</span>
          <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_CLASS[task.status])}>{STATUS_LABEL[task.status]}</span>
          <span className="font-semibold">{task.positionTitle}</span>
          {task.city && <span className="text-[var(--text-muted)]">· {task.city}</span>}
          <span className="text-[var(--text-muted)]">· {CONTACT_LABEL[task.contactType] ?? task.contactType}</span>
          <a href={task.groupUrl} target="_blank" rel="noopener noreferrer" className="ms-auto inline-flex items-center gap-1 font-semibold text-[var(--t22-teal)] hover:underline">
            {task.groupName}<ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
        <p className="max-h-48 overflow-y-auto whitespace-pre-line rounded-xl bg-slate-50 p-3 text-sm leading-relaxed">{task.content}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={copy}><Copy className="me-1 h-4 w-4" />{copied ? "הועתק" : "העתק טקסט"}</Button>
          {task.imageTemplate ? (
            <Button size="sm" variant="outline" asChild><a href={`/api/facebook/team/${task.id}/image`} download><Download className="me-1 h-4 w-4" />הורד תמונה</a></Button>
          ) : (
            <span className="text-xs text-[var(--text-muted)]">הפעם בלי תמונה</span>
          )}
        </div>

        {planned && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
            <Input dir="ltr" placeholder="קישור לפוסט (רשות)" value={postUrl} onChange={(e) => setPostUrl(e.target.value)} className="w-64" />
            <Button size="sm" onClick={() => onUpdate(task.id, { status: "PUBLISHED", postUrl: postUrl.trim() || null })}>פרסמתי</Button>
            <Button size="sm" variant="outline" onClick={() => onUpdate(task.id, { replace: true })}>לא חבר – החלף קבוצה</Button>
            <Button size="sm" variant="ghost" onClick={() => onUpdate(task.id, { status: "SKIPPED" })}>דלג</Button>
            <Button size="sm" variant="ghost" onClick={() => onUpdate(task.id, { status: "GROUP_BANNED" })}>הקבוצה אוסרת פרסום</Button>
            <Button size="sm" variant="ghost" className="text-rose-700" onClick={block}>פייסבוק חסם אותי</Button>
          </div>
        )}

        {!planned && task.status !== "SKIPPED" && task.status !== "NOT_MEMBER" && (
          <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
            {([["comments", "תגובות"], ["inquiries", "פניות וואטסאפ"], ["suitable", "מתאימים"]] as const).map(([key, label]) => (
              <label key={key} className="text-xs text-[var(--text-muted)]">
                {label}
                <Input type="number" min={0} value={results[key]} onChange={(e) => setResults((r) => ({ ...r, [key]: e.target.value }))} className="mt-1 h-9 w-24" />
              </label>
            ))}
            <Button size="sm" variant="outline" onClick={() => onUpdate(task.id, { comments: num(results.comments), inquiries: num(results.inquiries), suitable: num(results.suitable) })}>שמור תוצאות</Button>
            {task.status === "PUBLISHED" && (
              <>
                <Button size="sm" variant="ghost" onClick={() => onUpdate(task.id, { status: "POST_REMOVED" })}>נמחק</Button>
                <Button size="sm" variant="ghost" onClick={() => onUpdate(task.id, { status: "GROUP_BLOCKED" })}>הקבוצה חסמה</Button>
                <Button size="sm" variant="ghost" className="text-rose-700" onClick={block}>פייסבוק חסם אותי</Button>
                <Button size="sm" variant="ghost" onClick={() => onUpdate(task.id, { status: "PLANNED" })}>ביטול סימון</Button>
              </>
            )}
            {replyBy && <span className="ms-auto text-xs font-semibold text-amber-700">לענות לתגובות עד {time(replyBy.toISOString())}</span>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
