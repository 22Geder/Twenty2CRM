import { prisma } from "@/lib/prisma"
import { collectPendingInterviews } from "@/lib/status-digest"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Calendar, Clock, MapPin, Video, Phone, Plus } from "lucide-react"
import Link from "next/link"

export const dynamic = "force-dynamic"

async function getInterviews() {
  const now = new Date()

  const [pendingData, scheduledRows, past] = await Promise.all([
    collectPendingInterviews(now),
    prisma.interview.findMany({
      where: { status: "SCHEDULED" },
      select: { id: true, candidateId: true, scheduledAt: true, duration: true, meetingUrl: true },
    }),
    prisma.interview.findMany({
      where: {
        OR: [
          { status: { in: ["COMPLETED", "CANCELLED", "NO_SHOW"] } },
          { scheduledAt: { lt: now }, status: { not: "SCHEDULED" } },
        ],
      },
      orderBy: { scheduledAt: "desc" },
      take: 15,
      include: {
        candidate: true,
        position: true,
        scheduler: true,
      },
    }),
  ])

  const interviewRowByKey = new Map<
    string,
    { id: string; duration: number; meetingUrl: string | null }
  >()
  const ilDayFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
  for (const row of scheduledRows) {
    const key = `${row.candidateId}:${ilDayFmt.format(row.scheduledAt)}`
    if (!interviewRowByKey.has(key)) {
      interviewRowByKey.set(key, {
        id: row.id,
        duration: row.duration,
        meetingUrl: row.meetingUrl,
      })
    }
  }

  const pending = pendingData.pendingInterviews.map((entry) => {
    const key = `${entry.candidateId}:${ilDayFmt.format(entry.scheduledAt)}`
    const matchedRow = interviewRowByKey.get(key)
    return {
      ...entry,
      interviewId: matchedRow?.id ?? null,
      duration: matchedRow?.duration ?? null,
      meetingUrl: matchedRow?.meetingUrl ?? null,
    }
  })

  return {
    pending,
    todayCount: pendingData.metric.today,
    awaitingCount: pendingData.interviewsAwaitingResult,
    past,
  }
}

const interviewTypeIcons = {
  PHONE: Phone,
  VIDEO: Video,
  ONSITE: MapPin,
  TECHNICAL: Clock,
  HR: Clock
}

const interviewTypeLabels = {
  PHONE: 'טלפוני',
  VIDEO: 'וידאו',
  ONSITE: 'פרונטלי',
  TECHNICAL: 'טכני',
  HR: 'HR'
}

const statusColors = {
  SCHEDULED: 'bg-blue-50 text-blue-700 border border-blue-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  CANCELLED: 'bg-red-50 text-red-700 border border-red-200',
  NO_SHOW: 'bg-slate-50 text-slate-700 border border-slate-200'
}

const statusLabels = {
  SCHEDULED: 'מתוכנן',
  COMPLETED: 'הושלם',
  CANCELLED: 'בוטל',
  NO_SHOW: 'לא הגיע'
}

export default async function InterviewsPage() {
  const { pending, todayCount, awaitingCount, past } = await getInterviews()

  return (
    <div className="p-4 md:p-8 space-y-6 min-h-screen" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 md:p-8 border border-slate-200">
        <div className="flex justify-between items-center gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-slate-900">
              ראיונות עבודה
            </h1>
            <p className="text-slate-500 mt-2 text-sm">
              ראיונות עבודה שממתינים לביצוע או לעדכון תוצאה, מסונכרנים עם סטטוס גיוס ודוחות המייל
            </p>
          </div>
          <Link href="/dashboard/interviews/new">
            <Button className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl h-11 px-5">
              <Plus className="me-2 h-4 w-4" />
              תזמן ראיון
            </Button>
          </Link>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 text-start">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">ראיונות ממתינים</span>
            <Calendar className="h-4 w-4 text-violet-700" />
          </div>
          <div className="mt-3 text-3xl font-semibold tabular-nums text-violet-700">{pending.length}</div>
          <div className="mt-1 text-xs text-slate-400">מתואמים וממתינים</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5 text-start">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">ראיונות היום</span>
            <Clock className="h-4 w-4 text-sky-700" />
          </div>
          <div className="mt-3 text-3xl font-semibold tabular-nums text-sky-700">{todayCount}</div>
          <div className="mt-1 text-xs text-slate-400">לפי שעון ישראל</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5 text-start">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">ממתינים לתוצאה</span>
            <Phone className="h-4 w-4 text-amber-700" />
          </div>
          <div className="mt-3 text-3xl font-semibold tabular-nums text-amber-700">{awaitingCount}</div>
          <div className="mt-1 text-xs text-slate-400">טרם סומן התקבל / לא התקבל</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5 text-start">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">הושלמו</span>
            <Video className="h-4 w-4 text-emerald-700" />
          </div>
          <div className="mt-3 text-3xl font-semibold tabular-nums text-emerald-700">{past.filter(i => i.status === 'COMPLETED').length}</div>
          <div className="mt-1 text-xs text-slate-400">ראיונות שנסגרו</div>
        </div>
      </div>

      {/* Pending Interviews */}
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">ראיונות עבודה שממתינים ({pending.length})</h2>
        {pending.length === 0 ? (
          <Card className="border border-slate-200 bg-white rounded-2xl shadow-none">
            <CardContent className="flex flex-col items-center justify-center text-center py-16">
              <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4 ring-1 ring-slate-200">
                <Calendar className="h-8 w-8 text-slate-400" />
              </div>
              <h3 className="text-base font-semibold text-slate-700 mb-1">אין ראיונות עבודה שממתינים כרגע</h3>
              <p className="text-sm text-slate-400 mb-5 max-w-xs">כל הראיונות שתתאם מכאן או ממסך סטטוס גיוס יופיעו כאן אוטומטית.</p>
              <Link href="/dashboard/interviews/new">
                <Button className="bg-teal-700 hover:bg-teal-800 text-white rounded-xl h-11 px-5">
                  <Plus className="me-2 h-4 w-4" />
                  תזמן ראיון ראשון
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3">
            {pending.map((interview, index) => {
              const typeKey = (interview.interviewType || 'PHONE') as keyof typeof interviewTypeIcons
              const Icon = interviewTypeIcons[typeKey] || Calendar
              const isToday = interview.interviewState === 'today'
              const isAwaiting = interview.interviewState === 'awaiting_result'
              const positionLine = [
                interview.positionTitle,
                interview.employerName ? `(${interview.employerName})` : null,
              ]
                .filter(Boolean)
                .join(' ')

              return (
                <Card
                  key={`${interview.candidateId}-${index}`}
                  className={`transition hover:-translate-y-0.5 border bg-white rounded-2xl shadow-none ${
                    isToday
                      ? 'border-violet-300 ring-1 ring-violet-500'
                      : isAwaiting
                        ? 'border-amber-200'
                        : 'border-slate-200'
                  }`}
                >
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div className="flex gap-4 flex-1 min-w-0">
                        <div className="flex items-center justify-center w-11 h-11 shrink-0 rounded-2xl bg-violet-50 ring-1 ring-violet-200">
                          <Icon className="h-5 w-5 text-violet-700" />
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1.5">
                            <Link
                              href={`/dashboard/candidates/${interview.candidateId}`}
                              className="text-base font-semibold text-slate-900 hover:text-teal-700"
                            >
                              {interview.candidateName}
                            </Link>
                            {isToday && (
                              <Badge className="bg-violet-700 border-0 text-white">היום</Badge>
                            )}
                            {isAwaiting && (
                              <Badge variant="outline" className="border-amber-200 text-amber-800 bg-amber-50">
                                ממתין לתוצאה
                              </Badge>
                            )}
                            {interview.interviewType && (
                              <Badge variant="outline" className="border-violet-200 text-violet-700 bg-violet-50">
                                {interviewTypeLabels[typeKey] || interview.interviewType}
                              </Badge>
                            )}
                          </div>

                          {positionLine && (
                            <p className="text-sm text-slate-600 mb-2">{positionLine}</p>
                          )}

                          <div className="flex flex-wrap gap-4 text-sm text-slate-500">
                            <div className="flex items-center gap-1.5">
                              <Calendar className="h-4 w-4" />
                              <span>
                                {new Date(interview.scheduledAt).toLocaleDateString('he-IL', {
                                  timeZone: 'Asia/Jerusalem',
                                  weekday: 'long',
                                  year: 'numeric',
                                  month: 'long',
                                  day: 'numeric',
                                })}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 tabular-nums">
                              <Clock className="h-4 w-4" />
                              <span>
                                {new Date(interview.scheduledAt).toLocaleTimeString('he-IL', {
                                  timeZone: 'Asia/Jerusalem',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {interview.duration && (
                                <span className="ms-1">({interview.duration} דקות)</span>
                              )}
                            </div>
                            {interview.phone && (
                              <div className="flex items-center gap-1.5">
                                <Phone className="h-4 w-4" />
                                <span dir="ltr">{interview.phone}</span>
                              </div>
                            )}
                          </div>

                          {interview.location && (
                            <div className="flex items-center gap-1.5 text-sm text-slate-500 mt-2">
                              <MapPin className="h-4 w-4" />
                              <span>{interview.location}</span>
                            </div>
                          )}

                          {interview.meetingUrl && (
                            <a
                              href={interview.meetingUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-sm text-teal-700 hover:underline mt-2 inline-block font-semibold"
                            >
                              קישור לפגישה
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {interview.interviewId && (
                          <Link href={`/dashboard/interviews/${interview.interviewId}`}>
                            <Button variant="outline" size="sm" className="border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl h-9">
                              פרטי ראיון
                            </Button>
                          </Link>
                        )}
                        <Link href={`/dashboard/candidates/${interview.candidateId}`}>
                          <Button variant="outline" size="sm" className="border-violet-200 text-violet-700 hover:bg-violet-50 rounded-xl h-9">
                            כרטיס מועמד
                          </Button>
                        </Link>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
      </div>

      {/* Past Interviews */}
      {past.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">ראיונות קודמים</h2>
          <div className="grid gap-3">
            {past.map((interview) => {
              const Icon = interviewTypeIcons[interview.type as keyof typeof interviewTypeIcons]

              return (
                <Card key={interview.id} className="border border-slate-200 bg-white rounded-2xl shadow-none">
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between">
                      <div className="flex gap-4 flex-1">
                        <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-slate-100 ring-1 ring-slate-200/50">
                          <Icon className="h-6 w-6 text-slate-500" />
                        </div>
                        
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <h3 className="text-lg font-semibold">{interview.candidate.name}</h3>
                            <Badge 
                              variant="outline"
                              className={statusColors[interview.status as keyof typeof statusColors]}
                            >
                              {statusLabels[interview.status as keyof typeof statusLabels]}
                            </Badge>
                            {interview.rating && (
                              <Badge variant="secondary">{interview.rating}/5</Badge>
                            )}
                          </div>
                          
                          <p className="text-sm text-muted-foreground mb-2">
                            {interview.position.title}
                          </p>
                          
                          <div className="text-sm text-muted-foreground">
                            {new Date(interview.scheduledAt).toLocaleDateString('he-IL', {
                              year: 'numeric',
                              month: 'long',
                              day: 'numeric'
                            })}
                          </div>
                        </div>
                      </div>

                      <Link href={`/dashboard/interviews/${interview.id}`}>
                        <Button variant="outline" size="sm" className="border-slate-200 text-slate-600 hover:bg-slate-50 hover:border-slate-300 rounded-xl">
                          צפה בפרטים
                        </Button>
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
