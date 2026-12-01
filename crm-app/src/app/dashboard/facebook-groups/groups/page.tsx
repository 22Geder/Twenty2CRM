"use client"

import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { Loader2, MapPin, Check, X, Search, Briefcase, Sparkles, Image as ImageIcon } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

type Group = {
  id: string
  facebookGroupId: string
  name: string
  url: string
  memberCount: number | null
  imageUrl: string | null
  city: string | null
  cityManuallySet: boolean
  isJobRelated: boolean
  active: boolean
  lastSyncedAt: string
}

export default function FacebookGroupsListPage() {
  const searchParams = useSearchParams()
  const [groups, setGroups] = useState<Group[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "")
  const [jobRelatedOnly, setJobRelatedOnly] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingCity, setEditingCity] = useState("")
  const [saving, setSaving] = useState(false)
  const [generatingTemplates, setGeneratingTemplates] = useState(false)
  const [templatesMessage, setTemplatesMessage] = useState<string | null>(null)

  const load = () => {
    setLoading(true)
    fetch("/api/facebook/groups?activeOnly=false", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setGroups(d.groups || []))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const startEdit = (group: Group) => {
    setEditingId(group.id)
    setEditingCity(group.city || "")
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditingCity("")
  }

  const saveCity = async (id: string) => {
    setSaving(true)
    try {
      const response = await fetch(`/api/facebook/groups/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city: editingCity.trim() }),
      })
      if (response.ok) {
        const { group } = await response.json()
        setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, city: group.city, cityManuallySet: group.cityManuallySet } : g)))
        cancelEdit()
      }
    } finally {
      setSaving(false)
    }
  }

  const jobRelatedGroups = useMemo(() => groups.filter((g) => g.isJobRelated), [groups])
  const taggedJobRelatedCount = useMemo(() => jobRelatedGroups.filter((g) => g.city).length, [jobRelatedGroups])

  const generateCityTemplates = async () => {
    setGeneratingTemplates(true)
    setTemplatesMessage(null)
    try {
      const response = await fetch("/api/facebook/group-templates/auto-generate-by-city", { method: "POST" })
      const data = await response.json()
      if (!response.ok) {
        setTemplatesMessage(data.error || "יצירת התבניות נכשלה")
        return
      }
      const cityCount = data.templates?.length ?? 0
      setTemplatesMessage(cityCount > 0 ? `הוכנו ${cityCount} תבניות קבוצות מוכנות - אחת לכל עיר, במסך "תבניות"` : "לא נמצאו קבוצות דרושים מתויגות לעיר - סנכרן ותייג קבוצות קודם")
    } catch {
      setTemplatesMessage("יצירת התבניות נכשלה")
    } finally {
      setGeneratingTemplates(false)
    }
  }

  // ספירה מדויקת לפי עיר - רק בין קבוצות דרושים, מחושבת מחדש בכל טעינה (לא נשמרת/מיושנת) כדי לשקף תמיד את המצב העדכני.
  const cityBreakdown = useMemo(() => {
    const counts = new Map<string, number>()
    for (const group of jobRelatedGroups) {
      if (!group.city) continue
      counts.set(group.city, (counts.get(group.city) || 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [jobRelatedGroups])

  const filtered = groups.filter((g) => g.name.includes(search) && (!jobRelatedOnly || g.isJobRelated))

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> טוען קבוצות...</div>
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>תיוג עיר לקבוצות</CardTitle>
          <CardDescription>
            העיר וסיווג &quot;קבוצת דרושים&quot; מזוהים אוטומטית משם הקבוצה בכל סנכרון (מתעדכן תמיד - לא נשמר כ&quot;תקוע&quot;).
            כשיוצרים פוסט ממשרה קיימת, המערכת בוחרת אוטומטית רק קבוצות דרושים שתויגו לעיר של המשרה - ועדיין ניתן לערוך
            את הבחירה לפני הפרסום. תיקון עיר ידני כאן נשמר ולא יידרס בסנכרון הבא; ניקוי התיקון (מחיקה) מחזיר לזיהוי אוטומטי.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Badge variant="secondary">{groups.length} קבוצות סה&quot;כ</Badge>
              <Badge variant={jobRelatedGroups.length > 0 ? "default" : "secondary"} className="gap-1">
                <Briefcase className="h-3 w-3" /> {jobRelatedGroups.length} קבוצות דרושים
              </Badge>
              <Badge variant={taggedJobRelatedCount > 0 ? "default" : "secondary"}>{taggedJobRelatedCount} מתוכן מתויגות לעיר</Badge>
            </div>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={generateCityTemplates} disabled={generatingTemplates}>
              {generatingTemplates ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              הכן תבניות קבוצות לפי עיר
            </Button>
          </div>
          {templatesMessage && <p className="text-xs text-[var(--text-muted)]">{templatesMessage}</p>}
          {cityBreakdown.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
              {cityBreakdown.map(([city, count]) => (
                <span key={city} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-[var(--text-body)]">
                  {city} <span className="font-semibold">{count}</span>
                </span>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input className="pr-9" placeholder="חיפוש קבוצה..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--text-body)]">
          <input type="checkbox" checked={jobRelatedOnly} onChange={(e) => setJobRelatedOnly(e.target.checked)} />
          הצג רק קבוצות דרושים
        </label>
      </div>

      <div className="space-y-2">
        {filtered.length === 0 && (
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">אין קבוצות - יש לסנכרן בעמוד הסקירה</p>
        )}
        {filtered.map((group) => (
          <Card key={group.id}>
            <CardContent className="flex items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {group.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- תמונות מ-CDN חיצוני של פייסבוק, לא קובץ מקומי
                  <img src={group.imageUrl} alt="" className="h-10 w-10 shrink-0 rounded-xl object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100">
                    <ImageIcon className="h-4 w-4 text-[var(--text-muted)]" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-medium text-[var(--text-strong)]">{group.name}</p>
                    {group.isJobRelated && (
                      <Badge variant="outline" className="shrink-0 gap-1 text-xs">
                        <Briefcase className="h-3 w-3" /> דרושים
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">
                    {group.memberCount ? `${group.memberCount.toLocaleString("he-IL")} חברים` : ""}
                    {!group.active && <span className="mr-2 text-amber-600">לא פעילה</span>}
                  </p>
                </div>
              </div>

              {editingId === group.id ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    autoFocus
                    className="h-8 w-40"
                    placeholder="שם עיר..."
                    value={editingCity}
                    onChange={(e) => setEditingCity(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && saveCity(group.id)}
                  />
                  <Button size="sm" variant="outline" className="h-8 w-8 p-0" onClick={() => saveCity(group.id)} disabled={saving}>
                    <Check className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={cancelEdit} disabled={saving}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ) : (
                <button
                  onClick={() => startEdit(group)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm hover:bg-slate-50",
                    group.cityManuallySet ? "border-[var(--t22-teal)]" : "border-slate-200"
                  )}
                  title={group.cityManuallySet ? "תויג ידנית" : "זוהה אוטומטית"}
                >
                  <MapPin className="h-3.5 w-3.5 text-[var(--t22-teal)]" />
                  {group.city || <span className="text-[var(--text-muted)]">הוסף עיר</span>}
                </button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
