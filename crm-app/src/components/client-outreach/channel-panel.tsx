"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { GmailLogo, WhatsAppLogo } from "@/components/client-outreach/brand-logos"
import {
  ArrowRight,
  MessageCircle,
  Upload,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Users,
  RefreshCw,
  Bot,
  LogOut,
  Clock,
  Phone,
  ShieldAlert,
} from "lucide-react"

type Channel = "whatsapp" | "whatsapp-web" | "email"

interface Target {
  name: string | null
  value: string
}

interface SendResultItem {
  targetMasked: string
  name: string | null
  status: "sent" | "failed" | "skipped"
  reason?: string
}

interface WhatsAppStatus {
  twilioConfigured: boolean
  senderConfigured: boolean
  templateApproved: boolean
  testPhoneMasked: string
  defaultMessage: string
}

interface EmailStatus {
  emailConfigured: boolean
  requiredSenderAddress?: string
  maxRecipients: number
  defaultSubject: string
  defaultMessage: string
}

interface WhatsAppWebConnection {
  status: "disconnected" | "connecting" | "qr" | "connected"
  qrDataUrl?: string | null
  phoneNumber: string | null
  lastError: string | null
}

interface WhatsAppWebQueueSummary {
  pending: number
  sentToday: number
  failedToday: number
  dailyCap: number
  nextScheduledAt: string | null
}

interface EmailQueueSummary {
  pending: number
  sentToday: number
  failedToday: number
  nextScheduledAt: string | null
}

interface EmailQueueSchedule {
  dailyStartHour: number
  dailyEndHour: number
  intervalMinutes: number
  workMinutes: number
  breakMinutes: number
  dailyLimit?: number
}

type LeadStatus = "new" | "contacted" | "responded" | "not_relevant"

interface Lead {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  status: LeadStatus
  source: string
  createdAt: string
  lastContactedAt: string | null
  emailSentAt?: string | null
  voiceCallInterested?: boolean | null
  voiceCallAt?: string | null
  voiceCallFollowedUp?: boolean
  voiceCallFollowedUpAt?: string | null
  notes?: string | null
}

const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: "חדש",
  contacted: "נשלח אליו",
  responded: "הגיב",
  not_relevant: "לא רלוונטי",
}

function parsePastedTargets(raw: string): Target[] {
  const seen = new Set<string>()
  const result: Target[] = []
  for (const line of raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const parts = line.split(/\t|,/).map((p) => p.trim()).filter(Boolean)
    const target: Target = parts.length >= 2 ? { name: parts[0], value: parts[1] } : { name: null, value: parts[0] || line }
    const key = target.value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(target)
  }
  return result
}

function mergeUniqueTargetLines(existingRaw: string, additions: Target[]): string {
  const existing = parsePastedTargets(existingRaw)
  const seen = new Set(existing.map((t) => t.value.toLowerCase()))
  const lines = existing.map((t) => (t.name ? `${t.name}, ${t.value}` : t.value))
  for (const item of additions) {
    const value = item.value.trim()
    if (!value) continue
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    lines.push(item.name ? `${item.name}, ${value}` : value)
  }
  return lines.join("\n")
}

export function ClientOutreachChannelPanel({ scope }: { scope: "email" | "whatsapp" }) {
  const { data: session, status: sessionStatus } = useSession()
  const [channel, setChannel] = useState<Channel>(scope === "email" ? "email" : "whatsapp")
  const [pastedText, setPastedText] = useState("")
  const [subject, setSubject] = useState("")
  const [message, setMessage] = useState("")
  const [whatsappStatus, setWhatsappStatus] = useState<WhatsAppStatus | null>(null)
  const [emailStatus, setEmailStatus] = useState<EmailStatus | null>(null)
  const [wwConnection, setWwConnection] = useState<WhatsAppWebConnection | null>(null)
  const [wwQueue, setWwQueue] = useState<WhatsAppWebQueueSummary | null>(null)
  const [wwDailyLimit, setWwDailyLimit] = useState(40)
  const [wwSpreadHours, setWwSpreadHours] = useState(6)
  const [wwEnqueueResult, setWwEnqueueResult] = useState<string | null>(null)
  const [emailQueue, setEmailQueue] = useState<EmailQueueSummary | null>(null)
  const [emailSchedule, setEmailSchedule] = useState<EmailQueueSchedule | null>(null)
  const [emailQueueEnqueueResult, setEmailQueueEnqueueResult] = useState<string | null>(null)
  const [emailQueueEnqueuing, setEmailQueueEnqueuing] = useState(false)
  const [testMode, setTestMode] = useState(true)
  const [confirmSend, setConfirmSend] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<SendResultItem[] | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [leads, setLeads] = useState<Lead[]>([])
  const [leadCounts, setLeadCounts] = useState<Record<string, number>>({})
  const [leadsLoading, setLeadsLoading] = useState(false)
  const [leadStatusFilter, setLeadStatusFilter] = useState<LeadStatus>("new")
  const [importing, setImporting] = useState(false)
  const [importMessage, setImportMessage] = useState<string | null>(null)

  const [interestedLeads, setInterestedLeads] = useState<Lead[]>([])
  const [interestedLoading, setInterestedLoading] = useState(false)
  const [followUpUpdatingId, setFollowUpUpdatingId] = useState<string | null>(null)

  const fetchLeads = (status: LeadStatus = leadStatusFilter) => {
    setLeadsLoading(true)
    const channelFilter = scope === "email" ? "&hasEmail=true" : "&hasPhone=true"
    fetch(`/api/client-leads?status=${status}${channelFilter}&limit=1000`)
      .then((res) => res.json())
      .then((data: { leads: Lead[]; counts: Record<string, number> }) => {
        setLeads(data.leads || [])
        setLeadCounts(data.counts || {})
      })
      .catch(() => {})
      .finally(() => setLeadsLoading(false))
  }

  // מי אמר "כן" בשיחת הבוט הקולי - מסך מעקב ייעודי לאדמינים (voiceCallInterested=true)
  const fetchInterestedLeads = () => {
    setInterestedLoading(true)
    fetch(`/api/client-leads?voiceInterested=true&limit=200`)
      .then((res) => res.json())
      .then((data: { leads: Lead[] }) => setInterestedLeads(data.leads || []))
      .catch(() => {})
      .finally(() => setInterestedLoading(false))
  }

  const toggleFollowedUp = async (lead: Lead) => {
    setFollowUpUpdatingId(lead.id)
    try {
      await fetch(`/api/client-leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceCallFollowedUp: !lead.voiceCallFollowedUp }),
      })
      fetchInterestedLeads()
    } catch {
      // התעלמות - אפשר לנסות שוב מהרשימה
    } finally {
      setFollowUpUpdatingId(null)
    }
  }

  useEffect(() => {
    fetchLeads(leadStatusFilter)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadStatusFilter])

  useEffect(() => {
    fetchInterestedLeads()
  }, [])

  useEffect(() => {
    fetch("/api/send-client-whatsapp")
      .then((res) => res.json())
      .then((data: WhatsAppStatus) => {
        setWhatsappStatus(data)
        if (channel === "whatsapp" && !message) setMessage(data.defaultMessage || "")
      })
      .catch(() => {})

    fetch("/api/send-client-email")
      .then((res) => res.json())
      .then((data: EmailStatus) => {
        setEmailStatus(data)
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const fetchWwStatus = () => {
    fetch("/api/send-client-whatsapp-web")
      .then((res) => res.json())
      .then((data: {
        connection: WhatsAppWebConnection
        queue: WhatsAppWebQueueSummary
        defaultMessage: string
        defaultDailyLimit: number
        defaultSpreadHours: number
      }) => {
        setWwConnection(data.connection)
        setWwQueue(data.queue)
        if (channel === "whatsapp-web" && !message) setMessage(data.defaultMessage || "")
      })
      .catch(() => {})
  }

  useEffect(() => {
    if (channel !== "whatsapp-web") return
    fetchWwStatus()
    const interval = setInterval(fetchWwStatus, 4000)
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel])

  const fetchEmailQueueStatus = () => {
    fetch("/api/send-client-email/queue")
      .then((res) => res.json())
      .then((data: { queue: EmailQueueSummary; schedule: EmailQueueSchedule }) => {
        setEmailQueue(data.queue)
        setEmailSchedule(data.schedule)
      })
      .catch(() => {})
  }

  useEffect(() => {
    if (channel !== "email") return
    fetchEmailQueueStatus()
    const interval = setInterval(fetchEmailQueueStatus, 10000)
    return () => clearInterval(interval)
  }, [channel])

  // מוסיף את רשימת היעדים הנוכחית (ללא הגבלת 50) לקמפיין מייל מתוזמן, במקום שליחה מיידית
  const handleStartEmailCampaign = async () => {
    setEmailQueueEnqueuing(true)
    setError(null)
    setEmailQueueEnqueueResult(null)
    try {
      const res = await fetch("/api/send-client-email/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved: true, subject, message, targets }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "שגיאה בהוספה לתור")
      const fmt = (iso: string | null) =>
        iso ? new Date(iso).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "—"
      const skippedText = data.skippedCount ? `, ${data.skippedCount} דולגו (כבר בתור או כבר נשלחו)` : ""
      setEmailQueueEnqueueResult(
        data.queued > 0
          ? `נוספו ${data.queued} יעדים לקמפיין המתוזמן (${data.invalidCount || 0} לא תקינים${skippedText}). ` +
              `הראשון ישלח בסביבות ${fmt(data.firstScheduledAt)}, האחרון בסביבות ${fmt(data.lastScheduledAt)}.`
          : `לא נוספו יעדים חדשים (${data.invalidCount || 0} לא תקינים${skippedText}).`
      )
      setPastedText("")
      fetchEmailQueueStatus()
      fetchLeads(leadStatusFilter)
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה בהוספה לתור")
    } finally {
      setEmailQueueEnqueuing(false)
    }
  }

  useEffect(() => {
    setResults(null)
    setWwEnqueueResult(null)
    setEmailQueueEnqueueResult(null)
    setError(null)
    setConfirmSend(false)
    if (channel === "whatsapp") {
      setMessage(whatsappStatus?.defaultMessage || "")
    } else if (channel === "whatsapp-web") {
      setMessage((prev) => prev || "")
    } else {
      setSubject(emailStatus?.defaultSubject || "")
      setMessage(emailStatus?.defaultMessage || "")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel])

  const targets = parsePastedTargets(pastedText)

  // מעלה קובץ (CSV/TXT/XLSX/XLS) לשרת - שם ימצא מיילים/טלפונים/שמות בכל תא,
  // ישמור אותם כלידים, ויחזיר אותם גם לרשימת השליחה הנוכחית.
  const handleFileUpload = async (file: File) => {
    setImporting(true)
    setImportMessage(null)
    setError(null)
    try {
      const formData = new FormData()
      formData.append("file", file)
      const res = await fetch("/api/client-leads/import", { method: "POST", body: formData })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "שגיאה בקריאת הקובץ")

      const additions: Target[] = (data.leads || [])
        .map((lead: Lead) => ({
          name: lead.name || null,
          value: (scope === "email" ? lead.email : lead.phone || lead.email) || "",
        }))
        .filter((item: Target) => Boolean(item.value))
      setPastedText((prev) => mergeUniqueTargetLines(prev, additions))
      const filterParts: string[] = []
      if (data.excluded > 0) filterParts.push(`${data.excluded} סוננו (מתחרים/ממשלה/זבל)`)
      const dupes = (data.duplicateDomain || 0) + (data.duplicatePhone || 0)
      if (dupes > 0) filterParts.push(`${dupes} כפילויות דומיין/טלפון דולגו`)
      const filterSuffix = filterParts.length > 0 ? ` | ${filterParts.join(" · ")}` : ""
      setImportMessage(
        `נמצאו ${data.found} יעדים בקובץ "${data.fileName}" - ${data.created} לידים חדשים נשמרו, ${data.updated} עודכנו${filterSuffix}.`
      )
      fetchLeads(leadStatusFilter)
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה בהעלאת הקובץ")
    } finally {
      setImporting(false)
    }
  }

  const addLeadToTargets = (lead: Lead) => {
    const value = (scope === "email" ? lead.email : lead.phone || lead.email) || ""
    if (!value) return
    setPastedText((prev) => mergeUniqueTargetLines(prev, [{ name: lead.name || null, value }]))
  }

  const addAllFilteredLeadsToTargets = () => {
    if (scope === "email") {
      // בערוץ המייל מכניסים את כל הלידים עם מייל שעוד לא נשלחו (ללא הגבלת 50 וללא כפילויות)
      const additions: Target[] = leads
        .filter((l) => Boolean(l.email) && !l.emailSentAt)
        .slice(0, 2000)
        .map((l) => ({ name: l.name || null, value: l.email as string }))
      if (additions.length === 0) return
      setPastedText((prev) => mergeUniqueTargetLines(prev, additions))
      return
    }
    const cap = emailStatus?.maxRecipients || 50
    const additions: Target[] = leads
      .filter((l) => Boolean(l.phone || l.email))
      .slice(0, cap)
      .map((l) => ({ name: l.name || null, value: (l.phone || l.email) as string }))
    if (additions.length === 0) return
    setPastedText((prev) => mergeUniqueTargetLines(prev, additions))
  }

  const updateLeadStatus = async (id: string, status: LeadStatus) => {
    try {
      await fetch(`/api/client-leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })
      fetchLeads(leadStatusFilter)
    } catch {
      // התעלמות - אפשר לנסות שוב מהרשימה
    }
  }

  const [callingLeadId, setCallingLeadId] = useState<string | null>(null)
  const [callResults, setCallResults] = useState<Record<string, string>>({})

  // מתחיל שיחת מכירות יזומה (קולית) לליד מעסיק דרך ה-voice-bot
  const callLead = async (lead: Lead) => {
    setCallingLeadId(lead.id)
    setCallResults((prev) => ({ ...prev, [lead.id]: "" }))
    try {
      const res = await fetch(`/api/client-leads/${lead.id}/call`, { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "שגיאה בהתחלת השיחה")
      setCallResults((prev) => ({ ...prev, [lead.id]: "📞 השיחה יצאה!" }))
      fetchLeads(leadStatusFilter)
    } catch (e) {
      setCallResults((prev) => ({
        ...prev,
        [lead.id]: e instanceof Error ? e.message : "שגיאה בהתחלת השיחה",
      }))
    } finally {
      setCallingLeadId(null)
    }
  }

  const handleSend = async () => {
    setSending(true)
    setError(null)
    setResults(null)
    setWwEnqueueResult(null)
    try {
      if (channel === "whatsapp") {
        const res = await fetch("/api/send-client-whatsapp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            approved: true,
            testMode,
            message,
            targets: testMode ? [{ name: "בדיקה", value: "0000000000" }] : targets,
          }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "שגיאה בשליחה")
        setResults(data.results || [])
      } else if (channel === "whatsapp-web") {
        const res = await fetch("/api/send-client-whatsapp-web", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            approved: true,
            message,
            dailyLimit: wwDailyLimit,
            spreadHours: wwSpreadHours,
            targets,
          }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "שגיאה בהוספה לתור")
        const fmt = (iso: string | null) =>
          iso ? new Date(iso).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "—"
        setWwEnqueueResult(
          `נוספו ${data.queued} יעדים לתור (${data.invalidCount || 0} לא תקינים דולגו). ` +
            `הראשון ישלח בסביבות ${fmt(data.firstScheduledAt)}, האחרון בסביבות ${fmt(data.lastScheduledAt)}.`
        )
        setPastedText("")
        fetchWwStatus()
      } else {
        const res = await fetch("/api/send-client-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approved: true, subject, message, targets }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "שגיאה בשליחה")
        setResults(data.results || [])
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה בשליחה")
    } finally {
      setSending(false)
      setConfirmSend(false)
    }
  }

  const handleWwLogout = async () => {
    await fetch("/api/whatsapp-web/logout", { method: "POST" }).catch(() => {})
    fetchWwStatus()
  }

  const canSend =
    channel === "whatsapp-web"
      ? targets.length > 0 && confirmSend && wwConnection?.status === "connected"
      : testMode
        ? true
        : targets.length > 0 && confirmSend && (channel === "email" ? true : Boolean(whatsappStatus?.templateApproved))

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
        <p className="text-slate-500">עמוד &quot;גיוס לקוחות&quot; זמין לאדמינים בלבד.</p>
        <Link href="/dashboard">
          <Button variant="outline">חזרה ללוח הבקרה</Button>
        </Link>
      </div>
    )
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6" dir="rtl">
      <div className="flex items-center gap-2">
        <Link href="/dashboard/client-outreach">
          <Button variant="outline" size="sm">
            <ArrowRight className="h-4 w-4" />
            חזרה ללוח גיוס לקוחות
          </Button>
        </Link>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white">
          {scope === "email" ? <GmailLogo className="h-6 w-6" /> : <WhatsAppLogo className="h-6 w-6" />}
        </div>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {scope === "email" ? "מייל ללקוחות פוטנציאליים" : "וואטסאפ ללקוחות פוטנציאליים"}
          </h1>
          <p className="text-slate-500 mt-1">
            {scope === "email"
              ? "שליחה מיידית או קמפיין מתוזמן, מהתיבה office@hr22group.com."
              : "פנייה יזומה בוואטסאפ, עם הודעה מוכנה."}
          </p>
        </div>
      </div>

      {scope === "whatsapp" && (
        <div className="flex gap-2 flex-wrap">
          <Button
            variant={channel === "whatsapp" ? "default" : "outline"}
            onClick={() => setChannel("whatsapp")}
          >
            <MessageCircle className="h-4 w-4" />
            וואטסאפ (Business API)
          </Button>
          <Button
            variant={channel === "whatsapp-web" ? "default" : "outline"}
            onClick={() => setChannel("whatsapp-web")}
          >
            <Bot className="h-4 w-4" />
            וואטסאפ אוטומטי (מספר אישי)
          </Button>
        </div>
      )}

      {channel === "whatsapp-web" && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="p-4 flex gap-3 items-start">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900">
              זה לא WhatsApp Business API הרשמי - זה מספר אישי רגיל שמחובר אוטומטית. זה מנוגד לתנאי
              השימוש של WhatsApp ועלול להיחסם. ראה <code>CLIENT_OUTREACH_SETUP.md</code> לפני שימוש.
            </div>
          </CardContent>
        </Card>
      )}

      {channel === "whatsapp-web" && (
        <Card>
          <CardHeader>
            <CardTitle>חיבור המספר</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!wwConnection && <p className="text-sm text-slate-400">טוען סטטוס חיבור...</p>}
            {wwConnection?.status === "connected" && (
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-emerald-700 text-sm">
                  <CheckCircle2 className="h-4 w-4" />
                  מחובר {wwConnection.phoneNumber ? `(${wwConnection.phoneNumber})` : ""}
                </div>
                <Button size="sm" variant="outline" onClick={handleWwLogout}>
                  <LogOut className="h-4 w-4" />
                  נתק
                </Button>
              </div>
            )}
            {wwConnection && wwConnection.status !== "connected" && (
              <div className="space-y-3">
                <p className="text-sm text-slate-600">
                  {wwConnection.status === "qr"
                    ? "סרקו את הקוד עם WhatsApp במכשיר שברצונכם לחבר (הגדרות ← מכשירים מקושרים ← קישור מכשיר):"
                    : "מתחבר... ממתינים לקוד QR."}
                </p>
                {wwConnection.qrDataUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={wwConnection.qrDataUrl} alt="QR להתחברות" className="w-48 h-48 border rounded-lg" />
                )}
                {!wwConnection.qrDataUrl && <Loader2 className="h-6 w-6 animate-spin text-slate-400" />}
                {wwConnection.lastError && (
                  <p className="text-sm text-red-600">{wwConnection.lastError}</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {channel === "whatsapp-web" && wwQueue && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5" />
              תור שליחה
            </CardTitle>
            <CardDescription>
              יעדים מתוזמנים לשעות עתידיות כדי להישמע אנושי - לא נשלח הכל בבת אחת.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div>
                <p className="text-slate-400">ממתינים</p>
                <p className="font-semibold">{wwQueue.pending}</p>
              </div>
              <div>
                <p className="text-slate-400">נשלחו היום</p>
                <p className="font-semibold">
                  {wwQueue.sentToday} / {wwQueue.dailyCap}
                </p>
              </div>
              <div>
                <p className="text-slate-400">נכשלו היום</p>
                <p className="font-semibold">{wwQueue.failedToday}</p>
              </div>
              <div>
                <p className="text-slate-400">הבא בתור</p>
                <p className="font-semibold">
                  {wwQueue.nextScheduledAt
                    ? new Date(wwQueue.nextScheduledAt).toLocaleString("he-IL", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })
                    : "—"}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>קצב יומי (הודעות/יום)</Label>
                <Input
                  type="number"
                  min={1}
                  max={200}
                  value={wwDailyLimit}
                  onChange={(e) => setWwDailyLimit(Number(e.target.value) || 1)}
                />
              </div>
              <div>
                <Label>פריסה על פני (שעות)</Label>
                <Input
                  type="number"
                  min={0.5}
                  max={24}
                  step={0.5}
                  value={wwSpreadHours}
                  onChange={(e) => setWwSpreadHours(Number(e.target.value) || 1)}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {channel === "email" && emailSchedule && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5" />
              קמפיין מייל מתוזמן
            </CardTitle>
            <CardDescription>
              שולח מייל אחד כל {emailSchedule.intervalMinutes} דקות, בימים א׳-ה׳ בין השעות{" "}
              {String(emailSchedule.dailyStartHour).padStart(2, "0")}:00-
              {String(emailSchedule.dailyEndHour).padStart(2, "0")}:00 (שעון ישראל), במחזורים של{" "}
              {emailSchedule.workMinutes / 60} שעות עבודה ו-{emailSchedule.breakMinutes / 60} שעת הפסקה
              {emailSchedule.dailyLimit ? `, עד ${emailSchedule.dailyLimit} מיילים ביום` : ""}. מה שלא נכנס
              היום ממשיך אוטומטית ביום הפעילות הבא.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {emailQueue && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <div>
                  <p className="text-slate-400">ממתינים</p>
                  <p className="font-semibold">{emailQueue.pending}</p>
                </div>
                <div>
                  <p className="text-slate-400">נשלחו היום</p>
                  <p className="font-semibold">{emailQueue.sentToday}</p>
                </div>
                <div>
                  <p className="text-slate-400">נכשלו היום</p>
                  <p className="font-semibold">{emailQueue.failedToday}</p>
                </div>
                <div>
                  <p className="text-slate-400">הבא בתור</p>
                  <p className="font-semibold">
                    {emailQueue.nextScheduledAt
                      ? new Date(emailQueue.nextScheduledAt).toLocaleString("he-IL", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })
                      : "—"}
                  </p>
                </div>
              </div>
            )}
            <Button
              variant="outline"
              disabled={targets.length === 0 || emailQueueEnqueuing}
              onClick={handleStartEmailCampaign}
            >
              {emailQueueEnqueuing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock className="h-4 w-4" />}
              התחל קמפיין מתוזמן ({targets.length} יעדים)
            </Button>
            {emailQueueEnqueueResult && (
              <p className="text-sm text-emerald-700 flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                {emailQueueEnqueueResult}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {channel === "whatsapp" && whatsappStatus && !whatsappStatus.templateApproved && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="p-4 flex gap-3 items-start">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900">
              <p className="font-semibold">עדיין אין תבנית הודעה מאושרת ע&quot;י Meta לפנייה למספרים חדשים.</p>
              <p className="mt-1">
                עד לאישור ניתן רק לשלוח הודעת בדיקה למספר שלכם (
                {whatsappStatus.testPhoneMasked}
                ). לפתיחת שליחה אמיתית יש להגיש את ההודעה לאישור דרך Twilio Content Template
                Builder ולהגדיר <code>TWILIO_CLIENT_OUTREACH_CONTENT_SID</code>.
              </p>
            </div>
          </CardContent>
        </Card>
      )}
      {channel === "whatsapp" && whatsappStatus && !whatsappStatus.senderConfigured && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="p-4 flex gap-3 items-start">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900">
              לא הוגדר מספר WhatsApp שני (<code>TWILIO_CLIENT_WHATSAPP_FROM</code>). יש לרשום sender
              שני ב-Twilio ולהגדיר אותו ב-env לפני שליחה.
            </div>
          </CardContent>
        </Card>
      )}
      {channel === "email" && emailStatus && !emailStatus.emailConfigured && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="p-4 flex gap-3 items-start">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900">
              התיבה {emailStatus.requiredSenderAddress || "office@hr22group.com"} לא מחוברת, ולכן מיילים לא
              יישלחו.{" "}
              <Link href="/dashboard/gmail-setup" className="font-semibold underline">
                לחיבור התיבה
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>רשימת יעדים</CardTitle>
          <CardDescription>
            שורה ליעד אחד. אפשר להדביק רק מספר/מייל, או &quot;שם, מספר&quot; / &quot;שם, מייל&quot;.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            rows={8}
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            placeholder={
              channel === "email"
                ? "חברת כוכב, hr@example.com\nhr2@example.com"
                : "חברת כוכב, 0501234567\n0509876543"
            }
          />
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              העלאת קובץ (CSV / Excel)
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) handleFileUpload(file)
                e.target.value = ""
              }}
            />
            <span className="text-sm text-slate-500">{targets.length} יעדים זוהו</span>
          </div>
          {importMessage && <p className="text-sm text-emerald-700">{importMessage}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5" />
              לידים שמורים
            </CardTitle>
            <CardDescription>
              לידים שנשמרו מהעלאות קודמות או משליחות קודמות, לשימוש חוזר ללא צורך בהדבקה מחדש.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => fetchLeads(leadStatusFilter)} disabled={leadsLoading}>
            <RefreshCw className={`h-4 w-4 ${leadsLoading ? "animate-spin" : ""}`} />
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            {(Object.keys(LEAD_STATUS_LABELS) as LeadStatus[]).map((status) => (
              <Button
                key={status}
                size="sm"
                variant={leadStatusFilter === status ? "default" : "outline"}
                onClick={() => setLeadStatusFilter(status)}
              >
                {LEAD_STATUS_LABELS[status]} ({leadCounts[status] || 0})
              </Button>
            ))}
          </div>

          {leads.length > 0 && (
            <Button size="sm" variant="secondary" onClick={addAllFilteredLeadsToTargets}>
              {scope === "email"
                ? `הוסף את כל הלידים עם מייל שעוד לא נשלחו (${leads.filter((l) => Boolean(l.email) && !l.emailSentAt).length}) לרשימת השליחה`
                : `הוספת כל הלידים המוצגים לרשימת השליחה (עד ${emailStatus?.maxRecipients || 50})`}
            </Button>
          )}

          <div className="space-y-1 max-h-72 overflow-y-auto">
            {leads.length === 0 && !leadsLoading && (
              <p className="text-sm text-slate-400">אין לידים בסטטוס זה.</p>
            )}
            {leads.map((lead) => (
              <div
                key={lead.id}
                className="flex items-center justify-between gap-2 text-sm border-b py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium truncate">{lead.name || "ללא שם"}</p>
                    {scope === "email" && (
                      <Badge variant={lead.emailSentAt ? "secondary" : "outline"} className="text-xs shrink-0">
                        {lead.emailSentAt ? "נשלח מייל" : "ממתין למייל"}
                      </Badge>
                    )}
                  </div>
                  <p className="text-slate-500 truncate">{scope === "email" ? lead.email : lead.phone || lead.email}</p>
                  {callResults[lead.id] && (
                    <p className="text-xs text-slate-500">{callResults[lead.id]}</p>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button size="sm" variant="outline" onClick={() => addLeadToTargets(lead)}>
                    הוסף לשליחה
                  </Button>
                  {lead.phone && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => callLead(lead)}
                      disabled={callingLeadId === lead.id}
                      title="התקשר אליו - שיחת מכירות אוטומטית"
                    >
                      {callingLeadId === lead.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Phone className="h-4 w-4" />
                      )}
                    </Button>
                  )}
                  {lead.status !== "responded" && (
                    <Button size="sm" variant="ghost" onClick={() => updateLeadStatus(lead.id, "responded")}>
                      הגיב
                    </Button>
                  )}
                  {lead.status !== "not_relevant" && (
                    <Button size="sm" variant="ghost" onClick={() => updateLeadStatus(lead.id, "not_relevant")}>
                      לא רלוונטי
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              מי אמר &quot;כן&quot; בשיחת הבוט - מעקב
            </CardTitle>
            <CardDescription>
              מעסיקים שהביעו עניין (ענו &quot;כן&quot;) בשיחת מכירות קולית אוטומטית. סמנו &quot;טופל&quot; אחרי שחזרתם אליהם בפועל.
              מסך זה מוצג לאדמינים בלבד.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={fetchInterestedLeads} disabled={interestedLoading}>
            <RefreshCw className={`h-4 w-4 ${interestedLoading ? "animate-spin" : ""}`} />
          </Button>
        </CardHeader>
        <CardContent className="space-y-1 max-h-96 overflow-y-auto">
          {interestedLeads.length === 0 && !interestedLoading && (
            <p className="text-sm text-slate-400">אין עדיין לידים שאמרו &quot;כן&quot; בשיחת בוט קולי.</p>
          )}
          {interestedLeads.map((lead) => (
            <div
              key={lead.id}
              className="flex items-center justify-between gap-2 text-sm border-b py-2"
            >
              <div className="min-w-0">
                <p className="font-medium truncate">{lead.name || "ללא שם"}</p>
                <p className="text-slate-500 truncate">{lead.phone || lead.email}</p>
                {lead.voiceCallAt && (
                  <p className="text-xs text-slate-400">
                    שיחה: {new Date(lead.voiceCallAt).toLocaleDateString("he-IL")}
                  </p>
                )}
                {lead.notes && (
                  <p className="text-xs text-slate-500 truncate" title={lead.notes}>
                    {lead.notes.split("\n").slice(-1)[0]}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge variant={lead.voiceCallFollowedUp ? "default" : "outline"}>
                  {lead.voiceCallFollowedUp ? "טופל" : "ממתין למעקב"}
                </Badge>
                <Button
                  size="sm"
                  variant={lead.voiceCallFollowedUp ? "ghost" : "default"}
                  onClick={() => toggleFollowedUp(lead)}
                  disabled={followUpUpdatingId === lead.id}
                >
                  {followUpUpdatingId === lead.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : lead.voiceCallFollowedUp ? (
                    "בטל סימון"
                  ) : (
                    "סמן כטופל"
                  )}
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>תוכן ההודעה</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {channel === "email" && (
            <div>
              <Label>נושא</Label>
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
          )}
          <div>
            <Label>הודעה</Label>
            <Textarea rows={8} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 space-y-4">
          {channel === "whatsapp" && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={testMode} onCheckedChange={(v) => setTestMode(Boolean(v))} />
              מצב בדיקה (שליחה למספר שלנו בלבד - לא ללקוחות)
            </label>
          )}
          {channel === "whatsapp-web" && wwConnection?.status !== "connected" && (
            <p className="text-sm text-amber-700">יש לסרוק QR ולהתחבר לפני שליחה.</p>
          )}
          {(channel !== "whatsapp" || !testMode) && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={confirmSend} onCheckedChange={(v) => setConfirmSend(Boolean(v))} />
              {channel === "whatsapp-web"
                ? `אני מאשר/ת הוספת ${targets.length} יעדים לתור השליחה המדורגת`
                : `אני מאשר/ת שליחה אמיתית ל-${targets.length} יעדים`}
            </label>
          )}

          {error && (
            <div className="text-sm text-red-600 flex items-center gap-2">
              <XCircle className="h-4 w-4" />
              {error}
            </div>
          )}

          <Button disabled={!canSend || sending} onClick={handleSend}>
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {channel === "whatsapp-web" ? "הוסף לתור" : testMode ? "שלח הודעת בדיקה" : "שלח ליעדים"}
          </Button>

          {wwEnqueueResult && (
            <p className="text-sm text-emerald-700 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              {wwEnqueueResult}
            </p>
          )}
        </CardContent>
      </Card>

      {results && (
        <Card>
          <CardHeader>
            <CardTitle>תוצאות שליחה</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {results.map((r, i) => (
              <div key={i} className="flex items-center justify-between text-sm border-b py-1">
                <span>{r.name || r.targetMasked}</span>
                <span className="flex items-center gap-2">
                  {r.status === "sent" && (
                    <Badge className="bg-green-100 text-green-700">
                      <CheckCircle2 className="h-3 w-3 ml-1" /> נשלח
                    </Badge>
                  )}
                  {r.status === "failed" && (
                    <Badge className="bg-red-100 text-red-700">
                      <XCircle className="h-3 w-3 ml-1" /> נכשל
                    </Badge>
                  )}
                  {r.status === "skipped" && (
                    <Badge className="bg-slate-100 text-slate-600">דולג</Badge>
                  )}
                  {r.reason && <span className="text-slate-400">{r.reason}</span>}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
