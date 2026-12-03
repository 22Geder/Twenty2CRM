"use client"

import { useState } from "react"
import { ClientLeadsTable } from "@/components/client-outreach/leads-table"
import { ClientLeadDiscoveryCard } from "@/components/client-outreach/lead-discovery-card"

export default function ClientOutreachLeadsPage() {
  const [refreshKey, setRefreshKey] = useState(0)

  return (
    <div className="space-y-6">
      <ClientLeadDiscoveryCard onLeadsDiscovered={() => setRefreshKey((k) => k + 1)} />
      <ClientLeadsTable key={refreshKey} mode="leads" />
    </div>
  )
}