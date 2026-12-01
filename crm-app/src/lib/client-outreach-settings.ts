/**
 * הגדרות ההרצה האוטומטית של גיוס לקוחות (השהיית מיילים / השהיית שיחות).
 * נשמר בטבלת ClientOutreachSetting כמפתח/ערך, כדי שאדמין יוכל לעצור את
 * המערכת מהמסך בלי דיפלוי.
 */
import { prisma } from './prisma'

export const SETTING_EMAIL_PAUSED = 'emailAutomationPaused'
export const SETTING_CALL_PAUSED = 'callAutomationPaused'

export interface OutreachAutomationSettings {
  emailPaused: boolean
  callPaused: boolean
}

export async function getOutreachAutomationSettings(): Promise<OutreachAutomationSettings> {
  const rows = await prisma.clientOutreachSetting.findMany({
    where: { key: { in: [SETTING_EMAIL_PAUSED, SETTING_CALL_PAUSED] } },
  })
  const map = new Map(rows.map((r) => [r.key, r.value]))
  return {
    emailPaused: map.get(SETTING_EMAIL_PAUSED) === 'true',
    callPaused: map.get(SETTING_CALL_PAUSED) === 'true',
  }
}

export async function setOutreachAutomationSettings(
  patch: Partial<OutreachAutomationSettings>
): Promise<OutreachAutomationSettings> {
  const entries: Array<[string, boolean]> = []
  if (patch.emailPaused !== undefined) entries.push([SETTING_EMAIL_PAUSED, patch.emailPaused])
  if (patch.callPaused !== undefined) entries.push([SETTING_CALL_PAUSED, patch.callPaused])

  for (const [key, value] of entries) {
    await prisma.clientOutreachSetting.upsert({
      where: { key },
      create: { key, value: String(value) },
      update: { value: String(value) },
    })
  }
  return getOutreachAutomationSettings()
}
