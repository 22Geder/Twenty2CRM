'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { AdminHoursReportPanel } from '@/components/admin-hours-report-panel'

const ADMIN_EMAIL = 'office@hr22group.com'

type AdminUser = {
  id: string
  name: string
  email: string
}

export default function AdminHoursReportPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-blue-500" />
      </div>
    }>
      <AdminHoursReportContent />
    </Suspense>
  )
}

function AdminHoursReportContent() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()

  const [users, setUsers] = useState<AdminUser[]>([])
  const [loadingUsers, setLoadingUsers] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true)
    try {
      const res = await fetch('/api/admin/users')
      if (!res.ok) throw new Error('אין הרשאה לטעינת משתמשים')
      const data = await res.json()
      setUsers(data.users || [])
    } catch (e: any) {
      setError(e.message || 'שגיאה בטעינת משתמשים')
    } finally {
      setLoadingUsers(false)
    }
  }, [])

  useEffect(() => {
    if (status === 'loading') return
    const role = (session?.user as { role?: string } | undefined)?.role
    const isAdmin = session?.user?.email === ADMIN_EMAIL || role === 'ADMIN'
    if (!session || !isAdmin) {
      router.replace('/dashboard')
      return
    }
    loadUsers()
  }, [session, status, router, loadUsers])

  if (status === 'loading' || loadingUsers) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-blue-500" />
      </div>
    )
  }

  const initialUserId = searchParams.get('userId') || ''
  const initialMonth = searchParams.get('month') || undefined

  return (
    <div dir="rtl" className="space-y-6">
      {error && (
        <div className="no-print rounded-xl bg-red-50 text-red-700 px-4 py-3 text-sm">{error}</div>
      )}
      <AdminHoursReportPanel
        users={users}
        initialUserId={initialUserId}
        initialMonth={initialMonth}
        autoLoad={Boolean(initialUserId && initialMonth)}
      />
    </div>
  )
}
