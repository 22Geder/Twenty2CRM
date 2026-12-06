"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Loader2, Sparkles, Send, Clock, Repeat, Briefcase, MapPin, Tags, CheckSquare, Square, Search, Layers, CalendarClock, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { detectIsraeliCityInText, matchGroupsToCity } from "@/lib/facebook-city-match"
import { generateJobPostContent, RECRUITER_PHONE } from "@/lib/facebook-job-post"
import { detectGroupCategory, categoryLabel } from "@/lib/facebook-group-category"
import { MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, BATCH_STAGGER_MINUTES } from "@/lib/facebook-limits"
import { Segmented, GroupAvatar, CategoryBadge } from "@/components/facebook/facebook-ui"

type Group = { id: string; name: string; memberCount: number | null; imageUrl: string | null; active: boolean; city: string | null; isJobRelated: boolean; category: string | null }
type GroupTemplate = { id: string; name: string; description: string | null; groups: { id: string; name: string }[] }
type PositionSummary = { id: string; title: string; location: string | null; employer: { name: string } | null }

const WEEKDAYS = [
  { value: 0, label: "א" }, { value: 1, label: "ב" }, { value: 2, label: "ג" },
  { value: 3, label: "ד" }, { value: 4, label: "ה" }, { value: 5, label: "ו" }, { value: 6, label: "ש" },
]

export default function NewFacebookPostPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [label, setLabel] = useState("")
  const [content, setContent] = useState("")

  const [positions, setPositions] = useState<PositionSummary[]>([])
  const [selectedPositionId, setSelectedPositionId] = useState("")
  const [loadingPosition, setLoadingPosition] = useState(false)
  const [autoSelectInfo, setAutoSelectInfo] = useState<string | null>(null)
  const [postId, setPostId] = useState<string | null>(null)
  const [enhancedContent, setEnhancedContent] = useState<string | null>(null)
  const [useEnhanced, setUseEnhanced] = useState(false)
  const [enhancing, setEnhancing] = useState(false)
  const [saving, setSaving] = useState(false)

  const [groups, setGroups] = useState<Group[]>([])
  const [templates, setTemplates] = useState<GroupTemplate[]>([])
  const [groupMode, setGroupMode] = useState<"smart" | "template">("smart")
  const [pickerView, setPickerView] = useState<"city" | "category" | "list">("city")
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("")
  const [groupSearch, setGroupSearch] = useState("")

  const [publishMode, setPublishMode] = useState<"now" | "once" | "recurring">("now")
  const [scheduledAt, setScheduledAt] = useState("")
  const [frequency, setFrequency] = useState<"DAILY" | "WEEKLY">("DAILY")
  const [time, setTime] = useState("09:00")
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([])

  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    fetch("/api/facebook/groups", { cache: "no-store" }).then((r) => r.json()).then((d) => setGroups(d.groups || []))
    fetch("/api/facebook/group-templates", { cache: "no-store" }).then((r) => r.json()).then((d) => setTemplates(d.templates || []))
    fetch("/api/positions?active=true&fast=true", { cache: "no-store" }).then((r) => r.json()).then((d) => setPositions(d.positions || []))
  }, [])

  // רק קבוצות דרושים פעילות משתתפות בבחירה - קבוצות כלליות לעולם לא נבחרות (גם לא ב"בחר הכל").
  const jobGroups = useMemo(() => groups.filter((g) => g.isJobRelated && g.active), [groups])
  const selectedSet = useMemo(() => new Set(selectedGroupIds), [selectedGroupIds])

  const cityBuckets = useMemo(() => {
    const map = new Map<string, Group[]>()
    for (const g of jobGroups) if (g.city) map.set(g.city, [...(map.get(g.city) ?? []), g])
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length)
  }, [jobGroups])

  const categoryBuckets = useMemo(() => {
    const map = new Map<string, Group[]>()
    for (const g of jobGroups) {
      const key = g.category ?? "GENERAL"
      map.set(key, [...(map.get(key) ?? []), g])
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length)
  }, [jobGroups])

  const applyPosition = async (positionId: string) => {
    if (!positionId) {
      setSelectedPositionId("")
      setPostId(null)
      setAutoSelectInfo(null)
      return
    }
    setLoadingPosition(true)
    setAutoSelectInfo(null)
    setMessage(null)
    try {
      const response = await fetch(`/api/positions/${positionId}`, { cache: "no-store" })
      if (!response.ok) return
      const data = await response.json()
      const position = data.position || data
      if (!position?.title) return

      if (position.active === false || Boolean(position.closedAt)) {
        setSelectedPositionId("")
        setPostId(null)
        setContent("")
        setSelectedGroupIds([])
        setMessage({
          type: "error",
          text: `המשרה "${position.title}" נמצאת באופליין ואינה זמינה לפרסום בקבוצות פייסבוק.`,
        })
        return
      }

      setSelectedPositionId(positionId)
      setLabel((prev) => prev || position.title)
      setContent(
        generateJobPostContent({
          title: position.title,
          description: position.description,
          location: position.location,
          salaryRange: position.salaryRange,
          employmentType: position.employmentType,
          workHours: position.workHours,
          benefits: position.benefits,
          transportation: position.transportation,
          employerName: position.employer?.name,
        })
      )
      setEnhancedContent(null)
      setUseEnhanced(false)
      setPostId(null)

      // בחירה אוטומטית: קבוצות הדרושים של עיר המשרה + קבוצות ארציות (ללא עיר) באותו תחום עיסוק של המשרה.
      const city = detectIsraeliCityInText(position.location)
      const category = detectGroupCategory(`${position.title} ${position.description ?? ""}`)
      const { exact } = matchGroupsToCity(jobGroups, city)
      const nationwideSameCategory = category === "GENERAL" ? [] : jobGroups.filter((g) => !g.city && g.category === category).map((g) => g.id)
      const picked = [...new Set([...exact, ...nationwideSameCategory])]
      setGroupMode("smart")
      setSelectedGroupIds(picked)
      const parts: string[] = []
      parts.push(city ? `עיר: ${city} (${exact.length} קבוצות)` : "לא זוהתה עיר מתוך שדה המיקום")
      if (category !== "GENERAL") parts.push(`תחום: ${categoryLabel(category)} (${nationwideSameCategory.length} קבוצות ארציות)`)
      setAutoSelectInfo(`${parts.join(" · ")} — ${picked.length} קבוצות נבחרו אוטומטית. ניתן לשנות לפני הפרסום.`)
    } finally {
      setLoadingPosition(false)
    }
  }

  // תמיכה בקישור ישיר ממסך משרה: /posts/new?positionId=... - ממלא אוטומטית אם המשרה פעילה, או מציג חסימת אופליין.
  useEffect(() => {
    const positionId = searchParams.get("positionId")
    if (positionId) applyPosition(positionId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, groups.length])

  const ensurePost = async (): Promise<string | null> => {
    if (postId) return postId
    if (!content.trim()) {
      setMessage({ type: "error", text: "יש להזין תוכן לפוסט" })
      return null
    }
    setSaving(true)
    try {
      const response = await fetch("/api/facebook/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: label.trim() || undefined,
          originalContent: content.trim(),
          positionId: selectedPositionId || undefined,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        setMessage({ type: "error", text: data.error || "יצירת הפוסט נכשלה" })
        return null
      }
      setPostId(data.post.id)
      return data.post.id as string
    } finally {
      setSaving(false)
    }
  }

  const enhanceWithAi = async () => {
    const id = await ensurePost()
    if (!id) return
    setEnhancing(true)
    setMessage(null)
    try {
      const response = await fetch(`/api/facebook/posts/${id}/enhance-ai`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      const data = await response.json()
      if (!response.ok) {
        setMessage({ type: "error", text: data.error || "שדרוג התוכן נכשל" })
        return
      }
      setEnhancedContent(data.enhancedContent)
      setUseEnhanced(data.addedStructure)
      if (!data.addedStructure) {
        setMessage({ type: "error", text: "לא בוצע שדרוג (ה-AI ניסה להוסיף פרט שלא היה במקור, או שהשירות אינו זמין כרגע)" })
      }
    } finally {
      setEnhancing(false)
    }
  }

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim()
    if (!q) return jobGroups
    return jobGroups.filter((g) => g.name.includes(q) || (g.city ?? "").includes(q) || categoryLabel(g.category).includes(q))
  }, [jobGroups, groupSearch])

  const toggleGroup = (id: string) => setSelectedGroupIds((prev) => (prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]))
  const addMany = (ids: string[]) => setSelectedGroupIds((prev) => [...new Set([...prev, ...ids])])
  const removeMany = (ids: string[]) => {
    const drop = new Set(ids)
    setSelectedGroupIds((prev) => prev.filter((id) => !drop.has(id)))
  }
  const bucketState = (list: Group[]): "all" | "some" | "none" => {
    const n = list.filter((g) => selectedSet.has(g.id)).length
    return n === 0 ? "none" : n === list.length ? "all" : "some"
  }
  const toggleBucket = (list: Group[]) => (bucketState(list) === "all" ? removeMany(list.map((g) => g.id)) : addMany(list.map((g) => g.id)))
  const allSelected = jobGroups.length > 0 && jobGroups.every((g) => selectedSet.has(g.id))

  const toggleWeekday = (value: number) => setDaysOfWeek((prev) => (prev.includes(value) ? prev.filter((d) => d !== value) : [...prev, value]))

  const effectiveGroupCount = groupMode === "smart" ? selectedGroupIds.length : (templates.find((t) => t.id === selectedTemplateId)?.groups.length ?? 0)
  const batchCount = Math.ceil(effectiveGroupCount / MAX_GROUPS_PER_POST)
  const estimatedDays = Math.max(1, Math.ceil(effectiveGroupCount / MAX_POSTS_PER_DAY))

  const submit = async () => {
    setMessage(null)
    const id = await ensurePost()
    if (!id) return

    if (groupMode === "smart" && selectedGroupIds.length === 0) {
      setMessage({ type: "error", text: "יש לבחור לפחות קבוצה אחת (או ללחוץ ״בחר הכל״)" })
      return
    }
    if (groupMode === "template" && !selectedTemplateId) {
      setMessage({ type: "error", text: "יש לבחור תבנית קבוצות" })
      return
    }
    if (publishMode === "once" && !scheduledAt) {
      setMessage({ type: "error", text: "יש לבחור תאריך ושעה לתזמון" })
      return
    }
    if (publishMode === "recurring" && frequency === "WEEKLY" && daysOfWeek.length === 0) {
      setMessage({ type: "error", text: "יש לבחור לפחות יום אחד בשבוע" })
      return
    }

    if (enhancedContent !== null) {
      await fetch(`/api/facebook/posts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useEnhanced }),
      })
    }

    const groupsPayload = groupMode === "smart" ? { groupIds: selectedGroupIds } : { groupTemplateId: selectedTemplateId }

    setSubmitting(true)
    try {
      if (publishMode === "now") {
        const response = await fetch("/api/facebook/publish-now", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ postId: id, ...groupsPayload }),
        })
        const data = await response.json()
        if (!response.ok) {
          setMessage({ type: "error", text: data.error || "הפרסום נכשל" })
          return
        }
        setMessage({ type: "success", text: data.message })
      } else {
        const body: Record<string, unknown> = { postId: id, ...groupsPayload, type: publishMode === "once" ? "ONCE" : "RECURRING" }
        if (publishMode === "once") body.scheduledAt = new Date(scheduledAt).toISOString()
        if (publishMode === "recurring") body.recurrenceRule = { frequency, time, daysOfWeek: frequency === "WEEKLY" ? daysOfWeek : undefined }

        const response = await fetch("/api/facebook/schedules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
        const data = await response.json()
        if (!response.ok) {
          setMessage({ type: "error", text: data.error || "התזמון נכשל" })
          return
        }
        setMessage({ type: "success", text: data.message || "התזמון נוצר בהצלחה" })
      }
      setTimeout(() => router.push("/dashboard/facebook-groups/schedules"), 1600)
    } finally {
      setSubmitting(false)
    }
  }

  const BucketChip = ({ title, list, icon: Icon }: { title: string; list: Group[]; icon: React.ElementType }) => {
    const state = bucketState(list)
    return (
      <button
        type="button"
        onClick={() => toggleBucket(list)}
        aria-pressed={state === "all"}
        className={cn(
          "flex h-10 items-center gap-2 rounded-xl border px-3 text-sm transition-[background-color,border-color] duration-150",
          state === "all" ? "border-[var(--t22-teal)] bg-[var(--t22-teal)]/10 text-[var(--text-strong)]" : state === "some" ? "border-[var(--t22-teal)]/50 bg-white" : "border-slate-200 bg-white hover:bg-slate-50"
        )}
      >
        {state === "all" ? <CheckSquare className="h-4 w-4 text-[var(--t22-teal)]" /> : <Square className={cn("h-4 w-4", state === "some" ? "text-[var(--t22-teal)]" : "text-slate-300")} />}
        <Icon className="h-4 w-4 text-[var(--text-muted)]" />
        <span className="font-medium">{title}</span>
        <span className="rounded-md bg-slate-100 px-1.5 text-xs tabular-nums text-[var(--text-muted)]">{list.length}</span>
      </button>
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="rounded-2xl lg:col-span-2">
        <CardHeader>
          <CardTitle>תוכן הפוסט</CardTitle>
          <CardDescription>טלפון המגייס {RECRUITER_PHONE} מצורף אוטומטית לכל פוסט.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5"><Briefcase className="h-4 w-4" /> מילוי מתוך משרה קיימת</Label>
            <select
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
              value={selectedPositionId}
              onChange={(e) => applyPosition(e.target.value)}
            >
              <option value="">בחר/י משרה - התוכן והקבוצות ימולאו אוטומטית...</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}{p.location ? ` - ${p.location}` : ""}{p.employer?.name ? ` (${p.employer.name})` : ""}
                </option>
              ))}
            </select>
            {loadingPosition && <p className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]"><Loader2 className="h-3 w-3 animate-spin" /> טוען פרטי משרה...</p>}
            {autoSelectInfo && (
              <p className="flex items-start gap-1.5 rounded-xl bg-slate-50 p-2.5 text-xs text-[var(--text-body)]">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[var(--t22-teal)]" /> {autoSelectInfo}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>שם לזיהוי (אופציונלי)</Label>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="לדוגמה: משרת מחסן אשדוד - נובמבר" />
          </div>
          <div className="space-y-1.5">
            <Label>תוכן</Label>
            <Textarea rows={12} value={content} onChange={(e) => setContent(e.target.value)} placeholder="כתוב/י את תוכן הפוסט..." />
          </div>
          <Button variant="outline" onClick={enhanceWithAi} disabled={enhancing || saving || !content.trim()} className="gap-2">
            {enhancing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            שפר עם AI
          </Button>

          {enhancedContent && (
            <div className="space-y-2 rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <Label>תוכן משודרג</Label>
                <label className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
                  <input type="checkbox" checked={useEnhanced} onChange={(e) => setUseEnhanced(e.target.checked)} />
                  השתמש בגרסה המשודרגת
                </label>
              </div>
              <p className="whitespace-pre-wrap text-sm text-[var(--text-body)]">{enhancedContent}</p>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-6 lg:col-span-3">
        <Card className="rounded-2xl">
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>קבוצות יעד</CardTitle>
                <CardDescription>הכל כבר מסודר לפי עיר ולפי תחום - לחיצה על כרטיס בוחרת את כל הקבוצות שבו.</CardDescription>
              </div>
              <Segmented
                value={groupMode}
                onChange={setGroupMode}
                options={[
                  { value: "smart", label: "בחירה חכמה" },
                  { value: "template", label: "תבנית מוכנה", count: templates.length },
                ]}
              />
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {groupMode === "smart" ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Segmented
                    value={pickerView}
                    onChange={setPickerView}
                    options={[
                      { value: "city", label: <span className="flex items-center gap-1.5"><MapPin className="h-4 w-4" /> לפי עיר</span>, count: cityBuckets.length },
                      { value: "category", label: <span className="flex items-center gap-1.5"><Tags className="h-4 w-4" /> לפי תחום</span>, count: categoryBuckets.length },
                      { value: "list", label: "רשימה" },
                    ]}
                  />
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant={allSelected ? "default" : "outline"} className="gap-1.5" onClick={() => (allSelected ? setSelectedGroupIds([]) : setSelectedGroupIds(jobGroups.map((g) => g.id)))}>
                      {allSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                      {allSelected ? "נקה הכל" : `בחר הכל (${jobGroups.length})`}
                    </Button>
                    {selectedGroupIds.length > 0 && !allSelected && (
                      <Button size="sm" variant="ghost" onClick={() => setSelectedGroupIds([])}>נקה</Button>
                    )}
                  </div>
                </div>

                {pickerView === "city" && (
                  <div className="flex flex-wrap gap-2">
                    {cityBuckets.length === 0 && <p className="text-sm text-[var(--text-muted)]">אין קבוצות דרושים מתויגות לעיר - סנכרן בעמוד הסקירה</p>}
                    {cityBuckets.map(([city, list]) => <BucketChip key={city} title={city} list={list} icon={MapPin} />)}
                    {jobGroups.some((g) => !g.city) && <BucketChip title="ארצי / ללא עיר" list={jobGroups.filter((g) => !g.city)} icon={Users} />}
                  </div>
                )}

                {pickerView === "category" && (
                  <div className="flex flex-wrap gap-2">
                    {categoryBuckets.map(([category, list]) => <BucketChip key={category} title={categoryLabel(category)} list={list} icon={Tags} />)}
                  </div>
                )}

                {pickerView === "list" && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-56 flex-1">
                        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                        <Input className="h-10 rounded-xl ps-9 pe-3" placeholder="חיפוש לפי שם, עיר או תחום..." value={groupSearch} onChange={(e) => setGroupSearch(e.target.value)} />
                      </div>
                      {groupSearch.trim() && filteredGroups.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => toggleBucket(filteredGroups)}>
                          {bucketState(filteredGroups) === "all" ? "בטל בחירת התוצאות" : `בחר את ${filteredGroups.length} התוצאות`}
                        </Button>
                      )}
                    </div>
                    <div className="max-h-72 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200 p-1.5">
                      {filteredGroups.length === 0 && <p className="p-3 text-sm text-[var(--text-muted)]">אין קבוצות תואמות</p>}
                      {filteredGroups.map((group) => (
                        <label key={group.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                          <input type="checkbox" checked={selectedSet.has(group.id)} onChange={() => toggleGroup(group.id)} />
                          <GroupAvatar name={group.name} imageUrl={group.imageUrl} size="sm" />
                          <span className="min-w-0 flex-1 truncate">{group.name}</span>
                          {group.city && <span className="flex items-center gap-1 text-xs text-[var(--text-muted)]"><MapPin className="h-3 w-3" />{group.city}</span>}
                          <CategoryBadge category={group.category} />
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {templates.length === 0 && <p className="p-3 text-sm text-[var(--text-muted)]">אין תבניות מוכנות עדיין - סנכרן קבוצות או לחץ ״רענן תבניות מוכנות״ במסך הקבוצות</p>}
                {templates.map((template) => {
                  const active = selectedTemplateId === template.id
                  return (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => setSelectedTemplateId(template.id)}
                      aria-pressed={active}
                      className={cn("flex items-center gap-3 rounded-xl border p-3 text-start transition-[border-color,background-color] duration-150", active ? "border-[var(--t22-teal)] bg-[var(--t22-teal)]/10" : "border-slate-200 bg-white hover:bg-slate-50")}
                    >
                      <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", active ? "bg-[var(--t22-teal)] text-white" : "bg-slate-100 text-[var(--text-muted)]")}><Layers className="h-5 w-5" /></div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[var(--text-strong)]">{template.name}</p>
                        <p className="text-xs text-[var(--text-muted)]">{template.groups.length} קבוצות</p>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
              <span className="font-semibold text-[var(--text-strong)]">{effectiveGroupCount} קבוצות נבחרו</span>
              {effectiveGroupCount > 0 && (
                <span className="flex items-center gap-1.5 text-[var(--text-muted)]">
                  <CalendarClock className="h-4 w-4" />
                  יפוצל אוטומטית ל-{batchCount} {batchCount === 1 ? "פוסט" : "פוסטים"} (עד {MAX_GROUPS_PER_POST} קבוצות בכל אחד)
                  {batchCount > 1 && ` במרווחי ${BATCH_STAGGER_MINUTES} דק'`}
                  {estimatedDays > 1 && ` · על פני ${estimatedDays} ימים (תקרה ${MAX_POSTS_PER_DAY}/יום)`}
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle>מועד פרסום</CardTitle>
            <CardDescription>התזמון בין הפוסטים אוטומטי - אתה בוחר רק מתי להתחיל.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Segmented
              value={publishMode}
              onChange={setPublishMode}
              options={[
                { value: "now", label: <span className="flex items-center gap-1.5"><Send className="h-4 w-4" /> עכשיו</span> },
                { value: "once", label: <span className="flex items-center gap-1.5"><Clock className="h-4 w-4" /> במועד</span> },
                { value: "recurring", label: <span className="flex items-center gap-1.5"><Repeat className="h-4 w-4" /> מחזורי</span> },
              ]}
            />

            {publishMode === "once" && (
              <Input type="datetime-local" className="h-10 rounded-xl" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
            )}

            {publishMode === "recurring" && (
              <div className="space-y-3">
                <Segmented value={frequency} onChange={setFrequency} options={[{ value: "DAILY", label: "כל יום" }, { value: "WEEKLY", label: "ימים נבחרים" }]} />
                <Input type="time" className="h-10 w-40 rounded-xl" value={time} onChange={(e) => setTime(e.target.value)} />
                {frequency === "WEEKLY" && (
                  <div className="flex gap-1.5">
                    {WEEKDAYS.map((day) => (
                      <button
                        key={day.value}
                        type="button"
                        onClick={() => toggleWeekday(day.value)}
                        aria-pressed={daysOfWeek.includes(day.value)}
                        className={cn(
                          "h-10 w-10 rounded-full border text-sm font-semibold transition-colors duration-150",
                          daysOfWeek.includes(day.value) ? "border-[var(--t22-teal)] bg-[var(--t22-teal)] text-white" : "border-slate-200 text-[var(--text-body)] hover:bg-slate-50"
                        )}
                      >
                        {day.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {message && (
          <p className={cn("rounded-xl px-4 py-3 text-sm", message.type === "success" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800")}>{message.text}</p>
        )}

        <Button onClick={submit} disabled={submitting || saving} size="lg" className="h-12 w-full gap-2 text-base">
          {submitting ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
          {publishMode === "now" ? `פרסם עכשיו ל-${effectiveGroupCount} קבוצות` : "צור תזמון אוטומטי"}
        </Button>
      </div>
    </div>
  )
}
