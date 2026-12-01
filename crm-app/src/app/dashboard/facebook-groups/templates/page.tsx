"use client"

import { useEffect, useMemo, useState } from "react"
import { Loader2, Trash2, Plus, MapPin, Tags, Layers, Wand2, RefreshCw, Search, CheckSquare, Square, FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { categoryLabel } from "@/lib/facebook-group-category"
import { StatTile, Segmented, EmptyState, PageIntro, CategoryBadge } from "@/components/facebook/facebook-ui"

type Group = { id: string; name: string; city: string | null; isJobRelated: boolean; category: string | null; active: boolean }
type GroupTemplate = { id: string; name: string; description: string | null; groups: { id: string; name: string }[] }
type PostTemplate = { id: string; name: string; originalContent: string }

type TemplateKind = "city" | "category" | "combo" | "all" | "manual"

// התבניות האוטומטיות נוצרות בשם קבוע (ראה facebook-auto-templates.ts) - כאן רק מסווגים אותן להצגה.
function templateKind(name: string): TemplateKind {
  if (name === "כל קבוצות הדרושים") return "all"
  if (name.startsWith("דרושים - ")) return "city"
  if (name.startsWith("תחום - ")) return "category"
  if (name.includes(" - ") && !name.startsWith("דרושים")) return "combo"
  return "manual"
}

const KIND_META: Record<TemplateKind, { title: string; icon: React.ElementType; hint: string; accent: string }> = {
  city: { title: "לפי עיר", icon: MapPin, hint: "כל קבוצות הדרושים של עיר אחת", accent: "bg-sky-100 text-sky-700" },
  category: { title: "לפי תחום", icon: Tags, hint: "קבוצות ארציות + עירוניות באותו תחום", accent: "bg-violet-100 text-violet-700" },
  combo: { title: "תחום בעיר", icon: Layers, hint: "חיתוך תחום × עיר (3 קבוצות ומעלה)", accent: "bg-amber-100 text-amber-700" },
  all: { title: "הכל", icon: Wand2, hint: "כל קבוצות הדרושים הפעילות", accent: "bg-emerald-100 text-emerald-700" },
  manual: { title: "תבניות ידניות", icon: Plus, hint: "נוצרו ידנית על ידכם", accent: "bg-slate-100 text-slate-700" },
}

export default function FacebookTemplatesPage() {
  const [tab, setTab] = useState<"groups" | "posts">("groups")
  const [groups, setGroups] = useState<Group[]>([])
  const [groupTemplates, setGroupTemplates] = useState<GroupTemplate[]>([])
  const [postTemplates, setPostTemplates] = useState<PostTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [kindFilter, setKindFilter] = useState<TemplateKind | "every">("every")
  const [search, setSearch] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const [newGroupTemplateName, setNewGroupTemplateName] = useState("")
  const [newGroupTemplateGroupIds, setNewGroupTemplateGroupIds] = useState<string[]>([])
  const [pickerSearch, setPickerSearch] = useState("")
  const [newPostTemplateName, setNewPostTemplateName] = useState("")
  const [newPostTemplateContent, setNewPostTemplateContent] = useState("")
  const [saving, setSaving] = useState(false)

  const load = () => {
    Promise.all([
      fetch("/api/facebook/groups", { cache: "no-store" }).then((r) => r.json()),
      fetch("/api/facebook/group-templates", { cache: "no-store" }).then((r) => r.json()),
      fetch("/api/facebook/post-templates", { cache: "no-store" }).then((r) => r.json()),
    ]).then(([g, gt, pt]) => {
      setGroups(g.groups || [])
      setGroupTemplates(gt.templates || [])
      setPostTemplates(pt.templates || [])
    }).finally(() => setLoading(false))
  }

  useEffect(load, [])

  const refreshAuto = async () => {
    setRefreshing(true)
    setNotice(null)
    try {
      const response = await fetch("/api/facebook/group-templates/auto-generate-by-city", { method: "POST" })
      const data = await response.json()
      setNotice(response.ok ? (data.message || "התבניות המוכנות עודכנו") : (data.error || "הרענון נכשל"))
      load()
    } finally {
      setRefreshing(false)
    }
  }

  const createGroupTemplate = async () => {
    if (!newGroupTemplateName.trim() || newGroupTemplateGroupIds.length === 0) return
    setSaving(true)
    try {
      await fetch("/api/facebook/group-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newGroupTemplateName.trim(), groupIds: newGroupTemplateGroupIds }),
      })
      setNewGroupTemplateName("")
      setNewGroupTemplateGroupIds([])
      load()
    } finally {
      setSaving(false)
    }
  }

  const createPostTemplate = async () => {
    if (!newPostTemplateName.trim() || !newPostTemplateContent.trim()) return
    setSaving(true)
    try {
      await fetch("/api/facebook/post-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newPostTemplateName.trim(), originalContent: newPostTemplateContent.trim() }),
      })
      setNewPostTemplateName("")
      setNewPostTemplateContent("")
      load()
    } finally {
      setSaving(false)
    }
  }

  const deleteGroupTemplate = async (id: string) => {
    if (!confirm("למחוק את תבנית הקבוצות?")) return
    await fetch(`/api/facebook/group-templates/${id}`, { method: "DELETE" })
    load()
  }

  const deletePostTemplate = async (id: string) => {
    if (!confirm("למחוק את תבנית הפוסט?")) return
    await fetch(`/api/facebook/post-templates/${id}`, { method: "DELETE" })
    load()
  }

  const toggleGroup = (id: string) => setNewGroupTemplateGroupIds((prev) => (prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]))

  const jobGroups = useMemo(() => groups.filter((g) => g.isJobRelated && g.active), [groups])
  const pickerGroups = useMemo(() => {
    const q = pickerSearch.trim()
    if (!q) return jobGroups
    return jobGroups.filter((g) => g.name.includes(q) || (g.city ?? "").includes(q) || categoryLabel(g.category).includes(q))
  }, [jobGroups, pickerSearch])
  const pickerAllSelected = pickerGroups.length > 0 && pickerGroups.every((g) => newGroupTemplateGroupIds.includes(g.id))
  const togglePickerAll = () => {
    const ids = pickerGroups.map((g) => g.id)
    setNewGroupTemplateGroupIds((prev) => (pickerAllSelected ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])]))
  }

  const kindCounts = useMemo(() => {
    const counts: Record<TemplateKind, number> = { city: 0, category: 0, combo: 0, all: 0, manual: 0 }
    for (const t of groupTemplates) counts[templateKind(t.name)]++
    return counts
  }, [groupTemplates])

  const visibleTemplates = useMemo(() => {
    const q = search.trim()
    return groupTemplates
      .filter((t) => kindFilter === "every" || templateKind(t.name) === kindFilter)
      .filter((t) => !q || t.name.includes(q))
      .sort((a, b) => b.groups.length - a.groups.length)
  }, [groupTemplates, kindFilter, search])

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> טוען תבניות...</div>
  }

  return (
    <div className="space-y-6">
      <PageIntro
        title="תבניות מוכנות"
        description="כל עיר, כל תחום וכל חיתוך ביניהם כבר ארוזים כתבנית - בוחרים תבנית ומפרסמים. התבניות מתעדכנות אוטומטית אחרי כל סנכרון."
        actions={
          <Button variant="outline" className="gap-2" onClick={refreshAuto} disabled={refreshing}>
            {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            רענן תבניות מוכנות
          </Button>
        }
      />

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "groups", label: <span className="flex items-center gap-1.5"><Layers className="h-4 w-4" /> תבניות קבוצות</span>, count: groupTemplates.length },
          { value: "posts", label: <span className="flex items-center gap-1.5"><FileText className="h-4 w-4" /> תבניות פוסטים</span>, count: postTemplates.length },
        ]}
      />

      {notice && <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-[var(--text-body)]">{notice}</p>}

      {tab === "groups" ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {(Object.keys(KIND_META) as TemplateKind[]).map((kind) => {
              const meta = KIND_META[kind]
              return (
                <StatTile
                  key={kind}
                  icon={meta.icon}
                  accent={meta.accent}
                  label={meta.title}
                  value={kindCounts[kind]}
                  sub={meta.hint}
                  selected={kindFilter === kind}
                  onClick={() => setKindFilter((prev) => (prev === kind ? "every" : kind))}
                />
              )
            })}
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <Input className="h-10 rounded-xl ps-9" placeholder="חיפוש תבנית לפי עיר או תחום..." value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>

              {visibleTemplates.length === 0 ? (
                <EmptyState
                  icon={Layers}
                  title="אין תבניות להצגה"
                  description={groupTemplates.length === 0 ? "סנכרן קבוצות או לחץ ״רענן תבניות מוכנות״ כדי ליצור אוטומטית תבנית לכל עיר ותחום." : "נסה סינון או חיפוש אחר."}
                />
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {visibleTemplates.map((template) => {
                    const kind = templateKind(template.name)
                    const Icon = KIND_META[kind].icon
                    return (
                      <div key={template.id} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[var(--text-muted)]"><Icon className="h-5 w-5" /></div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[var(--text-strong)]">{template.name}</p>
                          <p className="text-xs text-[var(--text-muted)]">{template.groups.length} קבוצות · {KIND_META[kind].title}</p>
                        </div>
                        <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => deleteGroupTemplate(template.id)} aria-label="מחק תבנית">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <Card className="rounded-2xl">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Plus className="h-4 w-4" /> תבנית ידנית חדשה</CardTitle>
                <CardDescription>לחיתוכים מיוחדים שאינם מכוסים אוטומטית.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1.5">
                  <Label>שם התבנית</Label>
                  <Input value={newGroupTemplateName} onChange={(e) => setNewGroupTemplateName(e.target.value)} placeholder="לדוגמה: קבוצות לוגיסטיקה דרום" />
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                    <Input className="h-9 rounded-xl ps-9" placeholder="סנן קבוצות..." value={pickerSearch} onChange={(e) => setPickerSearch(e.target.value)} />
                  </div>
                  <Button size="sm" variant="outline" className="gap-1.5" onClick={togglePickerAll} disabled={pickerGroups.length === 0}>
                    {pickerAllSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                    {pickerAllSelected ? "נקה" : `בחר הכל (${pickerGroups.length})`}
                  </Button>
                </div>
                <div className="max-h-64 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200 p-1.5">
                  {pickerGroups.map((group) => (
                    <label key={group.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                      <input type="checkbox" checked={newGroupTemplateGroupIds.includes(group.id)} onChange={() => toggleGroup(group.id)} />
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      {group.city && <span className="text-xs text-[var(--text-muted)]">{group.city}</span>}
                      <CategoryBadge category={group.category} />
                    </label>
                  ))}
                </div>
                <p className="text-xs text-[var(--text-muted)]">{newGroupTemplateGroupIds.length} קבוצות נבחרו</p>
                <Button className="w-full" onClick={createGroupTemplate} disabled={saving || !newGroupTemplateName.trim() || newGroupTemplateGroupIds.length === 0}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "שמור תבנית"}
                </Button>
              </CardContent>
            </Card>
          </div>
        </>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="rounded-2xl">
            <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Plus className="h-4 w-4" /> תבנית פוסט חדשה</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>שם התבנית</Label>
                <Input value={newPostTemplateName} onChange={(e) => setNewPostTemplateName(e.target.value)} placeholder="לדוגמה: תבנית גיוס כללית" />
              </div>
              <div className="space-y-1.5">
                <Label>תוכן</Label>
                <Textarea rows={6} value={newPostTemplateContent} onChange={(e) => setNewPostTemplateContent(e.target.value)} />
              </div>
              <Button onClick={createPostTemplate} disabled={saving || !newPostTemplateName.trim() || !newPostTemplateContent.trim()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "שמור תבנית"}
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-2">
            {postTemplates.length === 0 && <EmptyState icon={FileText} title="אין תבניות פוסטים" description="שמור נוסח קבוע כדי לשלוף אותו במהירות בכל פרסום." />}
            {postTemplates.map((template) => (
              <div key={template.id} className={cn("flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3")}>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[var(--text-muted)]"><FileText className="h-5 w-5" /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-[var(--text-strong)]">{template.name}</p>
                  <p className="truncate text-xs text-[var(--text-muted)]">{template.originalContent}</p>
                </div>
                <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => deletePostTemplate(template.id)} aria-label="מחק תבנית">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
