/**
 * חיבור "וואטסאפ אוטומטי" - מספר WhatsApp אישי רגיל (לא Twilio Business API),
 * מחובר דרך סריקת QR בדיוק כמו WhatsApp Web. Singleton יחיד לכל תהליך השרת,
 * נשאר מחובר כל עוד השרת רץ (ראה start-with-retry.js - תהליך יחיד שלא נסגר).
 *
 * ⚠️ זה לא ה-WhatsApp Business API הרשמי - ראה CLIENT_OUTREACH_SETUP.md לסיכונים.
 */
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from 'baileys'
import type { WASocket } from 'baileys'
import pino from 'pino'
import { createDbAuthState, clearDbAuthState } from './whatsapp-web-auth-state'

export type WhatsAppWebStatus = 'disconnected' | 'connecting' | 'qr' | 'connected'

interface WhatsAppWebRuntimeState {
  sock: WASocket | null
  status: WhatsAppWebStatus
  qr: string | null
  phoneNumber: string | null
  lastError: string | null
  connecting: boolean
}

const globalForWhatsAppWeb = globalThis as unknown as {
  __whatsappWebState?: WhatsAppWebRuntimeState
}

function getRuntimeState(): WhatsAppWebRuntimeState {
  if (!globalForWhatsAppWeb.__whatsappWebState) {
    globalForWhatsAppWeb.__whatsappWebState = {
      sock: null,
      status: 'disconnected',
      qr: null,
      phoneNumber: null,
      lastError: null,
      connecting: false,
    }
  }
  return globalForWhatsAppWeb.__whatsappWebState
}

const logger = pino({ level: 'silent' })

export function getWhatsAppWebStatus() {
  const state = getRuntimeState()
  return {
    status: state.status,
    qr: state.qr,
    phoneNumber: state.phoneNumber,
    lastError: state.lastError,
  }
}

/** מתחיל חיבור אם אין חיבור פעיל כבר. אפשר לקרוא שוב בבטחה - לא ייפתח חיבור כפול. */
export async function connectWhatsAppWeb(): Promise<void> {
  const state = getRuntimeState()
  if (state.connecting || state.status === 'connected') return
  state.connecting = true
  state.lastError = null

  try {
    const { state: authState, saveCreds } = await createDbAuthState()
    const { version } = await fetchLatestBaileysVersion()

    const sock = makeWASocket({
      version,
      logger,
      auth: {
        creds: authState.creds,
        keys: makeCacheableSignalKeyStore(authState.keys, logger),
      },
      browser: Browsers.ubuntu('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
    })

    state.sock = sock
    state.status = 'connecting'

    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update

      if (qr) {
        state.qr = qr
        state.status = 'qr'
      }

      if (connection === 'open') {
        state.status = 'connected'
        state.qr = null
        state.phoneNumber = sock.user?.id?.split(':')[0] || sock.user?.id?.split('@')[0] || null
        state.lastError = null
        console.log('[whatsapp-web] מחובר ✅', state.phoneNumber)
      }

      if (connection === 'close') {
        const statusCode = (
          lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
        )?.output?.statusCode
        const loggedOut = statusCode === DisconnectReason.loggedOut
        state.status = 'disconnected'
        state.sock = null

        if (loggedOut) {
          state.qr = null
          state.phoneNumber = null
          console.log('[whatsapp-web] נותק (logged out) - נדרשת סריקת QR חדשה')
        } else {
          state.lastError = lastDisconnect?.error?.message || 'התנתק - מנסה להתחבר מחדש'
          console.log('[whatsapp-web] החיבור נפל, מתחבר מחדש...', state.lastError)
          state.connecting = false
          void connectWhatsAppWeb()
        }
      }
    })
  } catch (error) {
    state.status = 'disconnected'
    state.lastError = error instanceof Error ? error.message : 'שגיאה לא ידועה בהתחברות'
    console.error('[whatsapp-web] connect error', error)
  } finally {
    state.connecting = false
  }
}

export async function logoutWhatsAppWeb(): Promise<void> {
  const state = getRuntimeState()
  try {
    await state.sock?.logout()
  } catch {
    // מתעלמים - גם אם logout נכשל (לדוגמה אם כבר מנותק), ממשיכים לנקות מצב מקומי
  }
  state.sock = null
  state.status = 'disconnected'
  state.qr = null
  state.phoneNumber = null
  state.lastError = null
  await clearDbAuthState()
}

/** שולח הודעת טקסט למספר ישראלי מנורמל (972XXXXXXXXX, ללא +). זורק שגיאה אם לא מחובר. */
export async function sendWhatsAppWebText(mobile972: string, text: string): Promise<void> {
  const state = getRuntimeState()
  if (!state.sock || state.status !== 'connected') {
    throw new Error('WhatsApp Web לא מחובר - יש לסרוק QR קודם')
  }
  const jid = `${mobile972}@s.whatsapp.net`
  await state.sock.sendMessage(jid, { text })
}
