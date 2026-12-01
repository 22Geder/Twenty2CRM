import { describe, it, expect } from 'vitest'
import {
  DEFAULT_TWILIO_WHATSAPP_FROM,
  RECONTACT_TEST_PHONE,
  buildRecontactMessage,
  buildTestMessage,
  getRecontactDateWindow,
  getTwilioSmsFrom,
  getTwilioWhatsAppFrom,
  getWhatsAppCooldownDate,
  isTwilioConfigured,
  maskPhone,
  normalizeMobileForWhatsApp,
} from '../recontact-whatsapp'

describe('getRecontactDateWindow', () => {
  it('מחזיר חלון מלפני שנה עד לפני חודשיים', () => {
    const now = new Date('2026-09-08T12:00:00.000Z')
    const { from, to } = getRecontactDateWindow(now)
    expect(from.toISOString()).toBe('2025-09-08T12:00:00.000Z')
    expect(to.toISOString()).toBe('2026-07-08T12:00:00.000Z')
  })
})

describe('getWhatsAppCooldownDate', () => {
  it('מחשב 14 ימים אחורה', () => {
    const now = new Date('2026-09-08T00:00:00.000Z')
    expect(getWhatsAppCooldownDate(now, 14).toISOString()).toBe('2026-08-25T00:00:00.000Z')
  })
})

describe('normalizeMobileForWhatsApp', () => {
  it('מנרמל נייד ישראלי', () => {
    expect(normalizeMobileForWhatsApp('054-547-8667')).toBe('972545478667')
    expect(normalizeMobileForWhatsApp('+972-54-547-8667')).toBe('972545478667')
    expect(normalizeMobileForWhatsApp('972545478667')).toBe('972545478667')
  })

  it('דוחה מספרים לא תקינים', () => {
    expect(normalizeMobileForWhatsApp('')).toBeNull()
    expect(normalizeMobileForWhatsApp(null)).toBeNull()
    expect(normalizeMobileForWhatsApp('031234567')).toBeNull()
    expect(normalizeMobileForWhatsApp('123')).toBeNull()
  })
})

describe('buildRecontactMessage', () => {
  it('כולל שם ושאלת חיפוש עבודה', () => {
    const msg = buildRecontactMessage('דני כהן')
    expect(msg).toContain('דני כהן')
    expect(msg).toContain('מחפש/ת עבודה')
    expect(msg).toContain('שלח/י 0')
  })
})

describe('buildTestMessage', () => {
  it('מציין שזו בדיקה בלבד', () => {
    expect(buildTestMessage()).toContain('ניסיון')
    expect(buildTestMessage()).toContain('שלח/י 0')
  })
})

describe('isTwilioConfigured', () => {
  it('דוחה placeholders', () => {
    expect(isTwilioConfigured('your_account_sid_here', 'your_auth_token_here')).toBe(false)
    expect(isTwilioConfigured('ACreal', 'real-token')).toBe(true)
  })
})

describe('test phone', () => {
  it('מנרמל את מספר הבדיקה', () => {
    expect(normalizeMobileForWhatsApp(RECONTACT_TEST_PHONE)).toBe('972505229520')
  })
})

describe('maskPhone', () => {
  it('מסתיר את רוב הספרות', () => {
    expect(maskPhone('972545478667')).toBe('****8667')
  })
})

describe('getTwilioWhatsAppFrom', () => {
  it('משתמש במספר של אביגדור כברירת מחדל', () => {
    expect(getTwilioWhatsAppFrom('', '')).toBe(DEFAULT_TWILIO_WHATSAPP_FROM)
    expect(getTwilioWhatsAppFrom(undefined, undefined)).toBe('whatsapp:+97233822232')
  })

  it('מוסיף קידומת whatsapp אם חסרה', () => {
    expect(getTwilioWhatsAppFrom('+97233822232')).toBe('whatsapp:+97233822232')
  })
})

describe('getTwilioSmsFrom', () => {
  it('מסיר קידומת whatsapp', () => {
    expect(getTwilioSmsFrom(undefined, 'whatsapp:+97233822232')).toBe('+97233822232')
  })
})
