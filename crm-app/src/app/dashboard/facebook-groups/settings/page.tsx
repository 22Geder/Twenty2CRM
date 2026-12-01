"use client"

import { useEffect, useState } from "react"
import { Loader2, Save, ShieldCheck, Gauge, Timer, Layers } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, BATCH_STAGGER_MINUTES } from "@/lib/facebook-limits"
import { StatTile, PageIntro } from "@/components/facebook/facebook-ui"

type Settings = {
  active: boolean
  dailyPublishLimit: number
  delayMinSeconds: number
  delayMaxSeconds: number
  maxGroupsPerRun: number
  maxRunDurationMinutes: number
}

export default function FacebookSettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetch("/api/facebook/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setSettings(d.settings))
      .finally(() => setLoading(false))
  }, [])

  const update = (patch: Partial<Settings>) => setSettings((prev) => (prev ? { ...prev, ...patch } : prev))

  const save = async () => {
    if (!settings) return
    setSaving(true)
    setMessage(null)
    try {
      const response = await fetch("/api/facebook/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      })
      const data = await response.json()
      if (!response.ok) {
        setMessage({ ok: false, text: data.error || "השמירה נכשלה" })
      } else {
        setSettings(data.settings)
        setMessage({ ok: true, text: "ההגדרות נשמרו" })
      }
    } finally {
      setSaving(false)
    }
  }

  if (loading || !settings) {
    return <div className="flex items-center gap-2 py-16 text-[var(--text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> טוען הגדרות...</div>
  }

  return (
    <div className="space-y-6">
      <PageIntro title="הגדרות" description="תקרות הבטיחות קבועות במערכת ואינן ניתנות לחריגה - כאן ניתן רק להחמיר אותן." />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile icon={Layers} accent="bg-sky-100 text-sky-700" label="קבוצות לפוסט" value={MAX_GROUPS_PER_POST} sub="תקרה קבועה - פרסום גדול יותר מפוצל אוטומטית" />
        <StatTile icon={Gauge} accent="bg-violet-100 text-violet-700" label="פוסטים ביום" value={MAX_POSTS_PER_DAY} sub={`בפועל: ${settings.dailyPublishLimit} (ניתן להחמיר למטה)`} />
        <StatTile icon={Timer} accent="bg-amber-100 text-amber-700" label="מרווח בין פוסטים" value={`${BATCH_STAGGER_MINUTES} דק'`} sub="פיזור אוטומטי בין פוסטים של אותו פרסום" />
      </div>

      <Card className="rounded-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-5 w-5 text-[var(--t22-teal)]" /> מודול הפרסום</CardTitle>
          <CardDescription>המגבלות מקטינות את הסיכון לחסימת החשבון המחובר.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 p-4">
            <div>
              <p className="font-semibold text-[var(--text-strong)]">מודול פעיל</p>
              <p className="text-sm text-[var(--text-muted)]">מתג חירום - כיבוי עוצר את כל הפרסום המתוזמן מיידית</p>
            </div>
            <Switch checked={settings.active} onCheckedChange={(checked) => update({ active: checked })} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>מגבלת פרסומים ביום</Label>
              <Input type="number" min={1} max={MAX_POSTS_PER_DAY} value={settings.dailyPublishLimit} onChange={(e) => update({ dailyPublishLimit: Number(e.target.value) })} />
              <p className="text-xs text-[var(--text-muted)]">מקסימום {MAX_POSTS_PER_DAY}</p>
            </div>
            <div className="space-y-1.5">
              <Label>מקסימום קבוצות בפוסט בודד</Label>
              <Input type="number" min={1} max={MAX_GROUPS_PER_POST} value={settings.maxGroupsPerRun} onChange={(e) => update({ maxGroupsPerRun: Number(e.target.value) })} />
              <p className="text-xs text-[var(--text-muted)]">מקסימום {MAX_GROUPS_PER_POST}</p>
            </div>
            <div className="space-y-1.5">
              <Label>השהיה מינימלית בין קבוצות (שניות)</Label>
              <Input type="number" min={0} value={settings.delayMinSeconds} onChange={(e) => update({ delayMinSeconds: Number(e.target.value) })} />
            </div>
            <div className="space-y-1.5">
              <Label>השהיה מקסימלית בין קבוצות (שניות)</Label>
              <Input type="number" min={0} value={settings.delayMaxSeconds} onChange={(e) => update({ delayMaxSeconds: Number(e.target.value) })} />
            </div>
            <div className="space-y-1.5">
              <Label>מקסימום דקות לריצה בודדת</Label>
              <Input type="number" min={1} value={settings.maxRunDurationMinutes} onChange={(e) => update({ maxRunDurationMinutes: Number(e.target.value) })} />
            </div>
          </div>

          {message && <p className={message.ok ? "rounded-xl bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800" : "rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-800"}>{message.text}</p>}

          <Button onClick={save} disabled={saving} className="gap-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            שמור הגדרות
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
