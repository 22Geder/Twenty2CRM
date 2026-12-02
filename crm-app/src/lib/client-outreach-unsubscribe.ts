/**
 * יצירה ואימות של קישור הסרה חתום (HMAC-SHA256) למיילים יוצאים, כדי שכל ליד יוכל
 * להסיר את עצמו בלחיצה אחת בלי שאף אחד יוכל לזייף הסרה של כתובת אחרת.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

function getUnsubscribeSecret(): string {
  return process.env.NEXTAUTH_SECRET || 'dev-client-outreach-unsubscribe-secret'
}

export function createUnsubscribeToken(email: string): string {
  const normalized = email.trim().toLowerCase()
  return createHmac('sha256', getUnsubscribeSecret())
    .update(`client-outreach-unsub:${normalized}`)
    .digest('base64url')
}

export function verifyUnsubscribeToken(email: string, token: string): boolean {
  if (!email || !token) return false
  const expected = createUnsubscribeToken(email)
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(token.trim())
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

export function buildUnsubscribeUrl(email: string, baseUrl?: string): string {
  const base = (baseUrl || process.env.NEXTAUTH_URL || 'https://twenty2crm-production.up.railway.app').replace(
    /\/+$/,
    ''
  )
  const normalized = email.trim().toLowerCase()
  const token = createUnsubscribeToken(normalized)
  return `${base}/api/client-leads/unsubscribe?email=${encodeURIComponent(normalized)}&token=${encodeURIComponent(token)}`
}
