"use client"

import React, { useState, useRef, useEffect } from "react"
import Image from "next/image"
import { Send, Loader2, Sparkles, Paperclip, FileText } from "lucide-react"
import {
  buildAvigdorPayload,
  getAvigdorChatErrorMessage,
  readAvigdorChatReply,
} from "@/lib/avigdor-chat-helpers"
import { pageContextFromPath } from "@/lib/avigdor-page-context"

type ChatMessage = {
  role: "user" | "assistant"
  content: string
  time?: string
}

const nowTime = () =>
  new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })

// 🦁 פאנל ה-AI הפנימי "אביגדור" - עמודה קבועה בצד שמאל של המסך, תמיד פתוחה וזמינה לשיחה.
// אותה אישיות/מוח כמו הבוט הטלפוני של החברה, כאן לשימוש הצוות הפנימי בתוך ה-CRM:
// חיפוש משרות/מועמדים בשפה חופשית + העלאת קורות חיים לניתוח אוטומטי והמלצת משרות.
export function AvigdorAiPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content: "היי, אני אביגדור 🦁 תגיד לי איזו משרה אתה צריך (ובאיזה איזור), תבקש ממני למצוא מועמד מתאים, או פשוט תעלה לי קובץ קורות חיים 📎 ואני אנתח אותו, אשמור אותו במערכת ואמליץ לך על המשרות הכי מתאימות.",
      time: nowTime(),
    },
  ])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragCounter = useRef(0)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
  }, [messages, loading])

  const pushAssistant = (content: string) =>
    setMessages(prev => [...prev, { role: "assistant", content, time: nowTime() }])

  const sendMessage = async () => {
    const text = input.trim()
    if (!text || loading) return

    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: text, time: nowTime() }]
    setMessages(nextMessages)
    setInput("")
    setLoading(true)

    try {
      const payload = buildAvigdorPayload(
        messages.map((m) => ({ role: m.role, content: m.content })),
        text,
        pageContextFromPath(window.location.pathname),
      )
      const res = await fetch("/api/avigdor-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        // מציגים סיבת שגיאה אמיתית בעברית מהשרת, לא הודעה כללית.
        const data = await res.json().catch(() => null)
        pushAssistant(
          typeof data?.errorHe === "string" && data.errorHe.trim()
            ? data.errorHe
            : getAvigdorChatErrorMessage(res.status),
        )
        return
      }
      pushAssistant(await readAvigdorChatReply(res))
    } catch (err) {
      pushAssistant(
        err instanceof Error && err.message
          ? err.message
          : "הייתה בעיה בתקשורת עם השרת, נסה שוב בבקשה.",
      )
    } finally {
      setLoading(false)
    }
  }

  // 📎 העלאת קורות חיים → ניתוח, שמירה במערכת והמלצת משרות (דרך /api/upload)
  const handleFile = async (file: File) => {
    if (!file || loading) return
    setMessages(prev => [...prev, { role: "user", content: `📎 העליתי קובץ: ${file.name}`, time: nowTime() }])
    setLoading(true)
    try {
      const form = new FormData()
      form.append("file", file)
      form.append("forceUpdate", "true") // עדכן מועמד קיים במקום לחסום על כפילות

      const res = await fetch("/api/upload", { method: "POST", body: form })
      const data = await res.json()

      if (!res.ok || data?.success === false) {
        pushAssistant(data?.error || data?.message || "לא הצלחתי לעבד את הקובץ. נסה קובץ PDF או תמונה ברורה.")
        return
      }

      const cand = data.candidate || {}
      const name = cand.name && cand.name !== "לא זוהה" ? cand.name : "המועמד"
      const title = cand.currentTitle && cand.currentTitle !== "לא זוהה" ? cand.currentTitle : null
      const city = cand.city && cand.city !== "לא זוהה" ? cand.city : null
      const matches: Array<{ title: string; employer?: string; location?: string }> = data.matchingPositions || []

      // 🆕 זיהוי כפילות זהה למערכת ההעלאה ההמונית:
      // createdCandidate=false → המועמד כבר קיים ועודכן הכרטיס הקיים (בלי ליצור כפילות)
      const isExisting = data.createdCandidate === false
      const details = [title, city].filter(Boolean).join(", ")

      let reply: string
      if (isExisting) {
        reply = `סיימתי לנתח את קורות החיים ✅\n${name} כבר קיים/ת אצלנו במערכת — עדכנתי את הכרטיס הקיים בקובץ החדש (לא נוצרה כפילות)`
      } else {
        reply = `סיימתי לנתח את קורות החיים ✅\nהוספתי את ${name} כמועמד/ת חדש/ה במערכת`
      }
      if (details) {
        reply += ` (${details})`
      }
      reply += ".\n\n"

      if (matches.length > 0) {
        reply += `מצאתי ${matches.length} משרות שיכולות להתאים לו:\n`
        reply += matches
          .slice(0, 5)
          .map((m, i) => `${i + 1}. ${m.title}${m.employer ? " – " + m.employer : ""}${m.location ? " (" + m.location + ")" : ""}`)
          .join("\n")
        reply += "\n\nרוצה שאמצא עוד? תגיד לי תחום או עיר ואחפש."
      } else {
        reply += "לא מצאתי כרגע משרות פעילות שתואמות מספיק. תגיד לי תחום/עיר ואחפש ידנית."
      }

      pushAssistant(reply)
    } catch {
      pushAssistant("הייתה בעיה בהעלאת הקובץ, נסה שוב בבקשה.")
    } finally {
      setLoading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  // 🖐️ תמיכה בגרירת קובץ קורות חיים ישירות לפאנל (drag & drop)
  const isFileDrag = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types || []).includes("Files")

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!isFileDrag(e) || loading) return
    dragCounter.current += 1
    setDragActive(true)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (isFileDrag(e) && !loading) e.dataTransfer.dropEffect = "copy"
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current -= 1
    if (dragCounter.current <= 0) {
      dragCounter.current = 0
      setDragActive(false)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current = 0
    setDragActive(false)
    if (loading) return
    const file = e.dataTransfer.files?.[0]
    if (file) handleFile(file)
  }

  return (
    <aside
      dir="rtl"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="t22-avigdor hidden xl:flex flex-col w-[min(260px,17.6vw)] h-full flex-shrink-0 relative overflow-hidden ml-[min(1.6cm,2.8vw)]
        border-r border-[var(--sb-border)]"
      style={{ background: 'var(--sb-bg)' }}
    >
      {/* 🖐️ שכבת גרירה - מופיעה כשגוררים קובץ מעל הפאנל */}
      {dragActive && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3
          bg-[var(--sb-bg)]/90 backdrop-blur-sm border-2 border-dashed border-[var(--sb-accent)] rounded-lg m-2 pointer-events-none">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center bg-[#0891B2]">
            <FileText className="h-8 w-8 text-white" />
          </div>
          <div className="text-[var(--sb-text-active)] text-[15px] font-semibold text-center px-4">
            שחרר כאן ואביגדור ינתח
          </div>
          <div className="text-slate-400 text-[12px] text-center px-4">
            PDF, Word או תמונה של קורות חיים
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center gap-2.5 h-28 px-3.5 border-b border-[var(--sb-border)] flex-shrink-0 relative z-10">
        <div className="relative w-[72px] h-[72px] flex-shrink-0">
          <Image src="/logo-22jobs-clean.png" alt="אביגדור" width={72} height={72} className="object-contain w-full h-full drop-shadow-lg" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[18px] font-bold text-[var(--sb-text-active)] leading-tight">
            אביגדור
            <Sparkles className="h-4 w-4 text-slate-400" />
          </div>
          <div className="text-[12px] text-[#10B981] font-medium flex items-center gap-1.5 mt-0.5">
            <span className="w-2 h-2 rounded-full bg-[#10B981] inline-block" />
            זמין לשיחה
          </div>
        </div>
      </div>

      {/* Messages - סגנון וואטסאפ: בועות עם "זנב", חותמת זמן וקיבוץ לפי שולח */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-4 scrollbar-none relative z-10">
        {messages.map((m, i) => {
          const isUser = m.role === "user"
          const prev = messages[i - 1]
          const sameSender = prev && prev.role === m.role
          return (
            <div
              key={i}
              className={`flex ${isUser ? "justify-start" : "justify-end"} ${sameSender ? "mt-1.5" : "mt-4"}`}
            >
              <div
                className={`flex flex-col max-w-[80%] overflow-hidden px-3.5 py-2.5 ${
                  isUser
                    ? "bg-[#0E7490] rounded-2xl rounded-tr-md"
                    : "bg-[var(--sb-bubble-bg)] border border-[var(--sb-border)] rounded-2xl rounded-tl-md"
                }`}
              >
                <span
                  className={`text-[13.5px] leading-[1.65] whitespace-pre-wrap break-words text-right ${
                    isUser ? "text-white" : "text-[var(--sb-bubble-text)]"
                  }`}
                >
                  {m.content}
                </span>
                {m.time && (
                  <span className={`self-start text-[10px] mt-1 leading-none ${isUser ? "text-cyan-100/80" : "text-slate-400"}`}>
                    {m.time}
                  </span>
                )}
              </div>
            </div>
          )
        })}
        {loading && (
          <div className="flex justify-end mt-4">
            <div className="rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[var(--sb-bubble-text)] flex items-center gap-2 bg-[var(--sb-bubble-bg)] border border-[var(--sb-border)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-[13px]">אביגדור עובד על זה...</span>
            </div>
          </div>
        )}
      </div>

      {/* Input */}
      <div className="p-3 border-t border-[var(--sb-border)] flex-shrink-0 relative z-10">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.doc,.docx,.rtf,.txt,.odt,image/*"
          className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f) }}
        />
        <div className="flex items-center gap-1.5 bg-[var(--sb-input-bg)] border border-[var(--sb-border)] rounded-xl px-2 py-1.5 focus-within:border-[var(--sb-accent)] transition-colors">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
            title="העלה קורות חיים"
            className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 text-slate-500 hover:text-[var(--sb-text-active)] hover:bg-[var(--sb-hover-bg)] disabled:opacity-40 transition-colors"
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <input
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") sendMessage() }}
            placeholder="שאל את אביגדור..."
            style={{ backgroundColor: 'transparent', color: 'var(--sb-text-active)', WebkitTextFillColor: 'var(--sb-text-active)', borderColor: 'transparent' }}
            className="flex-1 min-w-0 bg-transparent text-[13.5px] placeholder:text-slate-400 outline-none px-1 py-1.5"
          />
          <button
            onClick={sendMessage}
            disabled={loading || !input.trim()}
            className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 text-white disabled:opacity-40 transition-opacity"
            style={{ background: '#0891B2' }}
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={loading}
          className="mt-2 w-full flex items-center justify-center gap-1.5 text-[11.5px] text-slate-500 hover:text-[var(--sb-text-active)] disabled:opacity-40 transition-colors text-center leading-tight"
        >
          <FileText className="h-3.5 w-3.5 flex-shrink-0" />
          גרור או העלה קורות חיים להמלצת משרות אוטומטית
        </button>
      </div>
    </aside>
  )
}
