"use client"

import { useEffect, useRef, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Download, Globe, Loader2, Play, Search, Sparkles, Square, Users } from "lucide-react"
import { BrandLoader } from "@/components/brand-loader"

export interface DiscoveredLeadSummary {
  id: string | null
  name: string | null
  email: string | null
  phone: string | null
  originChannel?: "facebook" | "website"
  sourceUrl?: string
}

interface ClientLeadDiscoveryCardProps {
  onLeadsDiscovered?: (leads: DiscoveredLeadSummary[]) => void
}

export function ClientLeadDiscoveryCard({ onLeadsDiscovered }: ClientLeadDiscoveryCardProps) {
  const [mode, setMode] = useState<"facebook_hiring" | "linkedin_hiring" | "company_lookup" | "web_hiring">("facebook_hiring")
  const [query, setQuery] = useState("")
  const [city, setCity] = useState("")
  const [limit, setLimit] = useState(15)
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState<{ ready: boolean; engineLabel: string } | null>(null)
  const [summary, setSummary] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // איסוף ארצי אוטומטי במנות עד 5,000 חברות (רץ ישירות מתוך ה-CRM ללא כוח אדם/סיעוד/ממשלה)
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchTarget, setBatchTarget] = useState(5000)
  const [batchAdded, setBatchAdded] = useState(0)
  const [batchStatusText, setBatchStatusText] = useState<string | null>(null)
  const stopBatchRef = useRef(false)

  const handleStartNationwideBatch = async () => {
    stopBatchRef.current = false
    setBatchRunning(true)
    setError(null)
    let addedSoFar = 0
    setBatchAdded(0)

    try {
      let queryIndex = 0
      let page = 1

      while (!stopBatchRef.current && addedSoFar < batchTarget) {
        setBatchStatusText(`סורק סקטור ${queryIndex + 1}/50 (עמוד ${page}) — נוספו עד כה ${addedSoFar} חברות חדשות...`)
        const res = await fetch("/api/client-leads/batch-collect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ queryIndex, page }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "שגיאה באיסוף הארצי")
        if (data.done) break

        addedSoFar += data.created || 0
        setBatchAdded(addedSoFar)
        setBatchStatusText(
          `סקטור: ${data.sector} (${queryIndex + 1}/${data.totalQueries}, עמוד ${page}) | נוספו במנה: ${data.created} | סה"כ נוספו: ${addedSoFar} | סה"כ ב-CRM: ${data.totalLeadsInDb}`
        )
        if (data.created > 0) {
          onLeadsDiscovered?.([])
        }

        if (data.hasMorePages && (data.created > 0 || page < 3)) {
          page += 1
        } else {
          queryIndex += 1
          page = 1
        }
      }

      setBatchStatusText(
        stopBatchRef.current
          ? `האיסוף נעצר לבקשתך. נוספו ${addedSoFar} חברות חדשות ישירות לטבלת הלידים.`
          : `האיסוף הארצי הסתיים! נוספו ${addedSoFar} חברות פרטיות חדשות ישירות לטבלת הלידים.`
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה באיסוף הארצי")
    } finally {
      setBatchRunning(false)
    }
  }

  useEffect(() => {
    fetch("/api/client-leads/discover")
      .then((res) => res.json())
      .then((data: { ready?: boolean; engineLabel?: string }) => {
        if (typeof data.ready === "boolean") {
          setStatus({ ready: data.ready, engineLabel: data.engineLabel || "" })
        }
      })
      .catch(() => {})
  }, [])

  const handleRun = async () => {
    if (mode === "company_lookup" && !query.trim()) {
      setError("במצב חיפוש חברה ספציפית יש להזין שם חברה")
      return
    }
    setRunning(true)
    setSummary(null)
    setError(null)
    try {
      const res = await fetch("/api/client-leads/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          query: query.trim(),
          city: city.trim(),
          limit,
          autoSave: true,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "שגיאה בגילוי אוטומטי")

      const discovered: DiscoveredLeadSummary[] = data.leads || []
      onLeadsDiscovered?.(discovered)

      const dupNote = data.skippedDuplicates > 0 ? ` · ${data.skippedDuplicates} כפילויות קיימות דולגו` : ""
      setSummary(
        `מנוע: ${data.engineUsed} | נמצאו ${data.found} תוצאות, נשמרו ${data.created} לידים חדשים${dupNote}.`
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : "שגיאה בהרצת הגילוי האוטומטי")
    } finally {
      setRunning(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 flex-wrap">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-sky-600" />
            גילוי חברות ומגייסים אוטומטי (פייסבוק + אתרים + Gemini AI)
          </CardTitle>
          <CardDescription>
            מאתר לבד פוסטים של &quot;דרושים&quot; בפייסבוק או אתרי חברות מגייסות, מחלץ מיילים וטלפונים, מסנן חברות כוח אדם וכפילויות ושומר ישר כלידים.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {status && (
            <Badge variant={status.ready ? "secondary" : "destructive"}>
              {status.ready ? `מנוע פעיל: ${status.engineLabel}` : "נדרש GEMINI_API_KEY או SERPER_API_KEY"}
            </Badge>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            asChild
            title="ייצוא דומיינים ומיילים קיימים ב-CRM"
          >
            <a href="/api/client-leads/export-exclusions?format=csv" download>
              <Download className="h-4 w-4" />
              ייצוא החרגות (CSV)
            </a>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            size="sm"
            variant={mode === "facebook_hiring" ? "default" : "outline"}
            onClick={() => setMode("facebook_hiring")}
          >
            <Search className="h-4 w-4" />
            פייסבוק + דרושים
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "linkedin_hiring" ? "default" : "outline"}
            onClick={() => setMode("linkedin_hiring")}
          >
            <Globe className="h-4 w-4" />
            לינקדאין (ללא התחברות)
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "company_lookup" ? "default" : "outline"}
            onClick={() => setMode("company_lookup")}
          >
            <Users className="h-4 w-4" />
            חיפוש חברה ספציפית
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "web_hiring" ? "default" : "outline"}
            onClick={() => setMode("web_hiring")}
          >
            <Globe className="h-4 w-4" />
            אתרי חברות מגייסות
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="discovery-query">
              {mode === "company_lookup" ? "שם החברה" : "תחום / תפקיד / שם חברה (אופציונלי)"}
            </Label>
            <Input
              id="discovery-query"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                mode === "company_lookup"
                  ? "לדוגמה: אופק לוגיסטיקה"
                  : "לדוגמה: מחסנאי, מלגזן, נהג, מוסך..."
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="discovery-city">עיר / אזור (אופציונלי)</Label>
            <Input
              id="discovery-city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="לדוגמה: אשדוד, מרכז, חיפה"
            />
          </div>
          <div className="space-y-1.5">
            <Label>כמות יעד</Label>
            <div className="flex items-center gap-2">
              {[10, 15, 25].map((n) => (
                <Button
                  key={n}
                  type="button"
                  size="sm"
                  variant={limit === n ? "default" : "outline"}
                  onClick={() => setLimit(n)}
                >
                  {n}
                </Button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <Button
            type="button"
            onClick={handleRun}
            disabled={running || (status !== null && !status.ready)}
          >
            {running ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                מחפש ומחלץ לידים...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                הפעל גילוי אוטומטי ושמור לידים
              </>
            )}
          </Button>
          <span className="text-xs text-slate-500">
            חברות כוח אדם, לוחות דרושים, רשויות וכפילויות קיימות ב-CRM מסוננים אוטומטית.
          </span>
        </div>

        {running && (
          <BrandLoader
            size="sm"
            title="מחפש ומחלץ לידים חדשים..."
            subtitle="סורק משרות ודרושים, מחלץ פרטי קשר ומסנן כפילויות בזמן אמת"
            rotateTips={false}
            className="py-3"
          />
        )}

        {summary && <p className="text-sm text-emerald-700 font-medium">{summary}</p>}
        {error && <p className="text-sm text-rose-700 font-medium">{error}</p>}

        <div className="border-t pt-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="text-sm font-semibold text-slate-900">
                איסוף ארצי אוטומטי (50 סקטורים ואזורי תעשייה — ללא כוח אדם, ממשלה וסיעוד)
              </p>
              <p className="text-xs text-slate-500">
                סורק אוטומטית אתרי חברות פרטיות בכל הארץ, מחלץ מיילים וניידים ושומר ישר לטבלת הלידים.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {[500, 2000, 5000].map((target) => (
                <Button
                  key={target}
                  type="button"
                  size="sm"
                  variant={batchTarget === target ? "default" : "outline"}
                  disabled={batchRunning}
                  onClick={() => setBatchTarget(target)}
                >
                  עד {target.toLocaleString("he-IL")}
                </Button>
              ))}
              {!batchRunning ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleStartNationwideBatch}
                  disabled={running || (status !== null && !status.ready)}
                >
                  <Play className="h-4 w-4" />
                  התחל איסוף ארצי
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => { stopBatchRef.current = true }}
                >
                  <Square className="h-4 w-4" />
                  עצור ({batchAdded})
                </Button>
              )}
            </div>
          </div>
          {batchStatusText && (
            <p className="text-sm text-sky-800 font-medium">{batchStatusText}</p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
