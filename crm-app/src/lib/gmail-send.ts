/**
 * שליחת מייל יוצא דרך Gmail API, באמצעות אותו חיבור OAuth שכבר משמש לסריקת מיילים
 * נכנסים (GmailMailbox). אין צורך ב-App Password/SMTP - נשלח ישירות מהחשבון המחובר.
 *
 * השליחה נעולה לתיבה אחת בלבד (ברירת מחדל office@hr22group.com, ניתן לשינוי דרך
 * CLIENT_OUTREACH_SENDER_EMAIL). אם התיבה הזו לא מחוברת או שהשליחה ממנה נכשלת -
 * המייל לא יוצא. בכוונה אין מעבר לתיבה מחוברת אחרת, כדי שפנייה ללקוח לעולם לא
 * תצא מכתובת שולח לא צפויה.
 */
import { prisma } from "@/lib/prisma"
import { createGmailClient } from "@/lib/gmail-mailboxes"

export interface GmailApiSendOptions {
  to: string
  subject: string
  html: string
  text?: string
  fromName?: string
  unsubscribeUrl?: string
}

const DEFAULT_OUTREACH_SENDER_EMAIL = "office@hr22group.com"

/** כתובת השולח היחידה המותרת לפניות ללקוחות. */
export function getOutreachSenderEmail(): string {
  return (process.env.CLIENT_OUTREACH_SENDER_EMAIL || DEFAULT_OUTREACH_SENDER_EMAIL).trim().toLowerCase()
}

/** מחזיר את כתובת השולח אם התיבה שלה מחוברת ופעילה, אחרת null. */
export async function getActiveGmailSenderAddress(): Promise<string | null> {
  const mailbox = await prisma.gmailMailbox.findFirst({
    where: { active: true, email: getOutreachSenderEmail() },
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
    ...(options.unsubscribeUrl
      ? {
          headers: {
            "List-Unsubscribe": `<${options.unsubscribeUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }
      : {}),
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

/** שולח מייל דרך Gmail API מתיבת השולח הנעולה בלבד. זורק שגיאה אם היא לא מחוברת או שהשליחה נכשלה. */
export async function sendViaGmailApi(options: GmailApiSendOptions): Promise<{ sentFrom: string }> {
  const senderEmail = getOutreachSenderEmail()
  const mailbox = await prisma.gmailMailbox.findFirst({
    where: { active: true, email: senderEmail },
  })
  if (!mailbox) {
    throw new Error(`התיבה ${senderEmail} לא מחוברת - יש לחבר אותה בעמוד הגדרת Gmail`)
  }

  const from = `"${options.fromName || "22JOBS"}" <${mailbox.email}>`
  const raw = await buildRawMessage(from, options)

  const gmail = createGmailClient(mailbox.refreshToken)
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } })

  return { sentFrom: mailbox.email }
}
