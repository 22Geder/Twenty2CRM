"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  ArrowRight,
  Phone,
  PhoneCall,
  RefreshCw,
  Loader2,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Clock,
  Users,
  ShieldAlert,
  Inbox,
  AlertTriangle,
} from "lucide-react"
import { formatDateHe } from "@/lib/candidate-hired-dates"

interface Lead {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  status: string
  notes: string | null
  createdAt: string
  lastContactedAt: string | null
  voiceCallInterested: boolean | null
  voiceCallAt: string | null
  voiceCallFollowedUp: boolean
  voiceCallFollowedUpAt: string | null
}

type FilterKey = "all" | "yes" | "pending" | "done" | "no"

const FILTER_LABELS: Record<FilterKey, string> = {
  all: "הכל",
  yes: "ענו כן",
  pending: "ממתינים למעקב",
  done: "טופלו",
  no: "לא מעוניינים",
}

function matchesFilter(lead: Lead, filter: FilterKey): boolean {
  switch (filter) {
    case "all":
      return true
    case "yes":
      return lead.voiceCallInterested === true
    case "pending":
      return lead.voiceCallInterested === true && !lead.voiceCallFollowedUp
    case "done":
      return lead.voiceCallFollowedUp === true
    case "no":
      return lead.voiceCallInterested === false
    default:
      return true
  }
}

// שורת ה"הערה" האחרונה שנוספה לליד - ה-notes מצטבר רישומים עם חותמת זמן
// (למשל "[תאריך - שיחת מכירות קולית] ..."), ולכן מציגים רק את האחרון.
function latestNote(notes: string | null): string | null {
  if (!notes) return null
  const lines = notes.split("\n").filter(Boolean)
  return lines.length ? lines[lines.length - 1] : null
}

export default function VoiceLeadsPage() {
  const { data: session, status: sessionStatus } = useSession()

  const [leads, setLeads] = useState<Lead[]>([])
  const [loading, setLoading] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [filter, setFilter] = useState<FilterKey>("all")

  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})
  const [callingId, setCallingId] = useState<string | null>(null)
  const [callResults, setCallResults] = useState<Record<string, { type: "success" | "error"; text: string }>>({})

  const fetchLeads = () => {
    setLoading(true)
    setFetchError(null)
    fetch(`/api/client-leads?voiceCalled=true&limit=500`)
      .then(async (res) => {
        if (!res.ok) throw new Error("שגיאה בטעינת הנתונים")
        return res.json() as Promise<{ leads: Lead[] }>
      })
      .then((data) => setLeads(data.leads || []))
      .catch(() => setFetchError("שגיאה בטעינת הנתונים. בדקו את החיבור ונסו שוב."))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    fetchLeads()
  }, [])

  // סימון/ביטול סימון "טופל" לליד שאמר "כן" בשיחת הבוט. אחרי כל שינוי - שליפה
  // מחדש מהשרת (לא עדכון אופטימי מקומי בלבד), כדי להבטיח סנכרון אמיתי.
  const toggleFollowUp = async (lead: Lead) => {
    setUpdatingId(lead.id)
    setRowErrors((prev) => {
      const next = { ...prev }
      delete next[lead.id]
      return next
    })
    try {
      const res = await fetch(`/api/client-leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceCallFollowedUp: !lead.voiceCallFollowedUp }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "שגיאה בעדכון הסטטוס")
      }
      fetchLeads()
    } catch (e) {
      setRowErrors((prev) => ({
        ...prev,
        [lead.id]: e instanceof Error ? e.message : "שגיאה בעדכון הסטטוס",
      }))
    } finally {
      setUpdatingId(null)
    }
  }

  // מתקשר שוב לליד דרך ה-voice-bot. ה-API אוכף מניעת חיוג חוזר תוך 450 יום
  // ומחזיר 409 עם הודעת שגיאה מפורטת בעברית - מוצג כאן כפי שהוא, בלי הודעה גנרית.
  const callAgain = async (lead: Lead) => {
    setCallingId(lead.id)
    setCallResults((prev) => {
      const next = { ...prev }
      delete next[lead.id]
      return next
    })
    try {
      const res = await fetch(`/api/client-leads/${lead.id}/call`, { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "שגיאה בהתחלת השיחה")
      setCallResults((prev) => ({ ...prev, [lead.id]: { type: "success", text: "השיחה יצאה בהצלחה" } }))
      fetchLeads()
    } catch (e) {
      setCallResults((prev) => ({
        ...prev,
        [lead.id]: { type: "error", text: e instanceof Error ? e.message : "שגיאה בהתחלת השיחה" },
      }))
    } finally {
      setCallingId(null)
    }
  }

  const total = leads.length
  const yesCount = leads.filter((l) => l.voiceCallInterested === true).length
  const pendingCount = leads.filter((l) => l.voiceCallInterested === true && !l.voiceCallFollowedUp).length
  const doneCount = leads.filter((l) => l.voiceCallFollowedUp === true).length

  const kpis: Array<{
    key: FilterKey
    label: string
    value: number
    icon: typeof Users
    accent: string
    ring: string
    tint: string
  }> = [
    { key: "all", label: 'סה"כ שיחות', value: total, icon: Phone, accent: "text-slate-700", ring: "ring-slate-400", tint: "bg-slate-50" },
    { key: "yes", label: 'ענו "כן"', value: yesCount, icon: CheckCircle2, accent: "text-emerald-600", ring: "ring-emerald-500", tint: "bg-emerald-50" },
    { key: "pending", label: "ממתינים למעקב", value: pendingCount, icon: Clock, accent: "text-sky-600", ring: "ring-sky-500", tint: "bg-sky-50" },
    { key: "done", label: "טופלו", value: doneCount, icon: CheckCircle2, accent: "text-emerald-600", ring: "ring-emerald-500", tint: "bg-emerald-50" },
  ]

  const filteredLeads = leads.filter((l) => matchesFilter(l, filter))

  if (sessionStatus === "loading") {
    return (
      <div className="p-6 flex items-center justify-center" dir="rtl">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    )
  }

  if (session?.user?.role !== "ADMIN") {
    return (
      <div className="p-6 max-w-md mx-auto text-center space-y-3" dir="rtl">
        <ShieldAlert className="h-10 w-10 text-amber-500 mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">אין הרשאה</h1>
        <p className="text-slate-500">עמוד &quot;מעקב שיחות בוט&quot; זמין לאדמינים בלבד.</p>
        <Link href="/dashboard/employers">
          <Button variant="outline">חזרה למעסיקים</Button>
        </Link>
      </div>
    )
  }

  return (
    <div className="min-h-full p-4 md:p-6" dir="rtl">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-center gap-2">
          <Link href="/dashboard/employers">
            <Button variant="outline" size="sm">
              <ArrowRight className="h-4 w-4" />
              חזרה למעסיקים
            </Button>
          </Link>
          <Link href="/dashboard/employers/client-outreach">
            <Button variant="outline" size="sm">
              גיוס לקוחות חדשים
            </Button>
          </Link>
        </div>

        <header className="overflow-hidden rounded-3xl border border-slate-200 bg-white text-slate-900">
          <div className="flex flex-col gap-5 p-5 md:flex-row md:items-end md:justify-between md:p-7">
            <div className="space-y-2">
              <p className="text-xs font-medium tracking-[0.18em] text-slate-500">VOICE BOT</p>
              <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">מעקב שיחות בוט קולי - מעסיקים</h1>
              <p className="max-w-xl text-sm text-slate-600">
                כל הלידים שאי-פעם קיבלו שיחת מכירות קולית אוטומטית, מי מהם הביע עניין, ומי עדיין ממתין למעקב אנושי.
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={fetchLeads}
              disabled={loading}
              className="h-11 rounded-full bg-slate-900 text-white hover:bg-slate-800"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              רענון
            </Button>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="סינון לפי סטטוס שיחה">
          {kpis.map((kpi) => {
            const Icon = kpi.icon
            const selected = filter === kpi.key
            return (
              <button
                key={kpi.key}
                type="button"
                onClick={() => setFilter(kpi.key)}
                aria-pressed={selected}
                className={`rounded-2xl border border-slate-200 p-4 text-start transition hover:-translate-y-0.5 ${selected ? `ring-2 ${kpi.ring} ${kpi.tint}` : "bg-white"}`}
              >
                <span className="flex items-center justify-between">
                  <span className="text-sm text-slate-500">{kpi.label}</span>
                  <Icon className={`h-4 w-4 ${kpi.accent}`} />
                </span>
                <span className={`mt-3 block text-3xl font-semibold tabular-nums ${kpi.accent}`}>{kpi.value}</span>
              </button>
            )
          })}
        </section>

        <div className="flex rounded-full bg-slate-100 p-1 flex-wrap gap-1" role="group" aria-label="סינון רשימה">
          {(Object.keys(FILTER_LABELS) as FilterKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              aria-pressed={filter === key}
              className={`h-9 rounded-full px-4 text-sm transition ${filter === key ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
            >
              {FILTER_LABELS[key]}
            </button>
          ))}
        </div>

        <Card className="overflow-hidden rounded-3xl border-slate-200 bg-white shadow-none">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-950">רשימת שיחות</h2>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600">
                {filteredLeads.length}
              </span>
            </div>
            <p className="text-xs text-slate-400">מציג: {FILTER_LABELS[filter]}</p>
          </CardHeader>
          <CardContent className="p-4 md:p-5">
            {loading ? (
              <LoadingSkeleton />
            ) : fetchError ? (
              <ErrorState message={fetchError} onRetry={fetchLeads} />
            ) : filteredLeads.length === 0 ? (
              <EmptyState filter={filter} onShowAll={() => setFilter("all")} />
            ) : (
              <div className="space-y-2.5">
                {filteredLeads.map((lead) => (
                  <LeadRow
                    key={lead.id}
                    lead={lead}
                    updating={updatingId === lead.id}
                    rowError={rowErrors[lead.id]}
                    calling={callingId === lead.id}
                    callResult={callResults[lead.id]}
                    onToggleFollowUp={() => toggleFollowUp(lead)}
                    onCallAgain={() => callAgain(lead)}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function InterestedBadge({ interested }: { interested: boolean | null }) {
  if (interested === true) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="h-3 w-3" />
        כן
      </span>
    )
  }
  if (interested === false) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
        <XCircle className="h-3 w-3" />
        לא
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
      <HelpCircle className="h-3 w-3" />
      לא ברור
    </span>
  )
}

function FollowUpBadge({ followedUp }: { followedUp: boolean }) {
  return followedUp ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-medium text-white">
      <CheckCircle2 className="h-3 w-3" />
      טופל
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
      <Clock className="h-3 w-3" />
      ממתין למעקב
    </span>
  )
}

function LeadRow({
  lead,
  updating,
  rowError,
  calling,
  callResult,
  onToggleFollowUp,
  onCallAgain,
}: {
  lead: Lead
  updating: boolean
  rowError?: string
  calling: boolean
  callResult?: { type: "success" | "error"; text: string }
  onToggleFollowUp: () => void
  onCallAgain: () => void
}) {
  const note = latestNote(lead.notes)
  return (
    <article className="rounded-2xl border border-slate-100 bg-white p-4 transition hover:border-slate-200">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-950">{lead.name || "ללא שם"}</span>
            <InterestedBadge interested={lead.voiceCallInterested} />
            <FollowUpBadge followedUp={lead.voiceCallFollowedUp} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
            {lead.phone && (
              <span className="inline-flex items-center gap-1">
                <Phone className="h-3.5 w-3.5" />
                <span dir="ltr">{lead.phone}</span>
              </span>
            )}
            {lead.voiceCallAt && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2 py-0.5 text-xs text-slate-600">
                <Clock className="h-3 w-3" />
                שיחה: {formatDateHe(lead.voiceCallAt)}
              </span>
            )}
          </div>
          {note && (
            <p className="truncate text-xs text-slate-500" title={lead.notes || undefined}>
              {note}
            </p>
          )}
          {rowError && <p className="text-xs text-rose-600">{rowError}</p>}
          {callResult && (
            <p className={`text-xs ${callResult.type === "success" ? "text-emerald-700" : "text-rose-600"}`}>
              {callResult.text}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 self-end sm:self-start">
          <Button
            size="sm"
            variant={lead.voiceCallFollowedUp ? "ghost" : "default"}
            onClick={onToggleFollowUp}
            disabled={updating}
            className="h-8 rounded-full px-3"
          >
            {updating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : lead.voiceCallFollowedUp ? (
              "בטל סימון"
            ) : (
              "סמן כטופל"
            )}
          </Button>
          {lead.phone && (
            <Button
              size="sm"
              variant="outline"
              onClick={onCallAgain}
              disabled={calling}
              className="h-8 rounded-full px-3"
              title="התקשר שוב - שיחת מכירות אוטומטית"
            >
              {calling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PhoneCall className="h-3.5 w-3.5" />}
              התקשר שוב
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}

function LoadingSkeleton() {
  return (
    <div className="animate-pulse space-y-2.5" aria-label="טוען נתונים">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rounded-2xl border border-slate-100 bg-white p-4">
          <div className="h-4 w-1/3 rounded bg-slate-200" />
          <div className="mt-2 h-3 w-1/4 rounded bg-slate-100" />
          <div className="mt-3 h-3 w-1/2 rounded bg-slate-100" />
        </div>
      ))}
    </div>
  )
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-rose-200 bg-rose-50/40 py-14 text-center">
      <AlertTriangle className="h-8 w-8 text-rose-500" />
      <p className="text-sm text-slate-700">{message}</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        <RefreshCw className="h-3.5 w-3.5" />
        נסה שוב
      </Button>
    </div>
  )
}

const EMPTY_MESSAGES: Record<FilterKey, string> = {
  all: "אין עדיין שיחות בוט",
  yes: 'אין עדיין לידים שענו "כן"',
  pending: "אין לידים שממתינים למעקב",
  done: "אין עדיין לידים שטופלו",
  no: "אין לידים שסימנו אי-עניין",
}

function EmptyState({ filter, onShowAll }: { filter: FilterKey; onShowAll: () => void }) {
  const content: ReactNode =
    filter === "all" ? (
      <p className="mt-1 text-sm text-slate-400">ברגע שהבוט הקולי יתחיל להתקשר למעסיקים, השיחות יופיעו כאן.</p>
    ) : (
      <Button size="sm" variant="outline" className="mt-3" onClick={onShowAll}>
        הצג את כל השיחות
      </Button>
    )
  return (
    <div className="rounded-2xl border border-dashed border-slate-200 py-16 text-center">
      <Inbox className="mx-auto h-8 w-8 text-slate-300" />
      <p className="mt-3 text-sm font-medium text-slate-600">{EMPTY_MESSAGES[filter]}</p>
      {content}
    </div>
  )
}
