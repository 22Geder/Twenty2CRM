import { redirect } from 'next/navigation'

type SearchParamsInput = Promise<Record<string, string | string[] | undefined>>

export default async function AdminAttendanceRedirectPage({
  searchParams,
}: {
  searchParams: SearchParamsInput
}) {
  const resolved = await searchParams
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(resolved || {})) {
    if (typeof value === 'string') {
      qs.set(key, value)
    } else if (Array.isArray(value)) {
      for (const item of value) qs.append(key, item)
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  redirect(`/dashboard/admin/hours-report${suffix}`)
}
