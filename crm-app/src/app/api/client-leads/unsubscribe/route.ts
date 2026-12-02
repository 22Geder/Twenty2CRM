import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { verifyUnsubscribeToken } from "@/lib/client-outreach-unsubscribe"

export const runtime = "nodejs"

function htmlPage(title: string, message: string, ok: boolean): NextResponse {
  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} | 22JOBS</title>
</head>
<body style="margin:0;padding:40px 16px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;text-align:center;">
    <h1 style="margin:0 0 12px;font-size:22px;color:${ok ? "#0f172a" : "#b91c1c"};">${title}</h1>
    <p style="margin:0;font-size:15px;line-height:1.6;color:#475569;">${message}</p>
  </div>
</body>
</html>`
  return new NextResponse(html, {
    status: ok ? 200 : 400,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  })
}

async function handleUnsubscribe(request: NextRequest): Promise<NextResponse> {
  const email = (request.nextUrl.searchParams.get("email") || "").trim().toLowerCase()
  const token = (request.nextUrl.searchParams.get("token") || "").trim()

  if (!email || !verifyUnsubscribeToken(email, token)) {
    return htmlPage("קישור לא תקין", "קישור ההסרה אינו תקין או שפג תוקפו.", false)
  }

  const now = new Date()
  const timestamp = now.toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" })

  const existing = await prisma.clientLead.findUnique({ where: { email } }).catch(() => null)
  if (existing) {
    const noteLine = `[${timestamp}] הוסר מרשימת התפוצה בלחיצה על קישור ההסרה`
    const notes = [existing.notes, noteLine].filter(Boolean).join("\n")
    await prisma.clientLead.update({
      where: { email },
      data: {
        status: "not_relevant",
        autoCallEnabled: false,
        notes,
      },
    })
  }

  await prisma.clientEmailOutreachQueueItem.updateMany({
    where: { targetEmail: email, status: "QUEUED" },
    data: { status: "SKIPPED" },
  })

  return htmlPage(
    "הוסרת בהצלחה מרשימת התפוצה",
    "הכתובת הוסרה בהצלחה. לא תקבלו מאיתנו פניות נוספות במייל או בטלפון.",
    true
  )
}

export async function GET(request: NextRequest) {
  return handleUnsubscribe(request)
}

export async function POST(request: NextRequest) {
  return handleUnsubscribe(request)
}