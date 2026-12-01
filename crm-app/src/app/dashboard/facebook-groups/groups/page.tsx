"use client"

import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { Loader2, MapPin, Check, X, Search, Briefcase, Sparkles, Users, Tags, Building2, ChevronDown, ExternalLink } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { categoryLabel } from "@/lib/facebook-group-category"
import { StatTile, Segmented, GroupAvatar, CategoryBadge, EmptyState, PageIntro } from "@/components/facebook/facebook-ui"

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
  category: string | null
  active: boolean
  lastSyncedAt: string
}

type ViewMode = "city" | "category" | "all"
type Scope = "job" | "everything"

const UNTAGGED_CITY = "ללא עיר (ארצי/אזורי)"

export default function FacebookGroupsListPage() {
  const searchParams = useSearchParams()
  const [groups, setGroups] = useState<Group[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "")
  const [view, setView] = useState<ViewMode>("city")
  const [scope, setScope] = useState<Scope>("job")
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})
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

  const refreshAutoTemplates = async () => {
    setGeneratingTemplates(true)
    setTemplatesMessage(null)
    try {
      const response = await fetch("/api/facebook/group-templates/auto-generate-by-city", { method: "POST" })
      const data = await response.json()
      if (!response.ok) {
        setTemplatesMessage(data.error || "רענון התבניות נכשל")
        return
      }
      const count = data.templates?.length ?? 0
      setTemplatesMessage(count > 0 ? `עודכנו ${count} תבניות מוכנות (לפי עיר, לפי תחום, והכל) - זמינות במסך "תבניות" וב"פוסט חדש"` : "לא נמצאו קבוצות דרושים - סנכרן קודם")
    } catch {
      setTemplatesMessage("רענון התבניות נכשל")
    } finally {
      setGeneratingTemplates(false)
    }
  }

  const jobRelatedGroups = useMemo(() => groups.filter((g) => g.isJobRelated), [groups])
  const taggedJobRelatedCount = useMemo(() => jobRelatedGroups.filter((g) => g.city).length, [jobRelatedGroups])
  const citiesCount = useMemo(() => new Set(jobRelatedGroups.filter((g) => g.city).map((g) => g.city)).size, [jobRelatedGroups])
  const categoriesCount = useMemo(() => new Set(jobRelatedGroups.map((g) => g.category ?? "GENERAL")).size, [jobRelatedGroups])

  // כל המספרים על המסך נגזרים מאותו סט מסונן - הכותרת, האריחים והרשימה תמיד מסכימים.
  const scoped = useMemo(() => (scope === "job" ? jobRelatedGroups : groups), [scope, jobRelatedGroups, groups])
  const filtered = useMemo(() => {
    const q = search.trim()
    if (!q) return scoped
    return scoped.filter((g) => g.name.includes(q) || (g.city ?? "").includes(q) || categoryLabel(g.category).includes(q))
  }, [scoped, search])

  const sections = useMemo(() => {
    if (view === "all") return [{ key: "all", title: "כל הקבוצות", groups: filtered }]
    const map = new Map<string, Group[]>()
    for (const g of filtered) {
      const key = view === "city" ? (g.city ?? UNTAGGED_CITY) : (g.category ?? "GENERAL")
      map.set(key, [...(map.get(key) ?? []), g])
    }
    return [...map.entries()]
      .sort((a, b) => {
        if (view === "city" && a[0] === UNTAGGED_CITY) return 1
        if (view === "city" && b[0] === UNTAGGED_CITY) return -1
        return b[1].length - a[1].length
      })
      .map(([key, list]) => ({ key, title: view === "city" ? key : categoryLabel(key), groups: list }))
  }, [filtered, view])

  const isOpen = (key: string, index: number) => openSections[key] ?? (view === "all" || index < 3 || search.trim().length > 0)
  const toggleSection = (key: string, index: number) => setOpenSections((prev) => ({ ...prev, [key]: !isOpen(key, index) }))

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> טוען קבוצות...</div>
  }

  return (
    <div className="space-y-6">
      <PageIntro
        title="קבוצות"
        description="כל קבוצה מסווגת אוטומטית לעיר ולתחום עיסוק בכל סנכרון. תיקון עיר ידני נשמר ולא נדרס."
        actions={
          <Button size="sm" variant="outline" className="gap-1.5" onClick={refreshAutoTemplates} disabled={generatingTemplates}>
            {generatingTemplates ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            רענן תבניות מוכנות
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={Users} accent="bg-[var(--t22-teal)]/10 text-[var(--t22-teal)]" label="קבוצות סה״כ" value={groups.length} sub={`${groups.filter((g) => !g.active).length} לא פעילות`} selected={scope === "everything"} onClick={() => setScope("everything")} />
        <StatTile icon={Briefcase} accent="bg-sky-100 text-sky-600" label="קבוצות דרושים" value={jobRelatedGroups.length} sub="רק אלו נבחרות אוטומטית לפרסום" selected={scope === "job"} onClick={() => setScope("job")} />
        <StatTile icon={Building2} accent="bg-emerald-100 text-emerald-600" label="ערים" value={citiesCount} sub={`${taggedJobRelatedCount} קבוצות דרושים מתויגות לעיר`} selected={view === "city"} onClick={() => setView("city")} />
        <StatTile icon={Tags} accent="bg-amber-100 text-amber-600" label="תחומי עיסוק" value={categoriesCount} sub="מכירות, נהגים, לוגיסטיקה, סיעוד..." selected={view === "category"} onClick={() => setView("category")} />
      </div>

      {templatesMessage && <p className="text-sm text-[var(--text-muted)]">{templatesMessage}</p>}

      <Card className="rounded-2xl">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: "city", label: <span className="flex items-center gap-1.5"><MapPin className="h-4 w-4" /> לפי עיר</span> },
                { value: "category", label: <span className="flex items-center gap-1.5"><Tags className="h-4 w-4" /> לפי תחום</span> },
                { value: "all", label: "רשימה" },
              ]}
            />
            <div className="relative w-full sm:w-80">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <Input className="h-10 rounded-xl ps-9 pe-3" placeholder="חיפוש לפי שם, עיר או תחום..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            מציג {filtered.length} {scope === "job" ? "קבוצות דרושים" : "קבוצות"}{search.trim() ? ` התואמות "${search.trim()}"` : ""} · {sections.length} {view === "city" ? "ערים" : view === "category" ? "תחומים" : "רשימה"}
          </p>
        </CardContent>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState icon={Users} title={groups.length === 0 ? "אין קבוצות עדיין" : "אין קבוצות התואמות לחיפוש"} description={groups.length === 0 ? "סנכרן את הקבוצות מעמוד הסקירה כדי להתחיל" : "נסה מילת חיפוש אחרת או עבור ל״כל הקבוצות״"} actionHref={groups.length === 0 ? "/dashboard/facebook-groups" : undefined} actionLabel="לעמוד הסקירה" />
      ) : (
        <div className="space-y-3">
          {sections.map((section, index) => {
            const open = isOpen(section.key, index)
            return (
              <Card key={section.key} className="rounded-2xl">
                <button
                  type="button"
                  onClick={() => toggleSection(section.key, index)}
                  className="flex w-full items-center justify-between gap-3 px-5 py-4 text-start"
                  aria-expanded={open}
                >
                  <div className="flex items-center gap-3">
                    <div className={cn("flex h-9 w-9 items-center justify-center rounded-xl", view === "category" ? "bg-amber-100 text-amber-600" : "bg-emerald-100 text-emerald-600")}>
                      {view === "category" ? <Tags className="h-5 w-5" /> : view === "city" ? <MapPin className="h-5 w-5" /> : <Users className="h-5 w-5" />}
                    </div>
                    <div>
                      <p className="font-semibold text-[var(--text-strong)]">{section.title}</p>
                      <p className="text-xs text-[var(--text-muted)]">{section.groups.length} קבוצות · {section.groups.reduce((s, g) => s + (g.memberCount ?? 0), 0).toLocaleString("he-IL")} חברים</p>
                    </div>
                  </div>
                  {view !== "all" && <ChevronDown className={cn("h-5 w-5 text-[var(--text-muted)] transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} />}
                </button>

                {open && (
                  <CardContent className="space-y-1 border-t border-slate-100 p-2 sm:p-3">
                    {section.groups.map((group) => (
                      <div key={group.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-2.5 transition-colors duration-150 hover:bg-slate-50">
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <GroupAvatar name={group.name} imageUrl={group.imageUrl} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <a href={group.url} target="_blank" rel="noopener noreferrer" className="truncate font-medium text-[var(--text-strong)] hover:underline">{group.name}</a>
                              {group.isJobRelated && scope === "everything" && <Badge variant="outline" className="h-6 gap-1 text-xs"><Briefcase className="h-3 w-3" /> דרושים</Badge>}
                              {view !== "category" && group.isJobRelated && <CategoryBadge category={group.category} />}
                              {!group.active && <Badge variant="secondary" className="h-6 text-xs text-amber-700">לא פעילה</Badge>}
                            </div>
                            <p className="text-xs text-[var(--text-muted)]">
                              {group.memberCount ? `${group.memberCount.toLocaleString("he-IL")} חברים` : "מספר חברים לא ידוע"}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {editingId === group.id ? (
                            <>
                              <Input autoFocus className="h-9 w-40 rounded-lg" placeholder="שם עיר..." value={editingCity} onChange={(e) => setEditingCity(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveCity(group.id)} />
                              <Button size="sm" variant="outline" className="h-9 w-9 p-0" onClick={() => saveCity(group.id)} disabled={saving} aria-label="שמור עיר"><Check className="h-4 w-4" /></Button>
                              <Button size="sm" variant="ghost" className="h-9 w-9 p-0" onClick={cancelEdit} disabled={saving} aria-label="בטל"><X className="h-4 w-4" /></Button>
                            </>
                          ) : (
                            <button
                              onClick={() => startEdit(group)}
                              className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm transition-colors duration-150 hover:bg-white", group.cityManuallySet ? "border-[var(--t22-teal)]" : "border-slate-200")}
                              title={group.cityManuallySet ? "עיר תויגה ידנית - לחץ לעריכה" : "עיר זוהתה אוטומטית - לחץ לתיקון"}
                            >
                              <MapPin className="h-4 w-4 text-[var(--t22-teal)]" />
                              {group.city || <span className="text-[var(--text-muted)]">הוסף עיר</span>}
                            </button>
                          )}
                          <Button asChild size="sm" variant="ghost" className="h-9 w-9 p-0" aria-label="פתח בפייסבוק">
                            <a href={group.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /></a>
                          </Button>
                        </div>
                      </div>
                    ))}
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
