"use client"

// באנר אזהרה קבוע בכל דפי מודול הפייסבוק כשהטייס האוטומטי פעיל - שהמשתמש תמיד ידע שפרסום רץ ברקע
// ושהתקרות של פייסבוק נאכפות ע"י המערכת.

import { useEffect, useState } from "react"
import Link from "next/link"
import { Bot, AlertTriangle } from "lucide-react"
import { MAX_GROUPS_PER_POST, MAX_POSTS_PER_DAY, DEFAULT_DELAY_MIN_SECONDS, DEFAULT_DELAY_MAX_SECONDS, CONTINUOUS_PUBLISH_MINUTES, REST_BREAK_MINUTES, PUBLISH_WINDOW_START_HOUR, PUBLISH_WINDOW_END_HOUR } from "@/lib/facebook-limits"

type AutopilotState = { enabled: boolean; moduleActive: boolean; republishAfterDays: number } | null

export function AutopilotBanner() {
  const [state, setState] = useState<AutopilotState>(null)

  useEffect(() => {
    let cancelled = false
    fetch("/api/facebook/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d?.settings) return
        setState({ enabled: Boolean(d.settings.autopilotEnabled), moduleActive: Boolean(d.settings.active), republishAfterDays: d.settings.autopilotRepublishAfterDays ?? 3 })
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  if (!state || !state.enabled || !state.moduleActive) return null

  return (
    <div role="status" className="flex flex-col gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
          <Bot className="h-4 w-4" />
        </span>
        <div>
          <p className="font-semibold">פרסום אוטומטי פעיל</p>
          <p className="text-xs text-amber-800">
            המערכת מפרסמת לבד משרות חדשות ואז את השאר (כל {state.republishAfterDays} ימים), בקבוצות רלוונטיות בלבד —
            כל משרה יוצאת ל-{MAX_GROUPS_PER_POST} הקבוצות הגדולות ביותר (עיר + תחום), עד {MAX_POSTS_PER_DAY} פרסומים ביום לפי כללי פייסבוק (כל קבוצה = פרסום אחד). קצב אנושי: {DEFAULT_DELAY_MIN_SECONDS}–{DEFAULT_DELAY_MAX_SECONDS} שניות בין קבוצות, ואחרי {CONTINUOUS_PUBLISH_MINUTES} דקות הפסקה של {REST_BREAK_MINUTES} דקות. פועל רק בין {String(PUBLISH_WINDOW_START_HOUR).padStart(2, "0")}:00 ל-{PUBLISH_WINDOW_END_HOUR}:00 (שעון ישראל). אפשר להוסיף פרסום ידני בכל רגע — הוא תמיד קודם.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3 text-xs">
        <span className="inline-flex items-center gap-1 text-amber-800"><AlertTriangle className="h-3.5 w-3.5" /> לא לחרוג מהמגבלות</span>
        <Link href="/dashboard/facebook-groups/settings" className="font-semibold underline-offset-2 hover:underline">הגדרות</Link>
      </div>
    </div>
  )
}
