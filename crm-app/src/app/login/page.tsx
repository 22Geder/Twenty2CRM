"use client"

import { useEffect, useState } from "react"
import { signIn } from "next-auth/react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Mail, Lock, User, LogIn, UserPlus, AlertTriangle, Building2, ShieldCheck, Sparkles, ArrowLeft } from "lucide-react"
import Image from "next/image"

const CINEMATIC_QUOTES = [
  {
    eyebrow: "22JOBS • RECRUITMENT & HR SYSTEMS",
    headline: "מחברים בין האנשים הנכונים להזדמנויות הגדולות ביותר",
    subline: "מערכת הגיוס וכוח האדם החכמה של ישראל מוכנה לעבודה",
  },
  {
    eyebrow: "22JOBS • TALENT INTELLIGENCE",
    headline: "כל גיוס מוצלח מתחיל בדיוק, במהירות ובראייה אנושית",
    subline: "פותחים עבורך את סביבת העבודה המרכזית של 22JOBS",
  },
  {
    eyebrow: "22JOBS • HUMAN CAPITAL EXCELLENCE",
    headline: "הטכנולוגיה שמאחורי הצוותים המובילים במשק",
    subline: "ניהול מועמדים, משרות והתאמות חכמות במקום אחד",
  },
  {
    eyebrow: "22JOBS • NEXT-GEN HR PLATFORM",
    headline: "בונים קריירות. מחזקים ארגונים. מובילים בתוצאות.",
    subline: "טוען נתונים חיים ומעביר אותך למרכז השליטה",
  },
  {
    eyebrow: "22JOBS • EXECUTIVE RECRUITMENT",
    headline: "יום חדש של הזדמנויות, השמות מדויקות והצלחות חדשות",
    subline: "מיד נכנסים למערכת 22JOBS — גיוס ומערכות כוח אדם",
  },
]

const OFFICE_BACKGROUNDS = [
  "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=2200&q=85",
  "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=2200&q=85",
  "https://images.unsplash.com/photo-1497366811353-6870744d04b2?auto=format&fit=crop&w=2200&q=85",
]

export default function LoginPage() {
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(false)
  const [isRegister, setIsRegister] = useState(false)
  const [error, setError] = useState("")
  const [isLocked, setIsLocked] = useState(false)
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null)
  const [showCinematicIntro, setShowCinematicIntro] = useState(false)
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [introPhase, setIntroPhase] = useState<0 | 1 | 2>(0)
  const [quoteIndex, setQuoteIndex] = useState(0)
  const [bgIndex, setBgIndex] = useState(0)

  useEffect(() => {
    try {
      const lastIndexRaw = window.localStorage.getItem("t22_login_quote_idx")
      const lastIndex = lastIndexRaw !== null ? parseInt(lastIndexRaw, 10) : -1
      const nextIndex = Number.isNaN(lastIndex)
        ? 0
        : (lastIndex + 1) % CINEMATIC_QUOTES.length
      setQuoteIndex(nextIndex)
      window.localStorage.setItem("t22_login_quote_idx", String(nextIndex))
      setBgIndex(nextIndex % OFFICE_BACKGROUNDS.length)
    } catch {
      setQuoteIndex(Math.floor(Math.random() * CINEMATIC_QUOTES.length))
    }
  }, [])

  const finishIntroAndEnter = () => {
    if (!isAuthenticated) {
      setShowCinematicIntro(false)
      return
    }
    router.push("/dashboard")
    router.refresh()
  }

  const triggerAuthenticatedCinematicEntry = () => {
    setIsAuthenticated(true)
    setShowCinematicIntro(true)
    setIntroPhase(0)
  }

  useEffect(() => {
    if (!showCinematicIntro || !isAuthenticated) return

    const phase1Timer = window.setTimeout(() => setIntroPhase(1), 1100)
    const phase2Timer = window.setTimeout(() => setIntroPhase(2), 2600)
    const navTimer = window.setTimeout(() => {
      router.push("/dashboard")
      router.refresh()
    }, 3800)

    return () => {
      window.clearTimeout(phase1Timer)
      window.clearTimeout(phase2Timer)
      window.clearTimeout(navTimer)
    }
  }, [showCinematicIntro, isAuthenticated, router])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError("")

    const formData = new FormData(e.currentTarget)
    const email = formData.get("email") as string
    const password = formData.get("password") as string
    const name = formData.get("name") as string

    try {
      if (isRegister) {
        // Register new user
        const response = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, name }),
        })

        if (!response.ok) {
          const data = await response.json()
          setIsLoading(false)
          setError(data.error || "Registration failed")
          return
        }

        // Auto login after registration
        const result = await signIn("credentials", {
          email,
          password,
          redirect: false,
        })

        if (result?.error) {
          setIsLoading(false)
          setError(result.error)
          return
        }
        
        triggerAuthenticatedCinematicEntry()
      } else {
        // Login existing user
        const result = await signIn("credentials", {
          email,
          password,
          redirect: false,
        })

        if (result?.error) {
          setIsLoading(false)
          
          // 🔒 בדיקת נעילת חשבון
          if (result.error === "ACCOUNT_LOCKED") {
            setIsLocked(true)
            setError("החשבון ננעל! נשלח מייל לאדמין עם קישור שחרור.")
            return
          }

          // ⛔ בדיקת חשבון לא פעיל
          if (result.error === "ACCOUNT_INACTIVE") {
            setError("החשבון שלך לא פעיל. פנה לאדמין להפעלה.")
            return
          }
          
          // בדיקת ניסיונות נותרים
          const failedMatch = result.error.match(/FAILED_ATTEMPT_(\d+)/)
          if (failedMatch) {
            const remaining = parseInt(failedMatch[1])
            setRemainingAttempts(remaining)
            setError(`סיסמה שגויה! נותרו ${remaining} ניסיונות לפני נעילה.`)
            return
          }
          
          setError("אימייל או סיסמה שגויים")
          return
        }
        
        triggerAuthenticatedCinematicEntry()
      }
    } catch (error: any) {
      setIsLoading(false)
      setError(error.message || "משהו השתבש")
    }
  }

  const activeQuote = CINEMATIC_QUOTES[quoteIndex] || CINEMATIC_QUOTES[0]
  const activeOfficeBg = OFFICE_BACKGROUNDS[bgIndex] || OFFICE_BACKGROUNDS[0]

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-slate-950 flex items-center justify-center p-4 md:p-8" dir="rtl">
      {/* רקע משרדים פנורמי עם תנועת עומק עדינה */}
      <div
        className="absolute inset-0 bg-cover bg-center bg-no-repeat office-pan-bg"
        style={{
          backgroundImage: `url('${activeOfficeBg}')`,
        }}
        aria-hidden="true"
      />
      {/* שכבות עומק להבלטת הטקסט והכרטיס */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(115deg, rgba(8, 15, 29, 0.88) 0%, rgba(12, 26, 46, 0.78) 48%, rgba(8, 51, 68, 0.72) 100%)",
        }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(circle at 80% 20%, rgba(8, 145, 178, 0.22) 0%, transparent 45%), radial-gradient(circle at 18% 82%, rgba(14, 116, 144, 0.24) 0%, transparent 50%)",
        }}
        aria-hidden="true"
      />

      {/* פתיח קולנועי אחרי התחברות מוצלחת בלבד */}
      {showCinematicIntro && isAuthenticated && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950 text-white px-6 overflow-hidden cinematic-overlay"
          role="dialog"
          aria-live="polite"
          aria-label="פתיח כניסה למערכת 22JOBS"
        >
          {/* תמונת משרדים קולנועית ברקע הפתיח */}
          <div
            className="absolute inset-0 bg-cover bg-center opacity-20 cinematic-zoom"
            style={{ backgroundImage: `url('${activeOfficeBg}')` }}
            aria-hidden="true"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at center, rgba(8, 145, 178, 0.25) 0%, rgba(2, 6, 23, 0.96) 68%)",
            }}
            aria-hidden="true"
          />

          {/* רשת הייטק עדינה ברקע */}
          <div
            className="absolute inset-0 opacity-20 pointer-events-none"
            style={{
              backgroundImage:
                "linear-gradient(rgba(56, 189, 248, 0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(56, 189, 248, 0.12) 1px, transparent 1px)",
              backgroundSize: "48px 48px",
            }}
            aria-hidden="true"
          />

          {/* פסי קולנוע עליון ותחתון */}
          <div className="absolute top-0 inset-x-0 h-12 bg-black/80 border-b border-white/10 flex items-center justify-center z-20" aria-hidden="true">
            <span className="text-[11px] tracking-[0.28em] text-sky-400/80 font-semibold uppercase">
              AUTHENTICATED • SYSTEM LAUNCH SEQUENCE
            </span>
          </div>
          <div className="absolute bottom-0 inset-x-0 h-16 bg-black/80 border-t border-white/10 flex items-center justify-between px-6 md:px-12 z-20">
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span className="inline-block h-2 w-2 rounded-full bg-[#38BDF8]" />
              <span>22JOBS • גיוס ומערכות כוח אדם</span>
            </div>
            <button
              type="button"
              onClick={finishIntroAndEnter}
              className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 hover:text-white bg-white/10 hover:bg-white/20 border border-white/15 rounded-full px-4 py-2 transition-colors"
            >
              <span>דלג וכנס מיד למערכת</span>
              <ArrowLeft size={14} />
            </button>
          </div>

          {/* תוכן הפתיח הקולנועי עם לוגו 3D מסתובב */}
          <div className="relative z-10 max-w-3xl w-full text-center space-y-7">
            {/* מעטפת לוגו מסתובב בסגנון כניסה למשחק / מערכת עילית */}
            <div className="relative mx-auto w-44 h-44 flex items-center justify-center game-portal-scene">
              {/* הילה חיצונית */}
              <div
                className="absolute inset-0 rounded-full blur-2xl opacity-60"
                style={{
                  background: "radial-gradient(circle, rgba(56, 189, 248, 0.55) 0%, rgba(8, 145, 178, 0.15) 65%, transparent 100%)",
                }}
                aria-hidden="true"
              />
              {/* טבעת חיצונית מסתובבת */}
              <div className="absolute inset-0 rounded-full border-2 border-dashed border-sky-400/50 orbit-ring-cw" aria-hidden="true" />
              {/* טבעת שנייה מסתובבת בכיוון הפוך */}
              <div className="absolute inset-3 rounded-full border-2 border-t-sky-300 border-e-cyan-500/70 border-b-transparent border-s-transparent orbit-ring-ccw" aria-hidden="true" />
              {/* טבעת שלישית פנימית */}
              <div className="absolute inset-6 rounded-full border border-sky-400/35 orbit-ring-tilt" aria-hidden="true" />

              {/* ליבת הלוגו המסתובבת בתלת-ממד */}
              <div className="relative w-28 h-28 rounded-full bg-white p-3 shadow-2xl border-2 border-sky-300/80 flex items-center justify-center logo-3d-spin">
                <Image
                  src="/logo-22jobs-clean.png"
                  alt="22JOBS Logo"
                  width={130}
                  height={130}
                  className="object-contain w-full h-full"
                  priority
                />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs md:text-sm font-semibold tracking-widest uppercase text-[#38BDF8] cinematic-step-1">
                {activeQuote.eyebrow}
              </p>

              <div className="text-base md:text-lg font-bold text-slate-200 cinematic-step-1">
                22JOBS — גיוס ומערכות כוח אדם
              </div>
            </div>

            <div className="min-h-[120px] flex flex-col items-center justify-center px-2">
              {introPhase === 0 && (
                <h2 className="text-2xl md:text-4xl font-bold leading-tight text-white cinematic-text-fade">
                  אימות הושלם בהצלחה • פותח מרכז שליטה
                </h2>
              )}
              {introPhase >= 1 && (
                <div className="space-y-3 cinematic-text-fade">
                  <h2 className="text-2xl md:text-4xl font-bold leading-snug text-white">
                    &ldquo;{activeQuote.headline}&rdquo;
                  </h2>
                  <p className="text-sm md:text-lg text-slate-300 font-normal">
                    {activeQuote.subline}
                  </p>
                </div>
              )}
            </div>

            {/* פס התקדמות קולנועי */}
            <div className="max-w-md mx-auto pt-2 space-y-2">
              <div className="h-1.5 w-full bg-white/15 rounded-full overflow-hidden p-0.5">
                <div className="h-full bg-[#38BDF8] rounded-full cinematic-progress" />
              </div>
              <p className="text-xs text-slate-400 font-semibold tracking-wide">
                {introPhase === 0 && "טוען פרופיל הרשאות ומנוע AI..."}
                {introPhase === 1 && "מסנכרן משרות, מעסיקים ומועמדים..."}
                {introPhase === 2 && "נכנס למערכת 22JOBS..."}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* פריסת מסך ההתחברות: מיתוג משרדים גדולים + כרטיס כניסה */}
      <div className="relative z-10 w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* צד המיתוג והרקע העסקי */}
        <div className="lg:col-span-7 text-white space-y-6 text-center lg:text-start px-2">
          <div className="inline-flex items-center gap-2.5 bg-white/10 backdrop-blur-md border border-white/15 rounded-full px-4 py-2 text-xs md:text-sm font-semibold text-slate-100">
            <Building2 size={16} className="text-[#38BDF8]" />
            <span>EXECUTIVE HR & RECRUITMENT PLATFORM</span>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-center lg:justify-start gap-4">
              <div className="w-20 h-20 md:w-24 md:h-24 rounded-2xl bg-white p-2.5 shadow-lg border border-white/20 flex items-center justify-center shrink-0">
                <Image
                  src="/logo-22jobs-clean.png"
                  alt="22JOBS Logo"
                  width={140}
                  height={140}
                  className="object-contain w-full h-full"
                  priority
                />
              </div>
              <div className="text-start">
                <h1 className="text-4xl md:text-6xl font-bold tracking-tight text-white">
                  22JOBS
                </h1>
                <p className="text-lg md:text-2xl font-semibold text-[#38BDF8] mt-1">
                  גיוס ומערכות כוח אדם
                </p>
              </div>
            </div>

            <p className="text-base md:text-lg text-slate-200 max-w-xl mx-auto lg:mx-0 leading-relaxed pt-2">
              מערכת ה-CRM המרכזית לניהול מועמדים, משרות פתוחות, התאמות AI חכמות ותהליכי גיוס מקצה לקצה עבור החברות המובילות במשק.
            </p>
          </div>

          {/* כרטיס ציטוט מתחלף גם בדף הכניסה */}
          <div className="hidden sm:block max-w-xl mx-auto lg:mx-0 rounded-2xl bg-slate-900/65 backdrop-blur-md border border-white/15 p-5 text-start">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#38BDF8] mb-1.5">
              <Sparkles size={14} />
              <span>השראה יומית לצוות הגיוס</span>
            </div>
            <p className="text-base font-semibold text-white">
              &ldquo;{activeQuote.headline}&rdquo;
            </p>
            <p className="text-xs text-slate-300 mt-1">
              {activeQuote.subline}
            </p>
          </div>

          <div className="hidden md:flex flex-wrap items-center justify-center lg:justify-start gap-6 pt-2 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-[#38BDF8]" />
              <span>גישה מאובטחת לצוות 22JOBS</span>
            </div>
            <div className="flex items-center gap-2">
              <Building2 size={16} className="text-[#38BDF8]" />
              <span>ניהול משרות, מעסיקים ומועמדים בזמן אמת</span>
            </div>
          </div>
        </div>

        {/* כרטיס ההתחברות */}
        <div className="lg:col-span-5 w-full max-w-md mx-auto">
          <Card className="w-full shadow-lg border border-slate-200/90 bg-white rounded-3xl overflow-hidden">
            <CardHeader className="space-y-2 pb-5 border-b border-slate-100">
              <div className="text-center mb-1">
                <span className="inline-block text-xs font-semibold text-[#0891B2] bg-[#0891B2]/10 px-3 py-1 rounded-full">
                  22JOBS • גיוס ומערכות כוח אדם
                </span>
              </div>
              <CardTitle className="text-2xl font-semibold tracking-tight text-center text-slate-900 flex items-center justify-center gap-2">
                {isRegister ? (
                  <>
                    <UserPlus className="text-[#0891B2]" size={22} />
                    הרשמה למערכת
                  </>
                ) : (
                  <>
                    <LogIn className="text-[#0891B2]" size={22} />
                    התחברות למערכת
                  </>
                )}
              </CardTitle>
              <CardDescription className="text-center text-slate-500">
                {isRegister
                  ? "צור חשבון חדש כדי להתחיל לגייס"
                  : "הזן את פרטי ההתחברות שלך לכניסה למערכת"}
              </CardDescription>
            </CardHeader>

            <CardContent className="pt-6">
              <form onSubmit={handleSubmit} className="space-y-5">
                {isRegister && (
                  <div className="space-y-2">
                    <Label htmlFor="name" className="text-slate-700 font-semibold flex items-center gap-2">
                      <User size={16} className="text-slate-400" />
                      שם מלא
                    </Label>
                    <Input
                      id="name"
                      name="name"
                      type="text"
                      placeholder="ישראל ישראלי"
                      required={isRegister}
                      disabled={isLoading || showCinematicIntro}
                      className="h-12 rounded-xl border border-slate-300 focus:border-[#0891B2] focus:ring-4 focus:ring-[#0891B2]/15 transition-colors"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="email" className="text-slate-700 font-semibold flex items-center gap-2">
                    <Mail size={16} className="text-slate-400" />
                    אימייל
                  </Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    placeholder="email@example.com"
                    required
                    disabled={isLoading || showCinematicIntro}
                    className="h-12 rounded-xl border border-slate-300 focus:border-[#0891B2] focus:ring-4 focus:ring-[#0891B2]/15 transition-colors"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password" className="text-slate-700 font-semibold flex items-center gap-2">
                    <Lock size={16} className="text-slate-400" />
                    סיסמה
                  </Label>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    placeholder="••••••••"
                    required
                    disabled={isLoading || showCinematicIntro}
                    className="h-12 rounded-xl border border-slate-300 focus:border-[#0891B2] focus:ring-4 focus:ring-[#0891B2]/15 transition-colors"
                  />
                </div>

                {error && (
                  <div role="alert" className={`${isLocked || (remainingAttempts !== null && remainingAttempts <= 1) ? 'bg-red-50 border-red-500 text-red-700' : 'bg-amber-50 border-amber-500 text-amber-800'} border-e-4 px-4 py-3 rounded-xl animate-shake`}>
                    <div className="flex items-center gap-2">
                      {isLocked ? <Lock size={18} className="shrink-0" /> : <AlertTriangle size={18} className="shrink-0" />}
                      <span className="font-semibold">{error}</span>
                    </div>
                    {isLocked && (
                      <p className="text-sm text-red-600 mt-2">נשלח מייל לאדמין הראשי (office@hr22group.com) עם קישור שחרור</p>
                    )}
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 rounded-xl font-semibold text-base text-white transition-colors bg-[#0891B2] hover:bg-[#0E7490]"
                  disabled={isLoading || isLocked || showCinematicIntro}
                >
                  {isLoading || showCinematicIntro ? (
                    <div className="flex items-center justify-center gap-3">
                      <div className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent"></div>
                      <span>{isRegister ? "נרשם..." : "מתחבר למערכת..."}</span>
                    </div>
                  ) : (
                    <span className="flex items-center justify-center gap-2">
                      {isRegister ? (
                        <>
                          <UserPlus size={20} />
                          הרשמה
                        </>
                      ) : (
                        <>
                          <LogIn size={20} />
                          התחברות למערכת
                        </>
                      )}
                    </span>
                  )}
                </Button>

                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRegister(!isRegister)
                      setError("")
                    }}
                    className="text-[#0E7490] hover:text-[#155E75] font-semibold transition-colors hover:underline text-sm"
                    disabled={isLoading || showCinematicIntro}
                  >
                    {isRegister
                      ? "יש לך כבר חשבון? התחבר כאן"
                      : "אין לך חשבון? הירשם כאן"}
                  </button>
                </div>

                {/* שכחת סיסמה */}
                {!isRegister && (
                  <div className="text-center pt-1">
                    <p className="text-xs text-slate-400">
                      שכחת סיסמה? פנה לאדמין: <a href="mailto:office@hr22group.com" className="text-[#0E7490] hover:underline font-semibold">office@hr22group.com</a>
                    </p>
                    {isLocked && (
                      <p className="text-sm text-red-500 mt-1 font-semibold">
                        החשבון ננעל - נשלח מייל אוטומטי לאדמין לשחרור
                      </p>
                    )}
                  </div>
                )}
              </form>
            </CardContent>
          </Card>

          {/* פוטר */}
          <div className="text-center mt-5 text-slate-300 text-xs">
            <p>© 2026 22JOBS — גיוס ומערכות כוח אדם • כל הזכויות שמורות</p>
          </div>
        </div>
      </div>

      <style jsx>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          25% { transform: translateX(-5px); }
          75% { transform: translateX(5px); }
        }
        .animate-shake {
          animation: shake 0.3s ease-in-out;
        }
        @keyframes office-pan {
          0% { transform: scale(1.03); }
          100% { transform: scale(1.09); }
        }
        .office-pan-bg {
          animation: office-pan 22s ease-in-out infinite alternate;
        }
        @keyframes cinematic-fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .cinematic-overlay {
          animation: cinematic-fade-in 0.35s ease-out forwards;
        }
        @keyframes cinematic-zoom-key {
          from { transform: scale(1.02); }
          to { transform: scale(1.1); }
        }
        .cinematic-zoom {
          animation: cinematic-zoom-key 3.8s ease-out forwards;
        }
        @keyframes cinematic-text-key {
          0% { opacity: 0; transform: translateY(10px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        .cinematic-text-fade {
          animation: cinematic-text-key 0.45s ease-out forwards;
        }
        .cinematic-logo-reveal {
          animation: cinematic-text-key 0.4s ease-out forwards;
        }
        .game-portal-scene {
          perspective: 900px;
        }
        @keyframes orbit-cw {
          0% { transform: rotate(0deg) scale(0.96); }
          50% { transform: rotate(180deg) scale(1.03); }
          100% { transform: rotate(360deg) scale(0.96); }
        }
        @keyframes orbit-ccw {
          0% { transform: rotate(360deg); }
          100% { transform: rotate(0deg); }
        }
        @keyframes orbit-tilt {
          0% { transform: rotateX(55deg) rotateZ(0deg); }
          100% { transform: rotateX(55deg) rotateZ(360deg); }
        }
        @keyframes logo-3d-key {
          0% {
            opacity: 0;
            transform: scale(0.55) rotateY(-180deg);
          }
          35% {
            opacity: 1;
            transform: scale(1.06) rotateY(0deg);
          }
          70% {
            transform: scale(1) rotateY(360deg);
          }
          100% {
            opacity: 1;
            transform: scale(1.02) rotateY(360deg);
          }
        }
        .orbit-ring-cw {
          animation: orbit-cw 4s linear infinite;
        }
        .orbit-ring-ccw {
          animation: orbit-ccw 2.4s linear infinite;
        }
        .orbit-ring-tilt {
          animation: orbit-tilt 3s linear infinite;
        }
        .logo-3d-spin {
          transform-style: preserve-3d;
          animation: logo-3d-key 2.6s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .cinematic-step-1 {
          animation: cinematic-text-key 0.5s ease-out forwards;
        }
        @keyframes cinematic-progress-key {
          0% { width: 0%; }
          100% { width: 100%; }
        }
        .cinematic-progress {
          animation: cinematic-progress-key 3.6s linear forwards;
        }
        @media (prefers-reduced-motion: reduce) {
          .office-pan-bg,
          .cinematic-zoom,
          .cinematic-text-fade,
          .cinematic-logo-reveal,
          .orbit-ring-cw,
          .orbit-ring-ccw,
          .orbit-ring-tilt,
          .logo-3d-spin,
          .cinematic-step-1 {
            animation: none !important;
          }
        }
      `}</style>
    </div>
  );
}
