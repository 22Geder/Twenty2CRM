"use client"

// רכיבי UI משותפים למודול פרסום בקבוצות פייסבוק - אריח סטטיסטיקה, פקד מקטעים, אווטאר קבוצה, תג תחום, מצב ריק.
// עיצוב לפי premium-ui-design + apple-design-crm: כרטיס אחד = accent אחד, RTL לוגי, רדיוסים 12/16/24, ללא גרדיאנטים.

import Link from "next/link"
import { Image as ImageIcon, Inbox } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { categoryLabel } from "@/lib/facebook-group-category"

export function StatTile({
  icon: Icon,
  accent,
  label,
  value,
  sub,
  action,
  selected,
  onClick,
}: {
  icon: React.ElementType
  accent: string
  label: string
  value: React.ReactNode
  sub?: React.ReactNode
  action?: React.ReactNode
  selected?: boolean
  onClick?: () => void
}) {
  const body = (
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
  )
  const className = cn(
    "rounded-2xl transition-[transform,box-shadow,border-color] duration-200 motion-reduce:transition-none",
    onClick && "cursor-pointer text-start hover:-translate-y-px motion-reduce:hover:translate-y-0",
    selected && "border-[var(--t22-teal)] ring-2 ring-[var(--t22-teal)]/30"
  )
  if (onClick) {
    return (
      <Card className={className} role="button" tabIndex={0} aria-pressed={selected} onClick={onClick} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onClick()}>
        {body}
      </Card>
    )
  }
  return <Card className={className}>{body}</Card>
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T
  onChange: (value: T) => void
  options: Array<{ value: T; label: React.ReactNode; count?: number }>
  className?: string
}) {
  return (
    <div className={cn("inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1", className)} role="tablist">
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition-[background-color,box-shadow] duration-200 motion-reduce:transition-none",
              active ? "bg-white text-[var(--text-strong)] shadow-sm" : "text-[var(--text-muted)] hover:text-[var(--text-strong)]"
            )}
          >
            {option.label}
            {option.count !== undefined && (
              <span className={cn("rounded-md px-1.5 text-xs tabular-nums", active ? "bg-slate-100" : "bg-white/60")}>{option.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function GroupAvatar({ name, imageUrl, size = "md" }: { name: string; imageUrl: string | null; size?: "sm" | "md" | "lg" }) {
  const dims = size === "sm" ? "h-8 w-8 rounded-lg text-xs" : size === "lg" ? "h-14 w-14 rounded-2xl text-lg" : "h-10 w-10 rounded-xl text-sm"
  if (imageUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- תמונות מ-CDN חיצוני של פייסבוק, לא קובץ מקומי
    return <img src={imageUrl} alt="" className={cn("shrink-0 object-cover", dims)} referrerPolicy="no-referrer" loading="lazy" />
  }
  const initial = name.trim().charAt(0)
  return (
    <div className={cn("flex shrink-0 items-center justify-center bg-[var(--t22-teal)]/10 font-semibold text-[var(--t22-teal)]", dims)} aria-hidden>
      {initial || <ImageIcon className="h-4 w-4" />}
    </div>
  )
}

const CATEGORY_TONE: Record<string, string> = {
  SALES: "bg-amber-50 text-amber-700 border-amber-200",
  DRIVERS: "bg-sky-50 text-sky-700 border-sky-200",
  LOGISTICS: "bg-indigo-50 text-indigo-700 border-indigo-200",
  CAREGIVING: "bg-rose-50 text-rose-700 border-rose-200",
  SECURITY: "bg-slate-100 text-slate-700 border-slate-200",
  HITECH: "bg-violet-50 text-violet-700 border-violet-200",
  CUSTOMER_SERVICE: "bg-teal-50 text-teal-700 border-teal-200",
  HOSPITALITY: "bg-orange-50 text-orange-700 border-orange-200",
  CONSTRUCTION: "bg-stone-100 text-stone-700 border-stone-200",
  CLEANING: "bg-cyan-50 text-cyan-700 border-cyan-200",
  EDUCATION: "bg-lime-50 text-lime-700 border-lime-200",
  OFFICE: "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200",
  STUDENTS: "bg-emerald-50 text-emerald-700 border-emerald-200",
  GENERAL: "bg-slate-50 text-slate-600 border-slate-200",
}

export function CategoryBadge({ category, className }: { category: string | null | undefined; className?: string }) {
  const id = category ?? "GENERAL"
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center rounded-md border px-2 text-xs font-medium", CATEGORY_TONE[id] ?? CATEGORY_TONE.GENERAL, className)}>
      {categoryLabel(id)}
    </span>
  )
}

export function EmptyState({ icon: Icon = Inbox, title, description, actionHref, actionLabel }: { icon?: React.ElementType; title: string; description?: string; actionHref?: string; actionLabel?: string }) {
  return (
    <Card className="rounded-2xl border-dashed">
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-[var(--text-muted)]">
          <Icon className="h-6 w-6" />
        </div>
        <p className="font-semibold text-[var(--text-strong)]">{title}</p>
        {description && <p className="max-w-md text-sm text-[var(--text-muted)]">{description}</p>}
        {actionHref && actionLabel && (
          <Button asChild variant="outline" size="sm"><Link href={actionHref}>{actionLabel}</Link></Button>
        )}
      </CardContent>
    </Card>
  )
}

export function PageIntro({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-[var(--text-strong)]">{title}</h2>
        {description && <p className="mt-1 text-sm text-[var(--text-muted)]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
