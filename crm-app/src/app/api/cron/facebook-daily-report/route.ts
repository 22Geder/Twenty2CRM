import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { buildDailyReport } from "@/lib/facebook-daily-report"
import { loadPublishHistory, sendFacebookEmail, notifyFacebookAdmins } from "@/lib/facebook-publish-history"
import { blockState } from "@/lib/facebook-policy"
import { buildAccountContext, accountDailyLimit } from "@/lib/facebook-accounts"
import { startOfIsraelDay } from "@/lib/israel-time"
import { listTeamTasks, teamDay } from "@/lib/facebook-team"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const headers = { "Cache-Control": "private, no-store" }

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return process.env.NODE_ENV !== "production"
  const received = Buffer.from(request.headers.get("X-Cron-Secret") || "")
  const expectedBuf = Buffer.from(expected)
  return expectedBuf.length === received.length && timingSafeEqual(expectedBuf, received)
}

// GET /api/cron/facebook-daily-report - כל ערב ב-21:05: דוח לאבירן (מייל + התראה ב-CRM).
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers })

  try {
    const now = new Date()
    const settings = await prisma.facebookModuleSettings.findFirst({ select: { dailyPublishLimit: true, active: true } })
    const accounts = await prisma.facebookAccount.findMany({ orderBy: { createdAt: "asc" } })
    const teamTasks = await listTeamTasks(teamDay(now))
    const team = teamTasks.map((t) => ({ workerName: t.workerName, status: t.status, comments: t.comments, inquiries: t.inquiries, suitable: t.suitable }))
    let sent = 0
    for (const account of accounts) {
      const context = buildAccountContext(accounts, account.id)
      if (!context) continue
      const rows = await prisma.facebookPublishLog.findMany({
        where: { group: { accountId: account.id }, createdAt: { gte: startOfIsraelDay(now) } },
        orderBy: { createdAt: "asc" },
        select: { status: true, errorMessage: true, createdAt: true, group: { select: { name: true } }, post: { select: { label: true } } },
      })
      const state = blockState(await loadPublishHistory(account.id, now), now, accountDailyLimit(context, settings?.dailyPublishLimit))
      // חשבון משני בלי פעילות ובלי עצירה - לא שולחים עליו דוח
      if (rows.length === 0 && !state.stoppedUntil && !context.isPrimary) continue
      const report = buildDailyReport(rows, { date: now, ...state, manualOnly: settings?.active === false, ...(context.isPrimary ? { team } : {}) })
      if (await sendFacebookEmail(report.subject, report.text)) sent++
      await notifyFacebookAdmins(report.subject, report.text.slice(0, 1500))
    }
    return NextResponse.json({ ok: true, sent }, { headers })
  } catch (error) {
    console.error("[facebook-daily-report] Failed:", error instanceof Error ? error.message : "unknown")
    return NextResponse.json({ error: "הדוח נכשל" }, { status: 500, headers })
  }
}
