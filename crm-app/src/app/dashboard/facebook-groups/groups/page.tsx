"use client"

import { useEffect, useState } from "react"
import { Loader2, MapPin, Check, X, Search } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"

type Group = {
  id: string
  facebookGroupId: string
  name: string
  url: string
  memberCount: number | null
  city: string | null
  active: boolean
  lastSyncedAt: string
}

export default function FacebookGroupsListPage() {
  const [groups, setGroups] = useState<Group[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingCity, setEditingCity] = useState("")
  const [saving, setSaving] = useState(false)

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
        setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, city: group.city } : g)))
        cancelEdit()
      }
    } finally {
      setSaving(false)
    }
  }

  const filtered = groups.filter((g) => g.name.includes(search))
  const taggedCount = groups.filter((g) => g.city).length

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> טוען קבוצות...</div>
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>תיוג עיר לקבוצות</CardTitle>
          <CardDescription>
            העיר מזוהה אוטומטית משם הקבוצה בעת סנכרון. כשיוצרים פוסט ממשרה קיימת, המערכת בוחרת אוטומטית את הקבוצות
            שתויגו לעיר של המשרה - ועדיין ניתן לערוך את הבחירה לפני הפרסום. תקן/י ידנית קבוצה שזוהתה לא נכון, או הוסף/י
            עיר לקבוצה שלא זוהתה.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <Badge variant="secondary">{groups.length} קבוצות</Badge>
          <Badge variant={taggedCount > 0 ? "default" : "secondary"}>{taggedCount} מתויגות לעיר</Badge>
        </CardContent>
      </Card>

      <div className="relative max-w-sm">
        <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
        <Input className="pr-9" placeholder="חיפוש קבוצה..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="space-y-2">
        {filtered.length === 0 && (
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">אין קבוצות - יש לסנכרן בעמוד הסקירה</p>
        )}
        {filtered.map((group) => (
          <Card key={group.id}>
            <CardContent className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-[var(--text-strong)]">{group.name}</p>
                <p className="text-xs text-[var(--text-muted)]">
                  {group.memberCount ? `${group.memberCount.toLocaleString("he-IL")} חברים` : ""}
                  {!group.active && <span className="mr-2 text-amber-600">לא פעילה</span>}
                </p>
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
                <button onClick={() => startEdit(group)} className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-sm hover:bg-slate-50">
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
