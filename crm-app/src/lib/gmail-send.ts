/**
 * שליחת מייל יוצא דרך Gmail API, באמצעות אותו חיבור OAuth שכבר משמש לסריקת מיילים
 * נכנסים (GmailMailbox). אין צורך ב-App Password/SMTP - נשלח ישירות מהחשבון המחובר.
 *
 * תומך בכמה תיבות Gmail מחוברות בו-זמנית (active=true): מעדיף תמיד את התיבה
 * שחוברה האחרונה, ואם השליחה ממנה נכשלת (טוקן לא תקין/פג תוקף) - עובר אוטומטית
 * לנסות את התיבה הבאה בתור, כדי שחיבור ישן ושבור לא יחסום חיבור חדש שעובד.
 */
import { prisma } from "@/lib/prisma"
import { createGmailClient } from "@/lib/gmail-mailboxes"

export interface GmailApiSendOptions {
  to: string
  subject: string
  html: string
  text?: string
  fromName?: string
}

/** מחזיר את כתובת המייל המחוברת (העדכנית ביותר) שתשמש לשליחה, או null אם אין חיבור פעיל. */
export async function getActiveGmailSenderAddress(): Promise<string | null> {
  const mailbox = await prisma.gmailMailbox.findFirst({
    where: { active: true },
    orderBy: { createdAt: "desc" },
  })
  return mailbox?.email || null
}

/** בונה הודעת MIME גולמית (עם nodemailer MailComposer, ללא שליחה בפועל) ומקודד ל-base64url. */
function buildRawMessage(from: string, options: GmailApiSendOptions): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const MailComposer = require("nodemailer/lib/mail-composer")
  const mail = new MailComposer({
    from,
    to: options.to,
    subject: options.subject,
    html: options.html,
    text: options.text,
  })

  return new Promise((resolve, reject) => {
    mail.compile().build((err: Error | null, message: Buffer) => {
      if (err) {
        reject(err)
        return
      }
      const raw = message
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "")
      resolve(raw)
    })
  })
}

/**
 * שולח מייל דרך Gmail API, מנסה את התיבה הפעילה העדכנית ביותר קודם, ואם היא
 * נכשלת (טוקן לא תקין/invalid_grant) - עובר לנסות את התיבה הפעילה הבאה. זורק
 * שגיאה מסכמת (כולל כל השגיאות שנאספו) רק אם כל התיבות הפעילות נכשלו.
 */
export async function sendViaGmailApi(options: GmailApiSendOptions): Promise<{ sentFrom: string }> {
  const mailboxes = await prisma.gmailMailbox.findMany({
    where: { active: true },
    orderBy: { createdAt: "desc" },
  })
  if (mailboxes.length === 0) {
    throw new Error("אין חשבון Gmail מחובר לשליחה (יש לחבר דרך הגדרות סריקת מיילים)")
  }

  const errors: string[] = []

  for (const mailbox of mailboxes) {
    try {
      const from = `"${options.fromName || "22JOBS"}" <${mailbox.email}>`
      const raw = await buildRawMessage(from, options)

      const gmail = createGmailClient(mailbox.refreshToken)
      await gmail.users.messages.send({ userId: "me", requestBody: { raw } })

      return { sentFrom: mailbox.email }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "שגיאה לא ידועה"
      errors.push(`${mailbox.email}: ${reason}`)
    }
  }

  throw new Error(`כל חשבונות ה-Gmail המחוברים נכשלו בשליחה: ${errors.join(" | ")}`)
}
