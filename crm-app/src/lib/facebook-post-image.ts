// תמונה ממותגת 22JOBS לכל פוסט משרה: 3 תבניות ברוטציה (כחול / כתום / אדום), מרונדרות ב-Chromium של הפרסום.
// הפונט העברי מוטמע מהריפו - ב-Chromium של Railway אין פונטים עבריים.

import type { BrowserContext } from "playwright"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { cleanJobTitle } from "./facebook-post-variants"

export const IMAGE_TEMPLATES = ["blue", "orange", "red"] as const
export type ImageTemplate = (typeof IMAGE_TEMPLATES)[number]

const THEMES: Record<ImageTemplate, { bg: string; accent: string; ink: string; layout: "top" | "side" | "frame" }> = {
  blue: { bg: "#0b3d91", accent: "#f97316", ink: "#ffffff", layout: "top" },
  orange: { bg: "#ffffff", accent: "#c2410c", ink: "#0b3d91", layout: "side" },
  red: { bg: "#b91c1c", accent: "#ffffff", ink: "#ffffff", layout: "frame" },
}

/** `previous` - תבניות שכבר שימשו לאחרונה (למשרה / לפוסט הקודם) ולכן לא ייבחרו. */
export function pickImageTemplate(previous: (string | null | undefined)[], rng: () => number = Math.random): ImageTemplate {
  const free = IMAGE_TEMPLATES.filter((t) => !previous.includes(t))
  const pool = free.length > 0 ? free : IMAGE_TEMPLATES.filter((t) => t !== previous[0])
  return pool[Math.floor(rng() * pool.length) % pool.length]
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

export type ImageFields = { title: string; city: string; field: string; employerName?: string | null }

export function buildImageHtml(fields: ImageFields, template: ImageTemplate, fontBase64: string): string {
  const t = THEMES[template]
  const title = escapeHtml(cleanJobTitle({ title: fields.title, location: fields.city, employerName: fields.employerName }))
  const size = title.length > 40 ? 72 : title.length > 22 ? 92 : 118
  const frame = t.layout === "frame" ? `border:28px solid ${t.accent};` : t.layout === "side" ? `border-right:80px solid ${t.accent};` : `border-top:80px solid ${t.accent};`
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><style>
@font-face{font-family:Heebo;src:url(data:font/ttf;base64,${fontBase64}) format('truetype');font-weight:100 900}
*{margin:0;padding:0;box-sizing:border-box}
body{width:1080px;height:1350px;font-family:Heebo,sans-serif;background:${t.bg};color:${t.ink};${frame}
display:flex;flex-direction:column;justify-content:space-between;padding:90px}
.brand{font-size:64px;font-weight:900;direction:ltr;text-align:right}
.tag{font-size:40px;font-weight:600;opacity:.9}
h1{font-size:${size}px;font-weight:900;line-height:1.15;overflow-wrap:anywhere}
.city{font-size:64px;font-weight:700;margin-top:36px}
.cta{font-size:46px;font-weight:700;border-top:6px solid ${t.layout === "top" ? t.accent : t.ink};padding-top:40px}
</style></head><body>
<div><div class="brand">22JOBS</div><div class="tag">משרה פתוחה · ${escapeHtml(fields.field)}</div></div>
<div><h1>${title}</h1>${fields.city ? `<div class="city">${escapeHtml(fields.city)}</div>` : ""}</div>
<div class="cta">לפרטים – הגיבו לפוסט או שלחו הודעה</div>
</body></html>`
}

let fontCache: string | null = null

export async function renderPostImage(context: BrowserContext, fields: ImageFields, template: ImageTemplate): Promise<string> {
  fontCache ??= (await readFile(path.join(process.cwd(), "assets", "fonts", "Heebo.ttf"))).toString("base64")
  const page = await context.newPage()
  try {
    await page.setViewportSize({ width: 1080, height: 1350 })
    await page.setContent(buildImageHtml(fields, template, fontCache), { waitUntil: "load" })
    await page.evaluate(() => document.fonts.ready)
    const file = path.join(tmpdir(), `fb-post-${randomUUID()}.png`)
    await page.screenshot({ path: file })
    return file
  } finally {
    await page.close()
  }
}
