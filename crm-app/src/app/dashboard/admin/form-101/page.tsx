'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { AdminPayrollCalculator, type PayrollSystemUser } from '@/components/admin-payroll-calculator'

const ADMIN_EMAIL = 'office@hr22group.com'

export default function AdminForm101EmployeesPage() {
  const { data: session, status } = useSession()
  const router = useRouter()

  const [users, setUsers] = useState<PayrollSystemUser[]>([])
  const [loading, setLoading] = useState(true)

  const loadUsers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/users')
      if (res.ok) {
        const data = await res.json()
        setUsers(data.users || [])
      }
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (status === 'loading') return
    const isAdmin =
      session?.user?.email === ADMIN_EMAIL || session?.user?.role === 'ADMIN'
    if (!session || !isAdmin) {
      router.replace('/dashboard')
      return
    }
    void loadUsers()
  }, [session, status, router, loadUsers])

  if (status === 'loading' || loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-teal-700" aria-label="טוען טופס 101 וכרטיסי עובדים" />
      </div>
    )
  }

  return <AdminPayrollCalculator users={users} initialTab="employees101" />
}
