"use client"

// כרטיס סיפור מועמד — רק מה שעוזר למגייס להחליט מהר: מי הוא באמת,
// רישיונות עם הוכחה, משמרות/פיזית, והיסטוריה עם סימון לא־להציע־שוב.
// אם אין story ואין היסטוריה — לא מוצג כלום, בלי עומס.
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { candidateHistory, parseCandidateCardStory } from "@/lib/candidate-card-summary"
import { AlertTriangle, Briefcase, Clock, History, Sparkles } from "lucide-react"
import Link from "next/link"

export function CandidateStoryCard({ candidate }: { candidate: any }) {
  const story = parseCandidateCardStory(candidate?.aiProfile)
  const history = candidateHistory(candidate?.applications)
  if (!story && !history.length) return null

  return (
    <Card className="mb-6 rounded-2xl border border-slate-200 bg-white shadow-none" dir="rtl">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <Sparkles className="h-5 w-5 text-orange-500" />
          הסיפור של המועמד
          {story?.needsReview && (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700">
              <AlertTriangle className="ml-1 h-3 w-3" />
              חלק מהפרטים לבדיקה
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {story?.summaryHe && <p className="text-sm leading-6 text-slate-700">{story.summaryHe}</p>}

        {story && (
          <div className="flex flex-wrap gap-2">
            {story.mainRole && (
              <Badge className="bg-slate-900 text-white hover:bg-slate-900">
                <Briefcase className="ml-1 h-3 w-3" />
                תפקיד עיקרי: {story.mainRole}
              </Badge>
            )}
            {story.domains.map((d) => (
              <Badge key={d.name} variant="secondary" className="bg-slate-100 text-slate-700">
                {d.name}{d.years !== null ? ` · ${d.years} שנים` : ""}
              </Badge>
            ))}
            {story.physicalWork !== "unknown" && (
              <Badge variant="outline" className="border-slate-200 text-slate-700">
                עבודה פיזית: {story.physicalWork === "yes" ? "כן" : "לא"}
              </Badge>
            )}
            {story.shifts && (
              <Badge variant="outline" className="border-slate-200 text-slate-700">
                <Clock className="ml-1 h-3 w-3" />
                משמרות: {story.shifts}
              </Badge>
            )}
          </div>
        )}

        {story && story.licenses.length > 0 && (
          <ul className="space-y-1 text-sm text-slate-700">
            {story.licenses.map((l) => (
              <li key={l.name} className="break-words">
                <span className="font-medium">רישיון {l.name}</span>
                <span className="text-slate-500"> — הוכחה בקורות החיים: “{l.evidenceQuote}”</span>
              </li>
            ))}
          </ul>
        )}

        {history.length > 0 && (
          <div className="border-t border-slate-100 pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              <History className="h-4 w-4 text-slate-500" />
              היסטוריית תהליך
            </p>
            <ul className="space-y-1.5 text-sm">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-slate-800">{h.title}</span>
                  {h.employer && <span className="text-slate-500">({h.employer})</span>}
                  <Badge variant="outline" className="border-slate-200 text-slate-600">{h.statusHe}</Badge>
                  {h.appliedAt && (
                    <span className="text-xs text-slate-400">
                      {new Date(h.appliedAt).toLocaleDateString("he-IL")}
                    </span>
                  )}
                  {h.doNotReoffer && (
                    <Badge className="bg-red-50 text-red-700 hover:bg-red-50">לא להציע שוב</Badge>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-slate-400">
              משרות מתאימות עם למה מתאים ומה לאמת — ברשימה למטה.{" "}
              <Link href="#matching-positions" className="text-blue-600 hover:underline">למשרות המתאימות</Link>
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
