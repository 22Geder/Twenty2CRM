import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildDeterministicCapiEventId,
  buildMetaCapiEventPayload,
  hashEmailForMeta,
  hashPhoneForMeta,
  normalizeIsraeliPhoneForMeta,
  sendCrmConversionSignalToMeta,
} from '../meta-crm-bridge'

describe('meta-crm-bridge — Meta CAPI + CRM API Integration', () => {
  const originalFetch = globalThis.fetch
  const prevToken = process.env.META_ADS_ACCESS_TOKEN

  afterEach(() => {
    globalThis.fetch = originalFetch
    if (prevToken === undefined) delete process.env.META_ADS_ACCESS_TOKEN
    else process.env.META_ADS_ACCESS_TOKEN = prevToken
  })

  it('מנרמל ומצפין טלפון ישראלי ואימייל ב-SHA-256 לפי תקן Meta CAPI ללא PII גלוי', () => {
    expect(normalizeIsraeliPhoneForMeta('050-7358667')).toBe('972507358667')
    expect(normalizeIsraeliPhoneForMeta('+972 54-547-8667')).toBe('972545478667')
    expect(normalizeIsraeliPhoneForMeta('507358667')).toBe('972507358667')

    const phHash = hashPhoneForMeta('050-7358667')
    expect(phHash).toMatch(/^[a-f0-9]{64}$/)
    expect(phHash).toBe(hashPhoneForMeta('972507358667'))

    const emHash = hashEmailForMeta('  Test@Example.COM ')
    expect(emHash).toMatch(/^[a-f0-9]{64}$/)
    expect(emHash).toBe(hashEmailForMeta('test@example.com'))
  })

  it('בונה אירוע CAPI מלא (Purchase להשמה / Schedule לראיון / Lead לתהליך) עם סיווג תחום וללא שם מעסיק', () => {
    const payload = buildMetaCapiEventPayload({
      stage: 'HIRED',
      candidateId: 'cand-123',
      candidateName: 'דוד כהן',
      phone: '050-1234567',
      email: 'david@example.com',
      city: 'בני דרום',
      positionId: 'pos-99',
      positionTitle: 'מלגזן היגש לסלע לוגיסטיקה',
      positionLocation: 'בני דרום',
    })

    expect(payload).not.toBeNull()
    expect(payload?.event_name).toBe('Purchase')
    const serialized = JSON.stringify(payload)
    // אפס PII גלוי ואפס שם מעסיק (כלל 10)
    expect(serialized).not.toContain('050-1234567')
    expect(serialized).not.toContain('david@example.com')
    expect(serialized).not.toContain('דוד כהן')
    expect(serialized).not.toContain('סלע לוגיסטיקה')

    const customData = payload?.custom_data as Record<string, unknown>
    expect(customData.currency).toBe('ILS')
    expect(customData.value).toBe(1500)
    expect(customData.content_type).toBe('job')
    expect(customData.content_ids).toEqual(['pos-99'])
    expect(customData.content_category).toBe('warehouse_logistics')
    expect(customData.crm_domain).toBe('warehouse_logistics')
    expect(customData.crm_was_dropped).toBe(false)
    expect(customData.job_city).toBe('אשדוד')
  })

  it('מייצר event_id דטרמיניסטי ומאחד IN_PROCESS ו-INTERVIEW כ-Schedule (למניעת כפילויות ב-Meta)', () => {
    const t = Math.floor(new Date('2026-12-06T12:00:00Z').getTime() / 1000)
    const idInterview = buildDeterministicCapiEventId('INTERVIEW', 'cand-1', 'pos-2', t)
    const idInProcess = buildDeterministicCapiEventId('IN_PROCESS', 'cand-1', 'pos-2', t)
    expect(idInterview).toBe(idInProcess)
    expect(idInterview).toBe('crm_schedule_cand-1_pos-2_20261206')

    const inProcessPayload = buildMetaCapiEventPayload({
      stage: 'IN_PROCESS',
      candidateId: 'cand-1',
      phone: '050-1234567',
      positionTitle: 'מלגזן היגש',
      positionLocation: 'אשדוד',
      eventTimeSec: t,
    })
    expect(inProcessPayload?.event_name).toBe('Schedule')
    expect((inProcessPayload?.custom_data as Record<string, unknown>).value).toBe(150)
  })

  it('משדר בהצלחה אירוע CAPI לפיקסל 1945417373524378 ומדלג בבטחה כשאין טוקן', async () => {
    delete process.env.META_ADS_ACCESS_TOKEN
    const skippedRes = await sendCrmConversionSignalToMeta({
      stage: 'INTERVIEW',
      candidateId: 'cand-1',
      phone: '050-1234567',
    })
    expect(skippedRes.ok).toBe(false)
    expect(skippedRes.skipped).toBe(true)

    process.env.META_ADS_ACCESS_TOKEN = 'EAAMOCKTOKENFORCAPITEST123456789'
    const sentUrls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      sentUrls.push(String(input))
      return new Response(JSON.stringify({ events_received: 1, fbtrace_id: 'TRACE123' }), { status: 200 })
    }) as typeof fetch

    const liveRes = await sendCrmConversionSignalToMeta({
      stage: 'INTERVIEW',
      candidateId: 'cand-1',
      phone: '050-1234567',
      positionTitle: 'נציג שירות לקוחות',
      positionLocation: 'אשדוד',
    })
    expect(liveRes.ok).toBe(true)
    expect(liveRes.eventName).toBe('Schedule')
    expect(liveRes.eventsReceived).toBe(1)
    expect(sentUrls[0]).toContain('/1945417373524378/events')
  })
})
