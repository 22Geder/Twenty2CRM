"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Users,
  Send,
  ShieldAlert,
  RefreshCw,
  Search,
  Briefcase,
  MapPin,
  Clock,
  Plus,
  CalendarClock,
  ScrollText,
  LayoutGrid,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type Status = {
  connected: boolean
  status?: string
  isPublishing?: boolean
  publishesToday?: number
  dailyLimit?: number
  remainingToday?: number
  stoppedUntil?: string | null
  lastSyncedGroupsAt?: string | null
  connectedByName?: string | null
}

type Group = { id: string; city: string | null; isJobRelated: boolean }

function formatRelativeSyncTime(iso: string | null | undefined): string {
  if (!iso) return "מעולם לא סונכרן"
  const diffMs = Date.now() - new Date(iso).getTime()
  const minutes = Math.round(diffMs / 60000)
  if (minutes < 1) return "סונכרן הרגע"
  if (minutes < 60) return `סונכרן לפני ${minutes} דקות`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `סונכרן לפני ${hours} שעות`
  const days = Math.round(hours / 24)
  return `סונכרן לפני ${days} ימים`
}

// אריח סטטיסטיקה גדול - אחיד לכל הדשבורד, בהשראת "ריבועי סטטיסטיקה" (ראה apple-design-crm: card אחד, accent אחד)
function StatTile({
  icon: Icon,
  accent,
  label,
  value,
  sub,
  action,
}: {
  icon: React.ElementType
  accent: string
  label: string
  value: React.ReactNode
  sub?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <Card className="rounded-2xl">
      <CardContent className="flex h-full flex-col justify-between gap-4 p-6">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-[var(--text-muted)]">{label}</span>
          <div className={cn("flex h-9 w-9 items-center justify-center rounded-xl", accent)}>
            <Icon className="h-5 w-5" />
          </div>
        </div>
        <div>
          <p className="text-3xl font-semibold tabular-nums text-[var(--text-strong)]">{value}</p>
          {sub && <p className="mt-1 text-xs text-[var(--text-muted)]">{sub}</p>}
        </div>
        {action}
      </CardContent>
    </Card>
  )
}

export default function FacebookGroupsOverviewPage() {
  const router = useRouter()
  const [status, setStatus] = useState<Status | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState<string | null>(null)
  const [quickSearch, setQuickSearch] = useState("")

  const load = () => {
    setLoading(true)
    Promise.all([
      fetch("/api/facebook/status", { cache: "no-store" }).then((r) => r.json()),
      fetch("/api/facebook/groups?activeOnly=false", { cache: "no-store" }).then((r) => r.json()),
    ])
      .then(([statusData, groupsData]) => {
        setStatus(statusData)
        setGroups(groupsData.groups || [])
      })
      .catch(() => setStatus({ connected: false }))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const syncGroups = async () => {
    setSyncing(true)
    setSyncMessage(null)
    try {
      const response = await fetch("/api/facebook/groups/sync", { method: "POST" })
      const data = await response.json()
      if (!response.ok) {
        setSyncMessage(data.error || "הסנכרון נכשל")
      } else {
        setSyncMessage(`סונכרנו ${data.syncedCount} קבוצות`)
        load()
      }
    } catch {
      setSyncMessage("הסנכרון נכשל")
    } finally {
      setSyncing(false)
    }
  }

  const submitQuickSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const query = quickSearch.trim()
    router.push(query ? `/dashboard/facebook-groups/groups?q=${encodeURIComponent(query)}` : "/dashboard/facebook-groups/groups")
  }

  const jobRelatedCount = useMemo(() => groups.filter((g) => g.isJobRelated).length, [groups])
  const citiesTaggedCount = useMemo(() => new Set(groups.filter((g) => g.isJobRelated && g.city).map((g) => g.city)).size, [groups])

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin" /> טוען נתונים...
      </div>
    )
  }

  if (!status?.connected) {
    return (
      <Card className="mt-4 rounded-2xl">
        <CardContent className="flex flex-col items-center gap-4 py-12 text-center">
          <AlertTriangle className="h-10 w-10 text-amber-500" />
          <div>
            <p className="text-lg font-semibold text-[var(--text-strong)]">אין חשבון פייסבוק מחובר</p>
            <p className="mt-1 text-sm text-[var(--text-muted)]">חבר חשבון כדי להתחיל לפרסם בקבוצות</p>
          </div>
          <Button asChild>
            <Link href="/dashboard/facebook-groups/connect">חיבור חשבון עכשיו</Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  const blocked = status.status === "SUSPECTED_BLOCKED"

  return (
    <div className="space-y-6">
      {blocked && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <ShieldAlert className="h-5 w-5 shrink-0" />
          זוהה חשד לחסימת חשבון. כל התזמונים הושבתו אוטומטית. יש להתחבר מחדש לאחר בדיקת החשבון בפייסבוק.
        </div>
      )}

      {/* חיפוש קבוצות - תמיד נגיש, מכל מקום בדשבורד */}
      <form onSubmit={submitQuickSearch} className="relative">
        <Search className="pointer-events-none absolute start-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
        <Input
          value={quickSearch}
          onChange={(e) => setQuickSearch(e.target.value)}
          placeholder="חיפוש קבוצה לפי שם או עיר..."
          className="h-12 rounded-2xl ps-11 pe-3 text-base"
        />
      </form>

      {/* ריבועי סטטיסטיקה גדולים - מצב בכל רגע נתון, כולל סנכרון תמיד-נגיש */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          icon={blocked ? ShieldAlert : CheckCircle2}
          accent={blocked ? "bg-rose-100 text-rose-600" : "bg-emerald-100 text-emerald-600"}
          label="סטטוס חיבור"
          value={blocked ? "חשוד כחסום" : "מחובר"}
          sub={status.connectedByName ? `על ידי ${status.connectedByName}` : undefined}
        />

        <StatTile
          icon={Users}
          accent="bg-[var(--t22-teal)]/10 text-[var(--t22-teal)]"
          label="קבוצות סה״כ"
          value={groups.length}
          sub={
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" /> {formatRelativeSyncTime(status.lastSyncedGroupsAt)}
            </span>
          }
          action={
            <Button variant="outline" size="sm" className="w-full gap-1.5" onClick={syncGroups} disabled={syncing}>
              {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              סנכרן עכשיו
            </Button>
          }
        />

        <StatTile
          icon={Briefcase}
          accent="bg-sky-100 text-sky-600"
          label="קבוצות דרושים"
          value={jobRelatedCount}
          sub={`${citiesTaggedCount} ערים מתויגות`}
          action={
            <Button asChild variant="outline" size="sm" className="w-full gap-1.5">
              <Link href="/dashboard/facebook-groups/groups"><MapPin className="h-3.5 w-3.5" /> ניהול תיוג עיר</Link>
            </Button>
          }
        />

        <StatTile
          icon={Send}
          accent="bg-amber-100 text-amber-600"
          label="פרסומים היום"
          value={
            <>
              {status.publishesToday ?? 0}
              <span className="text-base font-normal text-[var(--text-muted)]"> / {status.dailyLimit ?? 12}</span>
            </>
          }
          sub={status.stoppedUntil ? `בעצירה עד ${new Date(status.stoppedUntil).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}` : `${status.remainingToday ?? 0} נותרו היום`}
        />
      </div>

      {syncMessage && <p className="text-sm text-[var(--text-muted)]">{syncMessage}</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link href="/dashboard/facebook-groups/board" className="group">
          <Card className="h-full rounded-2xl border-[var(--t22-teal)]/40 transition-colors duration-150 group-hover:border-[var(--t22-teal)]">
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--t22-teal)] text-white">
                <LayoutGrid className="h-5 w-5" />
              </div>
              <div>
                <p className="font-semibold text-[var(--text-strong)]">לוח פרסום</p>
                <p className="text-xs text-[var(--text-muted)]">כל המשרות מוכנות לפי מעסיק ועיר</p>
              </div>
            </CardContent>
          </Card>
        </Link>
        <Link href="/dashboard/facebook-groups/posts/new" className="group">
          <Card className="h-full rounded-2xl transition-colors duration-150 group-hover:border-[var(--t22-teal)]">
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--t22-teal)]/10 text-[var(--t22-teal)]">
                <Plus className="h-5 w-5" />
              </div>
              <div>
                <p className="font-semibold text-[var(--text-strong)]">פוסט חופשי</p>
                <p className="text-xs text-[var(--text-muted)]">טקסט חופשי ובחירת קבוצות ידנית</p>
              </div>
            </CardContent>
          </Card>
        </Link>
        <Link href="/dashboard/facebook-groups/schedules" className="group">
          <Card className="h-full rounded-2xl transition-colors duration-150 group-hover:border-[var(--t22-teal)]">
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[var(--text-body)]">
                <CalendarClock className="h-5 w-5" />
              </div>
              <div>
                <p className="font-semibold text-[var(--text-strong)]">תזמונים פעילים</p>
                <p className="text-xs text-[var(--text-muted)]">ניהול פרסום חוזר</p>
              </div>
            </CardContent>
          </Card>
        </Link>
        <Link href="/dashboard/facebook-groups/logs" className="group">
          <Card className="h-full rounded-2xl transition-colors duration-150 group-hover:border-[var(--t22-teal)]">
            <CardContent className="flex items-center gap-3 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[var(--text-body)]">
                <ScrollText className="h-5 w-5" />
              </div>
              <div>
                <p className="font-semibold text-[var(--text-strong)]">לוג פרסום</p>
                <p className="text-xs text-[var(--text-muted)]">מה פורסם ומתי</p>
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>
    </div>
  )
}
