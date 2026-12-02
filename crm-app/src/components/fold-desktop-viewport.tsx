"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import {
  computeFoldViewportDecision,
  readBrowserFoldMetrics,
} from "@/lib/fold-desktop-viewport"

/**
 * שומר על תצוגת מחשב מלאה (1536px) במכשירים מתקפלים פתוחים (כגון Galaxy Fold 8)
 * גם בעת פתיחה/סגירה חיה של המסך, סיבוב המכשיר, או מעבר בין עמודים ב-Next.js App Router.
 */
export function FoldDesktopViewport() {
  const pathname = usePathname()

  useEffect(() => {
    let lastFoldMode: boolean | null = null
    let timers: number[] = []

    const clearTimers = () => {
      for (const id of timers) window.clearTimeout(id)
      timers = []
    }

    const syncViewport = () => {
      const metrics = readBrowserFoldMetrics(window)
      if (!metrics.isTouchOrMobileDevice) return

      const decision = computeFoldViewportDecision(metrics)
      const root = document.documentElement

      if (decision.isFoldDesktop) {
        if (root.getAttribute("data-fold-desktop") !== "true") {
          root.setAttribute("data-fold-desktop", "true")
        }
      } else if (root.hasAttribute("data-fold-desktop")) {
        root.removeAttribute("data-fold-desktop")
      }

      const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="viewport"]')
      if (metas.length === 0 && document.head) {
        const created = document.createElement("meta")
        created.setAttribute("name", "viewport")
        created.setAttribute("content", decision.viewportContent)
        document.head.appendChild(created)
      } else {
        // מעדכנים את התג רק אם התוכן באמת השתנה — בלי למחוק צמתי DOM של React ובלי לאפס pinch-to-zoom
        for (const meta of metas) {
          if (meta.getAttribute("content") !== decision.viewportContent) {
            meta.setAttribute("content", decision.viewportContent)
          }
        }
      }

      // כשעוברים בין מצב סגור לפתוח, משדרים resize כדי שסרגל הצד ושאר הקומפוננטות יחשבו רוחב מחדש
      if (lastFoldMode !== null && lastFoldMode !== decision.isFoldDesktop) {
        window.requestAnimationFrame(() => {
          window.dispatchEvent(new Event("resize"))
        })
      }
      lastFoldMode = decision.isFoldDesktop
    }

    // ב-One UI של סמסונג עדכון screen.width בעת פתיחת ה-Fold מתבצע לעיתים כ-100–300ms אחרי האירוע הראשון
    const scheduleSync = () => {
      syncViewport()
      clearTimers()
      timers.push(
        window.setTimeout(syncViewport, 120),
        window.setTimeout(syncViewport, 350)
      )
    }

    syncViewport()

    // הגנה מפני דריסת <meta name="viewport"> ע"י Next.js בעת ניווט בין ראוטים
    const headObserver = new MutationObserver(() => {
      syncViewport()
    })
    if (document.head) {
      headObserver.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["content"],
      })
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") scheduleSync()
    }

    window.addEventListener("resize", scheduleSync)
    window.addEventListener("orientationchange", scheduleSync)
    document.addEventListener("visibilitychange", onVisibilityChange)
    window.screen?.orientation?.addEventListener?.("change", scheduleSync)

    const posture = (
      navigator as Navigator & { devicePosture?: EventTarget }
    )?.devicePosture
    posture?.addEventListener?.("change", scheduleSync)

    return () => {
      clearTimers()
      headObserver.disconnect()
      window.removeEventListener("resize", scheduleSync)
      window.removeEventListener("orientationchange", scheduleSync)
      document.removeEventListener("visibilitychange", onVisibilityChange)
      window.screen?.orientation?.removeEventListener?.("change", scheduleSync)
      posture?.removeEventListener?.("change", scheduleSync)
    }
  }, [pathname])

  return null
}
