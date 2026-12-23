// טעינת יומן הפרסום בצורה שכללי facebook-policy.ts מבינים, ודיוור התראות/דוחות לאבירן.

import { prisma } from "@/lib/prisma"
import { sendCrmEmail } from "@/lib/email-sender"
import { getResendFromEmail } from "@/lib/env"
import type { PolicyLog } from "@/lib/facebook-policy"

const HISTORY_DAYS = 30

export type HistoryLog = PolicyLog & { content: string | null; imageRef: string | null }

export async function loadPublishHistory(accountId: string, now: Date = new Date()): Promise<HistoryLog[]> {
  const rows = await prisma.facebookPublishLog.findMany({
    where: {
      group: { accountId },
      OR: [{ createdAt: { gte: new Date(now.getTime() - HISTORY_DAYS * 24 * 60 * 60 * 1000) } }, { errorMessage: "GROUP_BANNED" }],
    },
    orderBy: { createdAt: "desc" },
    select: { status: true, errorMessage: true, createdAt: true, groupId: true, content: true, imageRef: true, postId: true, post: { select: { positionId: true } } },
  })
  return (rows ?? []).map((r) => ({
    status: r.status,
    errorMessage: r.errorMessage,
    createdAt: r.createdAt,
    groupId: r.groupId,
    content: r.content,
    imageRef: r.imageRef,
    jobKey: r.post?.positionId ?? r.postId,
  }))
}

export function facebookReportRecipients(): string[] {
  return (process.env.FACEBOOK_REPORT_EMAIL || "office@hr22group.com")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean)
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)

export async function sendFacebookEmail(subject: string, text: string): Promise<boolean> {
  try {
    await sendCrmEmail({
      from: `"22JOBS CRM" <${getResendFromEmail()}>`,
      to: facebookReportRecipients(),
      subject,
      html: `<div dir="rtl" style="font-family:Arial,sans-serif;white-space:pre-line">${escapeHtml(text)}</div>`,
      text,
    })
    return true
  } catch (error) {
    console.error("[facebook-report] Email failed:", error instanceof Error ? error.message : "unknown")
    return false
  }
}

export async function notifyFacebookAdmins(title: string, message: string) {
  const admins = await prisma.user.findMany({ where: { role: "ADMIN", active: true }, select: { id: true } })
  await Promise.all(
    (admins ?? []).map((admin) => prisma.notification.create({ data: { title, message, type: "SYSTEM", userId: admin.id } }).catch(() => {}))
  )
}

/** אזהרה/חסימה - התראה מיידית ב-CRM ובמייל. */
export async function alertFacebookProblem(title: string, message: string) {
  await notifyFacebookAdmins(title, message)
  await sendFacebookEmail(`⚠️ פייסבוק: ${title}`, message)
}

export const SHABBAT_APPROVAL_TYPE = "FACEBOOK_SHABBAT_APPROVAL"

/** אישור זמני לפרסום בשבת/חג (נרשם ממסך ההגדרות). */
export async function isShabbatApproved(now: Date = new Date()): Promise<boolean> {
  const approval = await prisma.notification.findFirst({ where: { type: SHABBAT_APPROVAL_TYPE }, orderBy: { createdAt: "desc" }, select: { data: true } })
  try {
    const until = approval?.data ? new Date(JSON.parse(approval.data).until) : null
    return Boolean(until && until > now)
  } catch {
    return false
  }
}
