'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react'
import {
  ATTENDANCE_STATUSES,
  DEFAULT_BREAK_MINUTES,
  buildHoursReport,
  type HoursReport,
  type HoursReportDay,
} from '@/lib/attendance'

const HEBREW_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
]

const STATUS_LABELS: Record<string, string> = Object.fromEntries(
  ATTENDANCE_STATUSES.map((s) => [s.value, s.label]),
)

type HoursUser = {
  id: string
  name: string
  email: string
}

type RawAttendanceRecord = {
  id: string
  date: string
  clockIn: string | null
  clockOut: string | null
  breakMinutes: number
  status: string
  notes: string | null
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function currentHoursMonth(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function previousHoursMonth(d = new Date()): string {
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1)
  return `${prev.getFullYear()}-${pad(prev.getMonth() + 1)}`
}

function shiftHoursMonth(monthStr: string, delta: number): string {
  const [y, m] = monthStr.split('-').map(Number)
  if (!y || !m) return currentHoursMonth()
  const next = new Date(y, m - 1 + delta, 1)
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}`
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return ''
  return `${HEBREW_MONTHS[m - 1]} ${y}`
}

function weekdayLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return ''
  return ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][new Date(y, m - 1, d).getDay()]
}

function defaultDateForMonth(monthStr: string): string {
  const today = new Date()
  const currentMonth = currentHoursMonth(today)
  if (monthStr === currentMonth) {
    return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  }
  return `${monthStr}-01`
}

export function AdminHoursReportPanel({
  users,
  initialUserId = '',
  initialMonth,
  autoLoad = false,
}: {
  users: HoursUser[]
  initialUserId?: string
  initialMonth?: string
  autoLoad?: boolean
}) {
  const [userId, setUserId] = useState(initialUserId)
  const [month, setMonth] = useState(initialMonth || currentHoursMonth())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [user, setUser] = useState<HoursUser | null>(null)
  const [report, setReport] = useState<HoursReport | null>(null)
  const [notesByDate, setNotesByDate] = useState<Record<string, string>>({})

  // עריכת/הוספת משמרת לעובד הנבחר מתוך האדמין
  const [editingDate, setEditingDate] = useState<string | null>(null)
  const [savingShift, setSavingShift] = useState(false)
  const [shiftForm, setShiftForm] = useState({
    date: defaultDateForMonth(initialMonth || currentHoursMonth()),
    clockIn: '08:00',
    clockOut: '16:30',
    breakMinutes: String(DEFAULT_BREAK_MINUTES),
    status: 'PRESENT',
    notes: '',
  })

  const selectedUser = useMemo(
    () => users.find((u) => u.id === userId) || user,
    [users, userId, user],
  )

  const loadReport = useCallback(async (targetUserId: string, targetMonth: string) => {
    if (!targetUserId || !/^\d{4}-\d{2}$/.test(targetMonth)) {
      setError('יש לבחור עובד וחודש')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/attendance?month=${encodeURIComponent(targetMonth)}&userId=${encodeURIComponent(targetUserId)}`,
        { cache: 'no-store' },
      )
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'שגיאה בטעינת דוח שעות')
      }
      const data = await res.json()
      const rawList: RawAttendanceRecord[] = Array.isArray(data.attendances) ? data.attendances : []
      const nextNotes: Record<string, string> = {}
      for (const item of rawList) {
        const dateKey = new Date(item.date).toISOString().slice(0, 10)
        if (item.notes) nextNotes[dateKey] = item.notes
      }
      setNotesByDate(nextNotes)
      setUser(data.user || null)
      setReport(buildHoursReport(rawList))
    } catch (e: any) {
      setReport(null)
      setError(e.message || 'שגיאה בטעינת דוח שעות')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (initialUserId) setUserId(initialUserId)
    if (initialMonth) setMonth(initialMonth)
  }, [initialUserId, initialMonth])

  // בחירה אוטומטית של העובד הראשון אם לא נבחר עובד מה-URL
  useEffect(() => {
    if (!userId && users.length > 0) {
      setUserId(users[0].id)
    }
  }, [users, userId])

  // טעינה אוטומטית בכל שינוי עובד או חודש
  useEffect(() => {
    if (userId && /^\d{4}-\d{2}$/.test(month)) {
      void loadReport(userId, month)
    }
  }, [userId, month, autoLoad, loadReport])

  const openEditForDay = (day: HoursReportDay) => {
    setEditingDate(day.date)
    setShiftForm({
      date: day.date,
      clockIn: day.clockIn || '',
      clockOut: day.clockOut || '',
      breakMinutes: String(day.breakMinutes ?? DEFAULT_BREAK_MINUTES),
      status: day.status || 'PRESENT',
      notes: notesByDate[day.date] || '',
    })
  }

  const openNewShift = () => {
    const defaultDate = defaultDateForMonth(month)
    setEditingDate('__new__')
    setShiftForm({
      date: defaultDate,
      clockIn: '08:00',
      clockOut: '16:30',
      breakMinutes: String(DEFAULT_BREAK_MINUTES),
      status: 'PRESENT',
      notes: '',
    })
  }

  const handleSaveShift = async () => {
    if (!userId || !/^\d{4}-\d{2}-\d{2}$/.test(shiftForm.date)) {
      setError('יש לבחור עובד ותאריך תקין')
      return
    }
    setSavingShift(true)
    setError(null)
    try {
      const res = await fetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          date: shiftForm.date,
          clockIn: shiftForm.clockIn || null,
          clockOut: shiftForm.clockOut || null,
          breakMinutes: Math.max(0, parseInt(shiftForm.breakMinutes, 10) || 0),
          status: shiftForm.status,
          notes: shiftForm.notes.trim(),
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'שגיאה בשמירת רישום הנוכחות')
      }
      const savedMonth = shiftForm.date.slice(0, 7)
      setEditingDate(null)
      if (savedMonth !== month) {
        setMonth(savedMonth)
      } else {
        await loadReport(userId, month)
      }
    } catch (e: any) {
      setError(e.message || 'שגיאה בשמירת רישום הנוכחות')
    } finally {
      setSavingShift(false)
    }
  }

  const currentMonthStr = currentHoursMonth()
  const prevMonthStr = previousHoursMonth()

  return (
    <div id="admin-hours-report" className="space-y-6">
      <style>{`
        @media print {
          nav, aside, header, .no-print { display: none !important; }
          body { background: white !important; }
          .print-sheet { box-shadow: none !important; border: none !important; }
        }
      `}</style>

      <div className="no-print bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center">
              <Clock className="h-5 w-5 text-teal-700" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">שעון נוכחות ודוח שעות — אדמין</h1>
              <p className="text-xs text-slate-500">צפייה, עדכון משמרות והדפסת דוח שעות חודשי לכל עובד במערכת</p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={openNewShift}
              disabled={!userId}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 text-sm font-semibold transition-colors"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              הוספת / עדכון יום
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!report}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 text-sm font-semibold transition-colors"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              הדפס דוח
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-5">
            <select
              aria-label="בחירת עובד"
              value={userId}
              onChange={(e) => {
                setEditingDate(null)
                setUserId(e.target.value)
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="">בחרו עובד...</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMonth((m) => shiftHoursMonth(m, -1))}
              aria-label="חודש קודם"
              title="חודש קודם"
              className="h-10 w-10 shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 transition-colors"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <input
              type="month"
              aria-label="בחירת חודש"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <button
              type="button"
              onClick={() => setMonth((m) => shiftHoursMonth(m, 1))}
              aria-label="חודש הבא"
              title="חודש הבא"
              className="h-10 w-10 shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 transition-colors"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="md:col-span-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMonth(currentMonthStr)}
              className={`flex-1 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                month === currentMonthStr
                  ? 'border-teal-600 bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              החודש הנוכחי
            </button>
            <button
              type="button"
              onClick={() => setMonth(prevMonthStr)}
              className={`flex-1 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                month === prevMonthStr
                  ? 'border-teal-600 bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              חודש קודם
            </button>
            <button
              type="button"
              onClick={() => loadReport(userId, month)}
              disabled={loading || !userId || !month}
              aria-label="רענון דוח נוכחות"
              title="רענן"
              className="h-10 w-10 shrink-0 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 flex items-center justify-center transition-colors"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>
        </div>

        {editingDate && (
          <div className="rounded-xl border border-teal-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                <Calendar className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>
                  {editingDate === '__new__' ? 'הוספת / עדכון יום נוכחות' : `עריכת משמרת — ${shiftForm.date.split('-').reverse().join('/')}`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingDate(null)}
                aria-label="סגירת טופס עריכה"
                className="h-8 w-8 rounded-lg hover:bg-slate-200/70 flex items-center justify-center text-slate-500"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">תאריך</label>
                <input
                  type="date"
                  value={shiftForm.date}
                  disabled={editingDate !== '__new__'}
                  onChange={(e) => setShiftForm((f) => ({ ...f, date: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm tabular-nums disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">שעת כניסה</label>
                <input
                  type="time"
                  value={shiftForm.clockIn}
                  onChange={(e) => setShiftForm((f) => ({ ...f, clockIn: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">שעת יציאה</label>
                <input
                  type="time"
                  value={shiftForm.clockOut}
                  onChange={(e) => setShiftForm((f) => ({ ...f, clockOut: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">הפסקה (דק׳)</label>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={shiftForm.breakMinutes}
                  onChange={(e) => setShiftForm((f) => ({ ...f, breakMinutes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">סטטוס</label>
                <select
                  value={shiftForm.status}
                  onChange={(e) => setShiftForm((f) => ({ ...f, status: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm"
                >
                  {ATTENDANCE_STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">הערה</label>
                <input
                  type="text"
                  value={shiftForm.notes}
                  onChange={(e) => setShiftForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="הערה אופציונלית..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingDate(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 text-xs font-semibold"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={handleSaveShift}
                disabled={savingShift}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 text-xs font-semibold"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                {savingShift ? 'שומר...' : 'שמור משמרת'}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm">
            {error}
          </div>
        )}
      </div>

      {loading && !report && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-10 flex items-center justify-center gap-3 text-slate-500 text-sm">
          <RefreshCw className="h-5 w-5 animate-spin text-teal-700" aria-hidden="true" />
          <span>טוען נתוני נוכחות...</span>
        </div>
      )}

      {report && selectedUser && (
        <div className="print-sheet bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <div className="text-xs text-slate-500">TWENTY2CRM · דוח שעות ונוכחות עובד</div>
              <h2 className="text-2xl font-bold text-slate-900 mt-1">{selectedUser.name}</h2>
              <div className="text-sm text-slate-500" dir="ltr">{selectedUser.email}</div>
            </div>
            <div className="text-end">
              <div className="text-lg font-bold text-slate-900">{monthLabel(month)}</div>
              <div className="text-xs text-slate-500 tabular-nums">
                הופק ב-{new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl bg-teal-50 border border-teal-100 p-3.5">
              <div className="text-xs font-semibold text-teal-800">סה״כ שעות נטו</div>
              <div className="text-2xl font-bold text-teal-950 font-mono tabular-nums mt-0.5">{report.totalNetHours}</div>
            </div>
            <div className="rounded-xl bg-blue-50 border border-blue-100 p-3.5">
              <div className="text-xs font-semibold text-blue-800">ימי עבודה</div>
              <div className="text-2xl font-bold text-blue-950 tabular-nums mt-0.5">{report.daysWorked}</div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3.5">
              <div className="text-xs font-semibold text-slate-600">רישומים בחודש</div>
              <div className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">{report.days.length}</div>
            </div>
            <div className="rounded-xl bg-amber-50 border border-amber-100 p-3.5">
              <div className="text-xs font-semibold text-amber-800">משמרות פתוחות</div>
              <div className="text-2xl font-bold text-amber-950 tabular-nums mt-0.5">{report.openShifts}</div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 border-y border-slate-200">
                  <th className="text-start px-3 py-2.5 font-semibold text-slate-700">תאריך</th>
                  <th className="text-start px-3 py-2.5 font-semibold text-slate-700">יום</th>
                  <th className="text-start px-3 py-2.5 font-semibold text-slate-700">כניסה</th>
                  <th className="text-start px-3 py-2.5 font-semibold text-slate-700">יציאה</th>
                  <th className="text-start px-3 py-2.5 font-semibold text-slate-700">הפסקה</th>
                  <th className="text-start px-3 py-2.5 font-semibold text-slate-700">נטו</th>
                  <th className="text-start px-3 py-2.5 font-semibold text-slate-700">סטטוס / הערה</th>
                  <th className="no-print text-end px-3 py-2.5 font-semibold text-slate-700">פעולות</th>
                </tr>
              </thead>
              <tbody>
                {report.days.map((day) => (
                  <tr key={day.date} className="border-b border-slate-100 hover:bg-slate-50/60 transition-colors">
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-800" dir="ltr">
                      {day.date.split('-').reverse().join('/')}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{weekdayLabel(day.date)}</td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-800" dir="ltr">{day.clockIn || '—'}</td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-800" dir="ltr">{day.clockOut || '—'}</td>
                    <td className="px-3 py-2.5 tabular-nums text-slate-700">{day.breakMinutes} דק׳</td>
                    <td className="px-3 py-2.5 font-mono tabular-nums font-semibold text-slate-900" dir="ltr">{day.netHours}</td>
                    <td className="px-3 py-2.5 text-slate-700">
                      <span>{STATUS_LABELS[day.status] || day.status}</span>
                      {day.isOpen && (
                        <span className="ms-1.5 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                          משמרת פתוחה
                        </span>
                      )}
                      {notesByDate[day.date] && (
                        <span className="ms-2 text-xs text-slate-500">· {notesByDate[day.date]}</span>
                      )}
                    </td>
                    <td className="no-print px-3 py-2.5 text-end">
                      <button
                        type="button"
                        onClick={() => openEditForDay(day)}
                        aria-label={`עריכת משמרת לתאריך ${day.date}`}
                        title="עריכת משמרת"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-600 hover:text-teal-800 hover:bg-teal-50 transition-colors"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        ערוך
                      </button>
                    </td>
                  </tr>
                ))}
                {report.days.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-10 text-center">
                      <div className="flex flex-col items-center gap-2 text-slate-500">
                        <Clock className="h-6 w-6 text-slate-400" aria-hidden="true" />
                        <p className="text-sm">אין רישומי נוכחות לעובד זה בחודש {monthLabel(month)}.</p>
                        <button
                          type="button"
                          onClick={openNewShift}
                          className="no-print mt-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-50 text-teal-800 hover:bg-teal-100 text-xs font-semibold transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          הוסף רישום נוכחות ראשון
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold text-slate-900">
                  <td className="px-3 py-3" colSpan={5}>סה״כ</td>
                  <td className="px-3 py-3 font-mono tabular-nums" dir="ltr">{report.totalNetHours}</td>
                  <td className="px-3 py-3">{report.daysWorked} ימי עבודה</td>
                  <td className="no-print px-3 py-3" />
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="grid grid-cols-2 gap-8 pt-10 text-sm text-slate-600">
            <div>
              <div className="border-t border-slate-400 w-48 mb-2" />
              חתימת עובד
            </div>
            <div>
              <div className="border-t border-slate-400 w-48 mb-2" />
              חתימת מנהל
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
