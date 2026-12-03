"use client"

import { useEffect, useState } from "react"
import Image from "next/image"

const DEFAULT_TIPS = [
  "מנתח נתונים ומסנכרן רשומות בזמן אמת...",
  "מחבר בין המועמדים המתאימים ביותר למשרות הפתוחות...",
  "מפעיל מנוע התאמות חכם של 22JOBS...",
  "טוען סביבת גיוס ומערכות כוח אדם...",
]

export interface BrandLoaderProps {
  /** כותרת ראשית מתחת ללוגו */
  title?: string
  /** תת-כותרת קבועה או מתחלפת */
  subtitle?: string
  /** האם להחליף משפטי סטטוס אוטומטית בזמן ההמתנה */
  rotateTips?: boolean
  /** גודל הלוגו והטבעות */
  size?: "sm" | "md" | "lg"
  /** האם להציג במרכז מסך מלא של הדשבורד */
  fullScreen?: boolean
  /** מחלקות CSS נוספות */
  className?: string
}

export function BrandLoader({
  title = "22JOBS — גיוס ומערכות כוח אדם",
  subtitle,
  rotateTips = true,
  size = "md",
  fullScreen = false,
  className = "",
}: BrandLoaderProps) {
  const [tipIndex, setTipIndex] = useState(0)

  useEffect(() => {
    if (!rotateTips || subtitle) return
    const timer = window.setInterval(() => {
      setTipIndex((prev) => (prev + 1) % DEFAULT_TIPS.length)
    }, 2400)
    return () => window.clearInterval(timer)
  }, [rotateTips, subtitle])

  const activeSubtitle = subtitle || DEFAULT_TIPS[tipIndex]

  const dimensions = {
    sm: {
      wrapper: "w-20 h-20",
      core: "w-13 h-13 p-1.5",
      img: 52,
      titleClass: "text-sm font-semibold",
      subClass: "text-xs",
    },
    md: {
      wrapper: "w-28 h-28",
      core: "w-18 h-18 p-2",
      img: 76,
      titleClass: "text-base font-bold",
      subClass: "text-xs md:text-sm",
    },
    lg: {
      wrapper: "w-36 h-36",
      core: "w-24 h-24 p-2.5",
      img: 104,
      titleClass: "text-lg md:text-xl font-bold",
      subClass: "text-sm",
    },
  }[size]

  return (
    <div
      dir="rtl"
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center text-center select-none ${
        fullScreen ? "min-h-[65vh] w-full py-12 px-4" : "py-8 px-4"
      } ${className}`}
    >
      {/* מעטפת 3D עם טבעות מסתובבות ולוגו 22JOBS */}
      <div
        className={`relative flex items-center justify-center mb-4 ${dimensions.wrapper}`}
        style={{ perspective: "900px" }}
      >
        {/* הילה רכה על הרקע הבהיר */}
        <div
          className="absolute inset-0 rounded-full blur-xl opacity-70"
          style={{
            background:
              "radial-gradient(circle, rgba(8, 145, 178, 0.28) 0%, rgba(56, 189, 248, 0.12) 60%, transparent 100%)",
          }}
          aria-hidden="true"
        />

        {/* טבעת חיצונית מקווקוות מסתובבת */}
        <div
          className="absolute inset-0 rounded-full border-2 border-dashed border-[#0891B2]/45 t22-orbit-cw"
          aria-hidden="true"
        />

        {/* טבעת אמצעית מסתובבת בכיוון הפוך */}
        <div
          className="absolute inset-2 rounded-full border-2 border-t-[#0891B2] border-e-[#38BDF8] border-b-transparent border-s-transparent t22-orbit-ccw"
          aria-hidden="true"
        />

        {/* טבעת פנימית תלת-ממדית */}
        <div
          className="absolute inset-4 rounded-full border border-[#0891B2]/30 t22-orbit-tilt"
          aria-hidden="true"
        />

        {/* ליבת הלוגו המסתובבת בתלת-ממד */}
        <div
          className={`relative rounded-full bg-white shadow-md border border-slate-200/90 flex items-center justify-center t22-logo-3d-spin ${dimensions.core}`}
        >
          <Image
            src="/logo-22jobs-clean.png"
            alt="22JOBS Logo"
            width={dimensions.img}
            height={dimensions.img}
            className="object-contain w-full h-full"
            priority
          />
        </div>
      </div>

      {/* כותרת ותת-כותרת */}
      <div className="space-y-1 max-w-md">
        <p className={`${dimensions.titleClass} text-slate-900 tracking-tight`}>
          {title}
        </p>
        {activeSubtitle && (
          <p className={`${dimensions.subClass} text-slate-500 font-normal transition-opacity duration-200`}>
            {activeSubtitle}
          </p>
        )}
      </div>

      <style jsx>{`
        @keyframes t22-orbit-cw-key {
          0% {
            transform: rotate(0deg) scale(0.97);
          }
          50% {
            transform: rotate(180deg) scale(1.03);
          }
          100% {
            transform: rotate(360deg) scale(0.97);
          }
        }
        @keyframes t22-orbit-ccw-key {
          0% {
            transform: rotate(360deg);
          }
          100% {
            transform: rotate(0deg);
          }
        }
        @keyframes t22-orbit-tilt-key {
          0% {
            transform: rotateX(55deg) rotateZ(0deg);
          }
          100% {
            transform: rotateX(55deg) rotateZ(360deg);
          }
        }
        @keyframes t22-logo-3d-loop {
          0% {
            transform: rotateY(0deg) scale(1);
          }
          45% {
            transform: rotateY(360deg) scale(1.04);
          }
          55% {
            transform: rotateY(360deg) scale(1);
          }
          100% {
            transform: rotateY(360deg) scale(1);
          }
        }
        .t22-orbit-cw {
          animation: t22-orbit-cw-key 4.2s linear infinite;
        }
        .t22-orbit-ccw {
          animation: t22-orbit-ccw-key 2.4s linear infinite;
        }
        .t22-orbit-tilt {
          animation: t22-orbit-tilt-key 3.1s linear infinite;
        }
        .t22-logo-3d-spin {
          transform-style: preserve-3d;
          animation: t22-logo-3d-loop 3.2s cubic-bezier(0.22, 1, 0.36, 1) infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .t22-orbit-cw,
          .t22-orbit-ccw,
          .t22-orbit-tilt,
          .t22-logo-3d-spin {
            animation: none !important;
          }
        }
      `}</style>
    </div>
  )
}
