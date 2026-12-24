const INTERNAL_LOGO_URL = /^\/api\/employers\/logo\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp))$/i
const LOGO_FILENAME = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/i

export function isEmployerLogoFilename(filename: string): boolean {
  return LOGO_FILENAME.test(filename)
}

export function employerLogoUrl(filename: string): string {
  return `/api/employers/logo/${filename}`
}

export function parseEmployerLogoFilename(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const match = INTERNAL_LOGO_URL.exec(url.trim())
  return match ? match[1].toLowerCase() : null
}

export function sanitizeEmployerLogoUrl(logo: unknown): string | null {
  const filename = parseEmployerLogoFilename(logo)
  return filename ? employerLogoUrl(filename) : null
}

export function isSafeCrmLogoSrc(logo?: string | null): boolean {
  return sanitizeEmployerLogoUrl(logo) !== null
}
// לוגו גיבוי ממקור ציבורי רשמי (favicon של אתר החברה) כשלא הועלה לוגו פנימי.
// שימוש פנימי ב-CRM בלבד. מעסיק בלי אתר מאומת נשאר עם אות ראשונה.
const EMPLOYER_PUBLIC_DOMAINS: Array<[string, string]> = [
  ['מזרחי', 'mizrahi-tefahot.co.il'],
  ['EMG', 'ace.co.il'],
  ['UMI', 'umigroup.co.il'],
  ['AVIS', 'avis.co.il'],
  ['לוגיסטיקר', 'logisticare.co.il'],
  ['אוטו חן', 'auto-chen-m.co.il'],
  ['מאיר', 'mct.co.il'],
  ['ברוש', 'broshltd.co.il'],
  ['סלע', 'selabonded.co.il'],
  ['FREESBEE', 'freesbe.com'],
  ['YES', 'yes.co.il'],
  ['נטו', 'neto.org.il'],
  ['טיבון', 'neto.org.il'],
  ['צמרת', 'trn.co.il'],
  ['ארפל', 'arpal.co.il'],
  ['מי עדן', 'meyeden.co.il'],
  ['תדיראן סוללות', 'tadiranbat.com'],
  ['טויוטה', 'toyota.co.il'],
  ['יוניון מוטורס', 'toyota.co.il'],
  ['אפרייט', 'opl.co.il'],
  ['DANLOG', 'danlog.co.il'],
  ['דנלוג', 'danlog.co.il'],
  ['קישרי ים', 'marine-ties.co.il'],
  ['קשרי ים', 'marine-ties.co.il'],
  ['iDigital', 'idigital.co.il'],
  ['MASTERCARR', 'master-car.co.il'],
  ['באולינג', 'bowlingpark.co.il'],
  ['BeFree', 'befree.co.il'],
  ['אושפיר', 'oshfir.co.il'],
  ['דוד וגוליית', 'davidag.co.il'],
  ['צ\'מפיונס', 'championmotors.co.il'],
  ['CHAMPIONS', 'championmotors.co.il'],
  ['גרביטי', 'gravitypark.co.il'],
  ['טחנת האבן', 'stonemillcoop.com'],
  ['אלום אשת', 'alumeshet.co.il'],
  ['אלום עשת', 'alumeshet.co.il'],
  ['טודו', 'tudo.co.il'],
  ['אופאל', 'opalinsurance.co.il'],
  ['שרביט', 'shirbit.co.il'],
  ['שירביט', 'shirbit.co.il'],
]

export function publicEmployerLogoUrl(name?: string | null): string | null {
  const n = (name || '').trim()
  if (!n) return null
  const hit = EMPLOYER_PUBLIC_DOMAINS.find(([key]) => n.toLowerCase().includes(key.toLowerCase()))
  return hit ? `https://www.google.com/s2/favicons?domain=${hit[1]}&sz=128` : null
}
