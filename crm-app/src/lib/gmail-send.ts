/**
 * שליחת מייל יוצא דרך Gmail API, באמצעות אותו חיבור OAuth שכבר משמש לסריקת מיילים
 * נכנסים (GmailMailbox). אין צורך ב-App Password/SMTP - נשלח ישירות מהחשבון המחובר.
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

/** מחזיר את כתובת המייל המחוברת שתשמש לשליחה, או null אם אין חיבור פעיל. */
export async function getActiveGmailSenderAddress(): Promise<string | null> {
  const mailbox = await prisma.gmailMailbox.findFirst({
    where: { active: true },
    orderBy: { createdAt: "asc" },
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

/** שולח מייל דרך Gmail API מהחשבון המחובר הפעיל. זורק שגיאה אם אין חיבור. */
export async function sendViaGmailApi(options: GmailApiSendOptions): Promise<{ sentFrom: string }> {
  const mailbox = await prisma.gmailMailbox.findFirst({
    where: { active: true },
    orderBy: { createdAt: "asc" },
  })
  if (!mailbox) {
    throw new Error("אין חשבון Gmail מחובר לשליחה (יש לחבר דרך הגדרות סריקת מיילים)")
  }

  const from = `"${options.fromName || "22JOBS"}" <${mailbox.email}>`
  const raw = await buildRawMessage(from, options)

  const gmail = createGmailClient(mailbox.refreshToken)
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } })

  return { sentFrom: mailbox.email }
}
