import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { redirect } from "next/navigation"
import { TopNavbar } from "@/components/top-navbar"
import { Sidebar } from "@/components/sidebar"
import { AvigdorAiPanel } from "@/components/avigdor-ai-panel"

// פאנל אביגדור מוסתר מהממשק לכל המשתמשים לפי בקשת אבירן (24.12.2026):
// העבודה עם ה־AI נעשית מול Muse, כולל העלאת קורות חיים.
// הקוד והנתונים של אביגדור נשמרים במלואם; להחזרת הפאנל שנו ל־true.
const SHOW_AVGIDOR_PANEL = false

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getServerSession(authOptions)

  if (!session) {
    redirect("/login")
  }

  return (
    <div className="t22-dashboard-shell flex h-screen h-[100dvh] overflow-hidden" dir="rtl">
      {/* Sidebar — part of flex flow, not fixed/overlay */}
      <Sidebar />
      
      {/* Main content — scrolls independently, never under the sidebar */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 relative" style={{ background: 'var(--app-bg)' }}>
        <TopNavbar />
        <main
          className="flex-1 overflow-y-auto p-4 md:p-6 relative z-10"
          style={{ background: 'transparent' }}
        >
          <div className="max-w-[1400px] mx-auto relative z-10">
            {children}
          </div>
        </main>
      </div>

      {/* פאנל AI פנימי - אביגדור, מוסתר לפי SHOW_AVGIDOR_PANEL */}
      {SHOW_AVGIDOR_PANEL && <AvigdorAiPanel />}
    </div>
  )
}
