"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { ArrowRight, Check, Inbox, Loader2, MailSearch, RefreshCw, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmployerPickerCreate, type EmployerOption } from "@/components/employer-picker-create"

type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED" | "FAILED" | "ALL"

type ParsedJob = {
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
  tags: string[]
  suggestedTags: string[]
  openings: number
  originalText: string
  confidence: number
}

type JobImport = {
  id: string
  status: string
  fileName: string
  sourceSender: string | null
  sourceSubject: string | null
  extractedChars: number
  errorMessage: string | null
  employerId: string | null
  createdAt: string
  reviewedAt: string | null
  mailbox: { email: string } | null
  position: { id: string; title: string; active: boolean } | null
  reviewedBy: { id: string; name: string } | null
  jobs: ParsedJob[]
}

type Mailbox = { id: string; email: string }

const statusLabels: Record<string, string> = {
  PENDING: "ממתין לבדיקה",
  APPROVED: "אושר",
  REJECTED: "נדחה",
  FAILED: "נכשל",
}

export default function EmailJobImportsPage() {
  const [filter, setFilter] = useState<ReviewStatus>("PENDING")
  const [imports, setImports] = useState<JobImport[]>([])
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([])
  const [employers, setEmployers] = useState<EmployerOption[]>([])
  const [employerByImport, setEmployerByImport] = useState<Record<string, string>>({})
  const [jobsByImport, setJobsByImport] = useState<Record<string, ParsedJob[]>>({})
  const [loading, setLoading] = useState(true)
  const [actingId, setActingId] = useState<string | null>(null)
  const [scanningId, setScanningId] = useState<string | null>(null)
  const [message, setMessage] = useState("")

  const loadImports = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch(`/api/job-imports?status=${filter}`, { cache: "no-store" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (response.status === 404 || response.status === 503) {
          setImports([])
          setMessage(
            data.error ||
              "תור טיוטות המשרות ממייל עדיין לא פעיל בסביבה זו — ניתן להעלות קבצי Word / PDF ישירות דרך מסך עדכון משרות."
          )
          return
        }
        throw new Error(data.error || "טעינת הטיוטות נכשלה")
      }
      const items: JobImport[] = data.imports || []
      setImports(items)
      setJobsByImport(Object.fromEntries(items.map((item) => [item.id, item.jobs || []])))
      setEmployerByImport((prev) => {
        const next = { ...prev }
        for (const item of items) {
          if (item.employerId && !next[item.id]) {
            next[item.id] = item.employerId
          }
        }
        return next
      })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "טעינת הטיוטות נכשלה")
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    loadImports()
  }, [loadImports])

  useEffect(() => {
    fetch("/api/gmail/mailboxes", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { mailboxes: [] }))
      .then((data) => setMailboxes(data.mailboxes || []))
      .catch(() => setMailboxes([]))

    fetch("/api/employers?limit=500", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => {
        const rawList: EmployerOption[] = Array.isArray(data) ? data : data.employers || []
        setEmployers(
          rawList.map((employer) => ({
            id: employer.id,
            name: employer.name,
            email: employer.email,
            phone: employer.phone,
            activePositions: employer.activePositions,
            _count: employer._count,
          }))
        )
      })
      .catch(() => setEmployers([]))
  }, [])

  const handleEmployerCreated = (created: EmployerOption) => {
    setEmployers((prev) => {
      if (prev.some((emp) => emp.id === created.id)) return prev
      return [...prev, created]
    })
  }

  const updateJob = (importId: string, index: number, field: keyof ParsedJob, value: string | number | string[]) => {
    setJobsByImport((current) => {
      const jobs = [...(current[importId] || [])]
      jobs[index] = { ...jobs[index], [field]: value }
      return { ...current, [importId]: jobs }
    })
  }

  const review = async (item: JobImport, action: "APPROVE" | "REJECT") => {
    if (action === "APPROVE") {
      const employerId = employerByImport[item.id]
      if (!employerId) {
        setMessage("חובה לבחור או ליצור לקוח לפני אישור.")
        return
      }
      if (!confirm("לאשר ולשמור כמשרות טיוטה תחת הלקוח הנבחר?")) return
    }
    setActingId(item.id)
    setMessage("")
    try {
      const response = await fetch(`/api/job-imports/${item.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          employerId: employerByImport[item.id],
          jobs: jobsByImport[item.id] || item.jobs,
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "שמירת ההחלטה נכשלה")
      setMessage(
        action === "APPROVE"
          ? `אושר: ${data.saved || 0} נשמרו, ${data.duplicates || 0} כפולות.`
          : "הטיוטה נדחתה ולא נשמרה כמשרה."
      )
      await loadImports()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "שמירת ההחלטה נכשלה")
    } finally {
      setActingId(null)
    }
  }

  const scan = async (mailbox: Mailbox) => {
    setScanningId(mailbox.id)
    setMessage("")
    try {
      const response = await fetch("/api/gmail-job-scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mailboxId: mailbox.id }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? "ניתן לסרוק כל תיבה פעם ב-10 דקות."
            : data.error || "סריקת התיבה נכשלה"
        )
      }
      setMessage(`הסריקה הסתיימה: ${data.emailsChecked} הודעות נבדקו, ${data.jobsImported} טיוטות חדשות.`)
      setFilter("PENDING")
      await loadImports()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "סריקת התיבה נכשלה")
    } finally {
      setScanningId(null)
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6" dir="rtl">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
            <Inbox className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">ייבוא משרות ממייל</h1>
            <p className="text-sm text-slate-600">
              סקירת קבצי Word / PDF שהתקבלו במייל, שיוך ללקוח קיים או חדש, ושמירה מבוקרת למערכת
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/dashboard/positions/bulk-upload">
            <Button variant="outline" className="gap-2 border-slate-300 bg-white text-slate-700 hover:bg-slate-50">
              <Upload className="h-4 w-4 text-teal-700" />
              עדכון משרות מקובץ
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
          {mailboxes.map((mailbox) => (
            <Button
              key={mailbox.id}
              variant="outline"
              onClick={() => scan(mailbox)}
              disabled={scanningId !== null}
              className="gap-2 border-slate-300 bg-white text-slate-700"
            >
              {scanningId === mailbox.id ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <MailSearch className="h-4 w-4" />
              )}
              סרוק {mailbox.email}
            </Button>
          ))}
          <Button variant="outline" size="icon" title="רענן" onClick={loadImports} className="border-slate-300 bg-white">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {message && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 flex items-center justify-between gap-3 flex-wrap">
          <span>{message}</span>
          <Link href="/dashboard/positions/bulk-upload" className="text-teal-700 font-medium hover:underline text-xs">
            מעבר להעלאת קבצי Word / PDF ידנית
          </Link>
        </div>
      )}

      <div className="flex gap-1 border-b border-slate-200" role="tablist">
        {(["PENDING", "APPROVED", "REJECTED", "FAILED", "ALL"] as ReviewStatus[]).map((status) => (
          <button
            key={status}
            onClick={() => setFilter(status)}
            className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              filter === status
                ? "border-teal-700 text-teal-800"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {status === "ALL" ? "הכול" : statusLabels[status]}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" />
          טוען טיוטות...
        </div>
      ) : imports.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-500 space-y-3">
          <Inbox className="mx-auto h-9 w-9 text-slate-400" />
          <p className="text-sm font-medium text-slate-700">אין טיוטות משרות ממייל בתצוגה זו.</p>
          <div className="flex items-center justify-center gap-4 text-sm">
            <Link className="text-teal-700 font-medium hover:underline" href="/dashboard/positions/bulk-upload">
              העלאת קובץ Word / PDF לעדכון משרות
            </Link>
            <span className="text-slate-300">·</span>
            <Link className="text-slate-600 hover:underline" href="/dashboard/gmail-setup">
              הגדרת תיבת Gmail
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {imports.map((item) => {
            const jobs = jobsByImport[item.id] || item.jobs || []
            return (
              <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{item.fileName}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {item.mailbox?.email || "Gmail"} · {item.sourceSender || "שולח לא ידוע"} ·{" "}
                      {new Date(item.createdAt).toLocaleString("he-IL")}
                    </p>
                    {item.sourceSubject && <p className="mt-1 text-sm text-slate-600">{item.sourceSubject}</p>}
                    {item.errorMessage && <p className="mt-1 text-sm text-red-700">{item.errorMessage}</p>}
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                    {statusLabels[item.status] || item.status}
                  </span>
                </div>

                {item.status === "PENDING" && (
                  <div className="space-y-4 border-t border-slate-100 pt-4">
                    <EmployerPickerCreate
                      employers={employers}
                      selectedEmployerId={employerByImport[item.id] || ""}
                      onSelect={(employerId) =>
                        setEmployerByImport((current) => ({ ...current, [item.id]: employerId }))
                      }
                      onEmployerCreated={handleEmployerCreated}
                      compact
                      label="שיוך הטיוטה ללקוח (קיים או חדש)"
                    />

                    {jobs.map((job, index) => (
                      <div
                        key={`${item.id}-${index}`}
                        className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                      >
                        <input
                          className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm font-medium text-slate-900"
                          value={job.title}
                          onChange={(event) => updateJob(item.id, index, "title", event.target.value)}
                          placeholder="שם המשרה"
                        />
                        <div className="grid gap-2 md:grid-cols-2">
                          <input
                            className="rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-800"
                            value={job.location}
                            onChange={(event) => updateJob(item.id, index, "location", event.target.value)}
                            placeholder="מיקום (עיר / יישוב)"
                          />
                          <input
                            className="rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-800"
                            value={job.employmentType}
                            onChange={(event) => updateJob(item.id, index, "employmentType", event.target.value)}
                            placeholder="סוג משרה"
                          />
                        </div>
                        <textarea
                          className="min-h-20 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-800"
                          value={job.description}
                          onChange={(event) => updateJob(item.id, index, "description", event.target.value)}
                          placeholder="תיאור התפקיד"
                        />
                        <textarea
                          className="min-h-16 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-800"
                          value={job.requirements}
                          onChange={(event) => updateJob(item.id, index, "requirements", event.target.value)}
                          placeholder="דרישות התפקיד"
                        />
                      </div>
                    ))}

                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => review(item, "APPROVE")}
                        disabled={actingId === item.id}
                        className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <Check className="h-4 w-4" />
                        אישור ושיוך ללקוח
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => review(item, "REJECT")}
                        disabled={actingId === item.id}
                        className="gap-1.5 border-red-200 text-red-700 hover:bg-red-50"
                      >
                        <X className="h-4 w-4" />
                        דחייה
                      </Button>
                    </div>
                  </div>
                )}

                {item.status === "APPROVED" && item.position && (
                  <p className="text-sm text-slate-700 border-t border-slate-100 pt-3">
                    נשמרה משרה:{" "}
                    <Link className="text-teal-700 font-medium hover:underline" href={`/dashboard/positions/${item.position.id}`}>
                      {item.position.title}
                    </Link>
                  </p>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
