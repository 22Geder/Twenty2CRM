"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import {
  AlertTriangle,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Handshake,
  Loader2,
  Mail,
  Pause,
  Phone,
  PhoneCall,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Upload,
  Users,
  XCircle,
  Zap,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { FacebookLogo, GmailLogo, WhatsAppLogo } from "@/components/client-outreach/brand-logos"

interface Stats {
  views: Record<string, number>
  today: { emailsSent: number; emailsFailed: number; calls: number; answered: number }
  rates: {
    answerRate: number | null
    recruitedOfCalled: number | null
    recruitedOfCalledCount: number
    recruitedOfAll: number | null
  }
  email: {
    pending: number
    nextScheduledAt: string | null
    dailyLimit: number
    startHour: number
    endHour: number
    intervalMinutes: number
    paused: boolean
    senderConnected: boolean
    senderAddress: string
  }
  calls: {
    pending: number
    dailyLimit: number
    startHour: number
    endHour: number
    intervalMinutes: number
    paused: boolean
    configured: boolean
    monthlySpendUsd?: number
    monthlyBudgetUsd?: number
    monthlyBudgetReached?: boolean
  }
  facebook?: {
    connected: boolean
    status: string | null
    moduleActive: boolean
    autopilotEnabled: boolean
    republishAfterDays: number
    publishesToday: number
    dailyLimit: number
    maxGroupsPerPost: number
    groupsTotal: number
    jobGroupsTotal: number
    activePositions: number
    lastSyncedGroupsAt: string | null
    morningSyncTime: string
  }
  jobTypes: string[]
  report?: { recipient: string }
  cronConfigured: boolean
}

interface IntakeResult {
  found: number
  created: number
  updated: number
  emailQueued: number
  emailSkipped: number
  callQueued: number
  firstEmailAt: string | null
  lastEmailAt: string | null
}

const percentFormat = new Intl.NumberFormat("he-IL", { style: "percent", maximumFractionDigits: 0 })

function formatPercent(value: number | null): string {
  return value === null ? "—" : percentFormat.format(value)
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

function hours(start: number, end: number): string {
  return `${String(start).padStart(2, "0")}:00-${String(end).padStart(2, "0")}:00`
}

function StatCube({
  href,
  label,
  value,
  hint,
  icon,
  highlight,
}: {
  href: string
  label: string
  value: string
  hint?: string
  icon: React.ReactNode
  highlight?: boolean
}) {
  return (
    <Link
      href={href}
      className={`group flex flex-col justify-between rounded-2xl border bg-white p-5 transition-[border-color,transform] duration-150 hover:-translate-y-px hover:border-slate-300 motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        highlight ? "border-amber-300" : "border-slate-200"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-600">{label}</span>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-50 text-slate-600">
          {icon}
        </span>
      </div>
      <div className="mt-3">
        <p className="text-3xl font-semibold text-slate-900 tabular-nums">{value}</p>
        {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      </div>
    </Link>
  )
}

function StatusPill({ tone, children }: { tone: "green" | "amber" | "slate" | "red"; children: React.ReactNode }) {
  const tones = {
    green: "border-emerald-200 bg-emerald-50 text-emerald-700",
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    slate: "border-slate-200 bg-slate-100 text-slate-700",
    red: "border-rose-200 bg-rose-50 text-rose-700",
  }
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  )
}

const CUSTOM_JOB_TYPE = "__custom__"

export default function ClientOutreachHubPage() {
  const { data: session, status: sessionStatus } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"

  const [stats, setStats] = useState<Stats | null>(null)
  const [statsError, setStatsError] = useState<string | null>(null)
  const [text, setText] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [jobType, setJobType] = useState("")
  const [customJobType, setCustomJobType] = useState(false)
  const [autoEmail, setAutoEmail] = useState(true)
  const [autoCall, setAutoCall] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [intakeError, setIntakeError] = useState<string | null>(null)
  const [intakeResult, setIntakeResult] = useState<IntakeResult | null>(null)
  const [toggling, setToggling] = useState<"email" | "calls" | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [running, setRunning] = useState(false)
  const [runMessage, setRunMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [sendingReport, setSendingReport] = useState(false)
  const [reportMessage, setReportMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [syncingFacebook, setSyncingFacebook] = useState(false)
  const [facebookSyncMessage, setFacebookSyncMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [emailAutopilotRunning, setEmailAutopilotRunning] = useState(false)
  const [emailAutopilotMessage, setEmailAutopilotMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const loadStats = useCallback(() => {
    fetch("/api/client-leads/stats")
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "טעינת הנתונים נכשלה")
        setStats(data)
        setStatsError(null)
      })
      .catch((e) => setStatsError(e instanceof Error ? e.message : "טעינת הנתונים נכשלה"))
  }, [])

  useEffect(() => {
    if (!isAdmin) return
    loadStats()
    const interval = setInterval(loadStats, 30000)
    return () => clearInterval(interval)
  }, [isAdmin, loadStats])

  const lineCount = text.split(/\r?\n/).filter((line) => line.trim()).length

  const submitIntake = async () => {
    setSubmitting(true)
    setIntakeError(null)
    setIntakeResult(null)
    try {
      let res: Response
      if (file) {
        const formData = new FormData()
        formData.append("file", file)
        formData.append("jobType", jobType.trim())
        formData.append("autoEmail", String(autoEmail))
        formData.append("autoCall", String(autoCall))
        res = await fetch("/api/client-leads/intake", { method: "POST", body: formData })
      } else {
        res = await fetch("/api/client-leads/intake", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, jobType: jobType.trim() || null, autoEmail, autoCall }),
        })
      }
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "קליטת הלידים נכשלה")
      setIntakeResult(data)
      setText("")
      setFile(null)
      loadStats()
    } catch (e) {
      setIntakeError(e instanceof Error ? e.message : "קליטת הלידים נכשלה")
    } finally {
      setSubmitting(false)
    }
  }

  const runWholeList = async () => {
    const total = stats?.views.all ?? 0
    if (!window.confirm(`להפעיל מיילים ושיחות לכל ${total} הלידים שעוד לא קיבלו פנייה?`)) return
    setRunning(true)
    setRunMessage(null)
    try {
      const res = await fetch("/api/client-leads/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filter: {} }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "הפעלת הרשימה נכשלה")
      const skipped = data.emailAlreadySent + data.emailAlreadyQueued + data.callAlreadyDone + data.callAlreadyQueued
      setRunMessage({
        ok: true,
        text:
          `${data.emailQueued} מיילים נכנסו לתור` +
          (data.emailQueued > 0
            ? ` (הראשון ${formatDateTime(data.firstEmailAt)}, האחרון ${formatDateTime(data.lastEmailAt)})`
            : "") +
          `, ${data.callQueued} לידים נכנסו לתור החיוג` +
          (skipped > 0 ? `, ${skipped} כבר טופלו או כבר בתור` : "") +
          ".",
      })
      loadStats()
    } catch (e) {
      setRunMessage({ ok: false, text: e instanceof Error ? e.message : "הפעלת הרשימה נכשלה" })
    } finally {
      setRunning(false)
    }
  }

  const sendReportNow = async () => {
    setSendingReport(true)
    setReportMessage(null)
    try {
      const res = await fetch("/api/client-leads/report", { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "שליחת הדוח נכשלה")
      setReportMessage({ ok: true, text: `הדוח נשלח אל ${data.to}.` })
    } catch (e) {
      setReportMessage({ ok: false, text: e instanceof Error ? e.message : "שליחת הדוח נכשלה" })
    } finally {
      setSendingReport(false)
    }
  }

  const syncFacebookNow = async () => {
    setSyncingFacebook(true)
    setFacebookSyncMessage(null)
    try {
      const res = await fetch("/api/facebook/groups/sync", { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "הסנכרון נכשל")
      const readyPositions = data.positionsSynced?.readyWithGroups ?? 0
      setFacebookSyncMessage({
        ok: true,
        text: `סונכרנו ${data.syncedCount} קבוצות פייסבוק${readyPositions > 0 ? ` · ${readyPositions} משרות מוכנות לפרסום` : ""}.`,
      })
      loadStats()
    } catch (e) {
      setFacebookSyncMessage({ ok: false, text: e instanceof Error ? e.message : "הסנכרון נכשל" })
    } finally {
      setSyncingFacebook(false)
    }
  }

  const toggleAutomation = async (channel: "email" | "calls", paused: boolean) => {
    setToggling(channel)
    try {
      await fetch("/api/client-leads/automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(channel === "email" ? { emailPaused: paused } : { callPaused: paused }),
      })
      loadStats()
    } finally {
      setToggling(null)
    }
  }

  const startEmailAutopilot = async () => {
    setEmailAutopilotRunning(true)
    setEmailAutopilotMessage(null)
    try {
      const res = await fetch("/api/client-leads/email-autopilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "הפעלת הטייס האוטומטי למיילים נכשלה")

      const sentNow = data.immediate?.sent ?? 0
      const failedNow = data.immediate?.failed ?? 0
      const skippedReason = data.immediate?.skippedReason as string | undefined
      const added = data.emailQueued ?? 0
      const inQueue = data.rescheduled ?? 0

      let text: string
      if (sentNow > 0) {
        text = `טייס אוטומטי הופעל — נשלח מייל ראשון עכשיו!${added > 0 ? ` ${added} מיילים נוספו לתור.` : ""} המערכת ממשיכה לשלוח אוטומטית.`
      } else if (failedNow > 0) {
        text = `טייס אוטומטי הופעל (${inQueue} בתור), אך ניסיון השליחה המיידי נכשל — בדוק את חיבור תיבת המייל.`
      } else if (skippedReason === "waiting for interval") {
        text = `טייס אוטומטי פעיל (${inQueue} בתור) — המייל הקודם יצא ממש עכשיו, הבא יישלח בעוד כמה דקות.`
      } else if (skippedReason === "daily limit reached") {
        text = `טייס אוטומטי פעיל (${inQueue} בתור) — הגעת לתקרה היומית להיום, המערכת תמשיך אוטומטית מחר ב-08:00.`
      } else if (skippedReason === "outside working hours" || skippedReason === "not a work day") {
        text = `טייס אוטומטי הופעל (${inQueue} בתור) — השליחה תחל אוטומטית בחלון הפעילות הקרוב (א׳-ה׳ 08:00-19:00).`
      } else if (added === 0 && inQueue === 0) {
        text = "טייס אוטומטי פעיל — אין כרגע לידים חדשים שממתינים למייל (כל הלידים הרלוונטיים כבר טופלו)."
      } else {
        text = `טייס אוטומטי הופעל — ${inQueue} מיילים בתור, המערכת שולחת אוטומטית.`
      }

      setEmailAutopilotMessage({ ok: failedNow === 0, text })
      loadStats()
    } catch (e) {
      setEmailAutopilotMessage({
        ok: false,
        text: e instanceof Error ? e.message : "הפעלת הטייס האוטומטי למיילים נכשלה",
      })
    } finally {
      setEmailAutopilotRunning(false)
    }
  }

  if (sessionStatus === "loading") {
    return (
      <div className="p-6 flex items-center justify-center" dir="rtl">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    )
  }

  if (!isAdmin) {
    return (
      <div className="p-6 max-w-md mx-auto text-center space-y-3" dir="rtl">
        <ShieldAlert className="h-10 w-10 text-amber-500 mx-auto" />
        <h1 className="text-xl font-semibold text-slate-900">אין הרשאה</h1>
        <p className="text-slate-500">לוח גיוס הלקוחות זמין לאדמינים בלבד.</p>
      </div>
    )
  }

  const views = stats?.views || {}
  const fb = stats?.facebook
  const leadsHref = (view: string) => `/dashboard/client-outreach/leads?view=${view}`
  const callsHref = (view: string) => `/dashboard/client-outreach/calls?view=${view}`

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-6" dir="rtl">
      {/* סרגל פתיחה וסטטוס סנכרון קבוע */}
      <header className="rounded-3xl border border-slate-200 bg-white p-5 md:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">לוח גיוס לקוחות</h1>
              {stats && (
                <StatusPill tone={stats.cronConfigured ? "green" : "red"}>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {stats.cronConfigured ? "מסונכרן קבוע" : "מתזמן לא מוגדר"}
                </StatusPill>
              )}
            </div>
            <p className="text-sm text-slate-600 max-w-2xl">
              מזינים רשימת לידים פעם אחת — המערכת שולחת מיילים, סורקת תשובות, מחייגת לבד ומסנכרנת משרות לקבוצות כל בוקר לפי הכללים.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={emailAutopilotRunning || (stats !== null && !stats.email.senderConnected)}
              onClick={startEmailAutopilot}
            >
              {emailAutopilotRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
              טייס אוטומטי למיילים
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={loadStats}>
              <RefreshCw className="h-3.5 w-3.5" />
              רענן נתונים
            </Button>
            <Link href="/dashboard/client-outreach/leads">
              <Button type="button" variant="outline" size="sm">
                <Table2 className="h-3.5 w-3.5" />
                טבלת הלידים
              </Button>
            </Link>
          </div>
        </div>

        {stats && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
            <StatusPill tone={!stats.email.senderConnected ? "red" : stats.email.paused ? "amber" : "green"}>
              <GmailLogo className="h-3.5 w-3.5" />
              מיילים: {!stats.email.senderConnected ? "לא מחובר" : stats.email.paused ? "מושהה" : "פעיל"} ·{" "}
              <span className="tabular-nums">
                {stats.today.emailsSent}/{stats.email.dailyLimit}
              </span>{" "}
              היום
            </StatusPill>

            <StatusPill tone={!stats.calls.configured ? "red" : stats.calls.paused ? "amber" : "green"}>
              <PhoneCall className="h-3.5 w-3.5" />
              שיחות בוט: {!stats.calls.configured ? "לא מוגדר" : stats.calls.paused ? "מושהה" : "פעיל"} ·{" "}
              <span className="tabular-nums">
                {stats.today.calls}/{stats.calls.dailyLimit}
              </span>{" "}
              היום
            </StatusPill>

            {fb && (
              <StatusPill
                tone={
                  !fb.connected
                    ? "amber"
                    : fb.moduleActive && fb.autopilotEnabled
                      ? "green"
                      : "slate"
                }
              >
                <FacebookLogo className="h-3.5 w-3.5" />
                משרות ↔ קבוצות:{" "}
                {!fb.connected
                  ? "לא מחובר"
                  : fb.moduleActive && fb.autopilotEnabled
                    ? `סנכרון בוקר (${fb.morningSyncTime}) + פרסום פעיל`
                    : "מחובר (אוטומטי כבוי)"}{" "}
                ·{" "}
                <span className="tabular-nums">
                  {fb.publishesToday}/{fb.dailyLimit}
                </span>{" "}
                היום
              </StatusPill>
            )}

            <StatusPill tone="slate">
              <Briefcase className="h-3.5 w-3.5" />
              <span className="tabular-nums">{fb?.activePositions ?? 0}</span> משרות פעילות
            </StatusPill>
          </div>
        )}
      </header>

      {statsError && (
        <div className="text-sm text-red-600 flex items-center gap-2">
          <XCircle className="h-4 w-4" />
          {statsError}
        </div>
      )}

      {emailAutopilotMessage && (
        <div
          className={`flex items-center gap-2 rounded-xl border p-3 text-sm ${
            emailAutopilotMessage.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {emailAutopilotMessage.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{emailAutopilotMessage.text}</span>
        </div>
      )}

      {stats && !stats.cronConfigured && (
        <div className="flex gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            ההרצה האוטומטית לא פעילה: בשרת לא מוגדר <code>CRON_SECRET</code>, ולכן מיילים ושיחות לא יוצאים לבד.
          </span>
        </div>
      )}

      {/* 8 קוביות המדדים */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCube
          href={leadsHref("all")}
          label="סה״כ לידים"
          value={stats ? String(views.all ?? 0) : "…"}
          hint={stats ? `${views.has_email ?? 0} עם כתובת מייל` : undefined}
          icon={<Users className="h-4 w-4" />}
        />
        <StatCube
          href="/dashboard/client-outreach/email"
          label="מיילים שנשלחו היום"
          value={stats ? `${stats.today.emailsSent} / ${stats.email.dailyLimit}` : "…"}
          hint={stats ? `${stats.email.pending} ממתינים בתור` : undefined}
          icon={<GmailLogo className="h-4 w-4" />}
        />
        <StatCube
          href={callsHref("called")}
          label="שיחות היום"
          value={stats ? `${stats.today.calls} / ${stats.calls.dailyLimit}` : "…"}
          hint={stats ? `${stats.calls.pending} צפויים לקבל שיחה` : undefined}
          icon={<PhoneCall className="h-4 w-4" />}
        />
        <StatCube
          href={callsHref("answered")}
          label="אחוז מענה לשיחות"
          value={stats ? formatPercent(stats.rates.answerRate) : "…"}
          hint={stats ? `${views.answered ?? 0} ענו · ${views.no_answer ?? 0} בלי מענה` : undefined}
          icon={<Phone className="h-4 w-4" />}
        />
        <StatCube
          href={leadsHref("interested")}
          label="אמרו שמחפשים עובדים"
          value={stats ? String(views.interested ?? 0) : "…"}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
        <StatCube
          href={leadsHref("needs_handling")}
          label="מחכים לטיפול"
          value={stats ? String(views.needs_handling ?? 0) : "…"}
          icon={<ClipboardList className="h-4 w-4" />}
          highlight={Boolean(stats && (views.needs_handling ?? 0) > 0)}
        />
        <StatCube
          href={leadsHref("followup_today")}
          label="לחזור אליהם היום"
          value={stats ? String(views.followup_today ?? 0) : "…"}
          icon={<CalendarClock className="h-4 w-4" />}
          highlight={Boolean(stats && (views.followup_today ?? 0) > 0)}
        />
        <StatCube
          href={leadsHref("recruited")}
          label="גויסו כלקוחות"
          value={stats ? String(views.recruited ?? 0) : "…"}
          hint={
            stats
              ? `${stats.rates.recruitedOfCalledCount} מתוך ${views.called ?? 0} שחויגו (${formatPercent(stats.rates.recruitedOfCalled)})`
              : undefined
          }
          icon={<Handshake className="h-4 w-4" />}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr] items-start">
        <Card className="rounded-2xl border-slate-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg font-semibold">
              <Upload className="h-5 w-5 text-slate-600" />
              הזנת לידים
            </CardTitle>
            <CardDescription>
              שורה לכל ליד: שם, מייל, טלפון (בכל סדר). אפשר להדביק או להעלות קובץ CSV / Excel. לידים שכבר
              קיימים לא ייכנסו פעמיים.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Textarea
              rows={7}
              value={text}
              disabled={Boolean(file)}
              onChange={(e) => setText(e.target.value)}
              placeholder={"חברת כוכב, hr@example.com, 0501234567\nhr2@example.com\n0529876543"}
            />
            <div className="flex items-center gap-3 flex-wrap">
              <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-4 w-4" />
                העלאת קובץ (CSV / Excel)
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null)
                  e.target.value = ""
                }}
              />
              {file ? (
                <span className="flex items-center gap-2 text-sm text-slate-700">
                  {file.name}
                  <Button type="button" size="sm" variant="ghost" onClick={() => setFile(null)}>
                    הסר
                  </Button>
                </span>
              ) : (
                <span className="text-sm text-slate-500 tabular-nums">{lineCount} שורות</span>
              )}
            </div>

            <div className="max-w-xs">
              <Label htmlFor="intake-job-type">תחום / סוג עבודה (לא חובה)</Label>
              <select
                id="intake-job-type"
                className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-ring"
                value={customJobType ? CUSTOM_JOB_TYPE : jobType}
                onChange={(e) => {
                  const isCustom = e.target.value === CUSTOM_JOB_TYPE
                  setCustomJobType(isCustom)
                  setJobType(isCustom ? "" : e.target.value)
                }}
              >
                <option value="">לפי הקובץ / ללא תחום</option>
                {(stats?.jobTypes || []).map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
                <option value={CUSTOM_JOB_TYPE}>תחום אחר (להקליד)</option>
              </select>
              {customJobType && (
                <Input
                  className="mt-2"
                  aria-label="תחום אחר"
                  value={jobType}
                  maxLength={100}
                  onChange={(e) => setJobType(e.target.value)}
                  placeholder="למשל: לוגיסטיקה"
                />
              )}
              <p className="mt-1 text-xs text-slate-500">
                אם בקובץ יש עמודת &quot;תחום&quot;, כל ליד מקבל את התחום שלו לבד.
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
              <label className="flex items-center gap-2 text-sm text-slate-800">
                <Checkbox checked={autoEmail} onCheckedChange={(v) => setAutoEmail(Boolean(v))} />
                <GmailLogo className="h-4 w-4" />
                לשלוח מייל אוטומטי לכל ליד עם כתובת מייל
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-800">
                <Checkbox checked={autoCall} onCheckedChange={(v) => setAutoCall(Boolean(v))} />
                <PhoneCall className="h-4 w-4 text-slate-500" />
                לחייג אוטומטית לכל ליד עם מספר טלפון
              </label>
            </div>

            {intakeError && (
              <div className="text-sm text-red-600 flex items-center gap-2">
                <XCircle className="h-4 w-4" />
                {intakeError}
              </div>
            )}

            <Button disabled={submitting || (!file && lineCount === 0)} onClick={submitIntake}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              קלוט לידים והתחל
            </Button>

            {intakeResult && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 space-y-1">
                <p className="font-semibold">
                  נקלטו {intakeResult.found} לידים: {intakeResult.created} חדשים, {intakeResult.updated} כבר היו במערכת.
                </p>
                <p>
                  {intakeResult.emailQueued} נכנסו לתור המיילים
                  {intakeResult.emailQueued > 0 &&
                    ` (הראשון ${formatDateTime(intakeResult.firstEmailAt)}, האחרון ${formatDateTime(intakeResult.lastEmailAt)})`}
                  {intakeResult.emailSkipped > 0 && `, ${intakeResult.emailSkipped} דולגו כי כבר קיבלו מייל או כבר בתור`}.
                </p>
                <p>{intakeResult.callQueued} נכנסו לתור החיוג.</p>
                <Link href="/dashboard/client-outreach/leads" className="font-semibold underline">
                  לצפייה בטבלת הלידים
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {/* כרטיס 1: מיילים אוטומטיים */}
          <Card className="rounded-2xl border-slate-200">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <GmailLogo className="h-5 w-5" />
                  מיילים אוטומטיים
                </CardTitle>
                {stats && (
                  <StatusPill tone={!stats.email.senderConnected ? "red" : stats.email.paused ? "amber" : "green"}>
                    {!stats.email.senderConnected ? "לא מחובר" : stats.email.paused ? "מושהה" : "פעיל"}
                  </StatusPill>
                )}
              </div>
              {stats && (
                <CardDescription>
                  עד {stats.email.dailyLimit} ביום, מייל כל 3–5 דקות (כולל הפסקות והפסקת צהריים 12:00–13:00), א׳-ה׳{" "}
                  {hours(stats.email.startHour, stats.email.endHour)}, מהתיבה{" "}
                  <span dir="ltr">{stats.email.senderAddress}</span>. סריקת תשובות אוטומטית כל 5 דקות.
                </CardDescription>
              )}
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {stats && !stats.email.senderConnected && (
                <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    התיבה לא מחוברת, ולכן מיילים לא יוצאים.{" "}
                    <Link href="/dashboard/gmail-setup" className="font-semibold underline">
                      לחיבור התיבה
                    </Link>
                  </span>
                </div>
              )}
              {stats && (
                <>
                  <p className="text-slate-700">
                    מצב: <span className="font-semibold">{stats.email.paused ? "מושהה" : "פעיל"}</span> ·{" "}
                    <span className="tabular-nums">{stats.email.pending}</span> בתור · הבא:{" "}
                    <span className="tabular-nums">{formatDateTime(stats.email.nextScheduledAt)}</span>
                  </p>
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      size="sm"
                      disabled={emailAutopilotRunning || !stats.email.senderConnected}
                      onClick={startEmailAutopilot}
                    >
                      {emailAutopilotRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
                      טייס אוטומטי — התחל לשלוח עכשיו
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={toggling === "email"}
                      onClick={() => toggleAutomation("email", !stats.email.paused)}
                    >
                      {stats.email.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                      {stats.email.paused ? "הפעל שליחה" : "השהה שליחה"}
                    </Button>
                    <Link href="/dashboard/client-outreach/email">
                      <Button size="sm" variant="ghost">
                        למסך המייל
                      </Button>
                    </Link>
                  </div>
                  {emailAutopilotMessage && (
                    <p className={emailAutopilotMessage.ok ? "text-emerald-700" : "text-red-600"}>
                      {emailAutopilotMessage.text}
                    </p>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* כרטיס 2: שיחות אוטומטיות */}
          <Card className="rounded-2xl border-slate-200">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <PhoneCall className="h-5 w-5 text-slate-600" />
                  שיחות אוטומטיות
                </CardTitle>
                {stats && (
                  <StatusPill tone={!stats.calls.configured ? "red" : stats.calls.paused ? "amber" : "green"}>
                    {!stats.calls.configured ? "לא מוגדר" : stats.calls.paused ? "מושהה" : "פעיל"}
                  </StatusPill>
                )}
              </div>
              {stats && (
                <CardDescription>
                  רציף עד 19:00 ({hours(stats.calls.startHour, stats.calls.endHour)}, א׳-ה׳), ניסיון חוזר אחד לאין מענה, עם תקרת תקציב של ${stats.calls.monthlyBudgetUsd ?? 40} בחודש.
                </CardDescription>
              )}
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {stats && !stats.calls.configured && (
                <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>הבוט הקולי לא מוגדר בשרת, ולכן שיחות לא יוצאות.</span>
                </div>
              )}
              {stats && stats.calls.monthlyBudgetReached && (
                <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    הגענו לתקרת התקציב החודשית (${stats.calls.monthlyBudgetUsd ?? 40}) — החיוג האוטומטי נעצר עד תחילת החודש הבא.
                  </span>
                </div>
              )}
              {stats && (
                <>
                  <p className="text-slate-700">
                    מצב: <span className="font-semibold">{stats.calls.monthlyBudgetReached ? "עצר (תקציב חודשי)" : stats.calls.paused ? "מושהה" : "פעיל"}</span> ·{" "}
                    <span className="tabular-nums">{stats.calls.pending}</span> צפויים לקבל שיחה
                    {typeof stats.calls.monthlySpendUsd === "number" && (
                      <>
                        {" "}· תקציב החודש:{" "}
                        <span className="font-semibold tabular-nums">
                          ${stats.calls.monthlySpendUsd.toFixed(2)} / ${stats.calls.monthlyBudgetUsd ?? 40}
                        </span>
                      </>
                    )}
                  </p>
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={toggling === "calls"}
                      onClick={() => toggleAutomation("calls", !stats.calls.paused)}
                    >
                      {stats.calls.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                      {stats.calls.paused ? "הפעל חיוג" : "השהה חיוג"}
                    </Button>
                    <Link href="/dashboard/client-outreach/calls">
                      <Button size="sm" variant="ghost">
                        למסך השיחות
                      </Button>
                    </Link>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* כרטיס 3: סנכרון משרות לקבוצות פייסבוק */}
          <Card className="rounded-2xl border-slate-200">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <FacebookLogo className="h-5 w-5" />
                  סנכרון משרות לקבוצות פייסבוק
                </CardTitle>
                {fb && (
                  <StatusPill
                    tone={
                      !fb.connected
                        ? "amber"
                        : fb.moduleActive && fb.autopilotEnabled
                          ? "green"
                          : "slate"
                    }
                  >
                    {!fb.connected
                      ? "לא מחובר"
                      : fb.moduleActive && fb.autopilotEnabled
                        ? "סנכרון בוקר פעיל"
                        : "ידני בלבד"}
                  </StatusPill>
                )}
              </div>
              <CardDescription>
                סנכרון אוטומטי כל בוקר ב-{fb?.morningSyncTime ?? "07:30"} (א׳–ה׳): מתאים את כל המשרות הפעילות לקבוצות
                הדרושים של אותה עיר ותחום, ומפרסם לפי הכללים — עד {fb?.maxGroupsPerPost ?? 15} קבוצות לפוסט ועד{" "}
                {fb?.dailyLimit ?? 120} פרסומים ביום (משרות חדשות קודם, ריענון אחרי {fb?.republishAfterDays ?? 3} ימים).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {fb && (
                <>
                  <p className="text-slate-700">
                    משרות פעילות: <span className="font-semibold tabular-nums">{fb.activePositions}</span> · קבוצות
                    דרושים: <span className="font-semibold tabular-nums">{fb.jobGroupsTotal}</span> · פורסמו היום:{" "}
                    <span className="font-semibold tabular-nums">
                      {fb.publishesToday}/{fb.dailyLimit}
                    </span>{" "}
                    · סנכרון אחרון: <span className="tabular-nums">{formatDateTime(fb.lastSyncedGroupsAt)}</span>
                  </p>
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={syncingFacebook || !fb.connected}
                      onClick={syncFacebookNow}
                    >
                      {syncingFacebook ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                      סנכרן משרות וקבוצות עכשיו
                    </Button>
                    <Link href="/dashboard/facebook-groups/board">
                      <Button size="sm" variant="ghost">
                        ללוח הפרסום
                      </Button>
                    </Link>
                  </div>
                  {facebookSyncMessage && (
                    <p className={facebookSyncMessage.ok ? "text-emerald-700" : "text-red-600"}>
                      {facebookSyncMessage.text}
                    </p>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* כרטיס 4: הפעלת כל הרשימה ודוח למייל */}
          <Card className="rounded-2xl border-slate-200">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Play className="h-5 w-5 text-slate-600" />
                הפעלת כל הרשימה ודוח למייל
              </CardTitle>
              <CardDescription>
                מכניס לתור את כל הלידים שעוד לא קיבלו מייל או שיחה. מי שכבר קיבל לא מקבל שוב.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Button disabled={running || !stats || (stats.views.all ?? 0) === 0} onClick={runWholeList}>
                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                הפעל את כל הרשימה{stats ? ` (${stats.views.all ?? 0} לידים)` : ""}
              </Button>
              {runMessage && (
                <p className={runMessage.ok ? "text-emerald-700" : "text-red-600"}>{runMessage.text}</p>
              )}
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <p className="text-slate-700">
                  דוח התקדמות נשלח למייל בכל יום פעילות ב-09:00, 12:00 ו-15:00
                  {stats?.report ? ` אל ${stats.report.recipient}` : ""}: כמה מיילים ושיחות יצאו ומה נשאר.
                </p>
                <Button size="sm" variant="outline" disabled={sendingReport} onClick={sendReportNow}>
                  {sendingReport ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                  שלח לי דוח עכשיו
                </Button>
                {reportMessage && (
                  <p className={reportMessage.ok ? "text-emerald-700" : "text-red-600"}>{reportMessage.text}</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { href: "/dashboard/client-outreach/leads", label: "טבלת לידים", icon: <Table2 className="h-5 w-5 text-slate-600" /> },
          { href: "/dashboard/client-outreach/email", label: "מייל", icon: <GmailLogo className="h-5 w-5" /> },
          { href: "/dashboard/client-outreach/calls", label: "שיחות", icon: <PhoneCall className="h-5 w-5 text-slate-600" /> },
          { href: "/dashboard/client-outreach/whatsapp", label: "וואטסאפ", icon: <WhatsAppLogo className="h-5 w-5" /> },
          { href: "/dashboard/facebook-groups", label: "קבוצות פייסבוק", icon: <FacebookLogo className="h-5 w-5" /> },
        ].map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm font-semibold text-slate-800 transition-colors duration-150 hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {item.icon}
            {item.label}
          </Link>
        ))}
      </div>
    </div>
  )
}
