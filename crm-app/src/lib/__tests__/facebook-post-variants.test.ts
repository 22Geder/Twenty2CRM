import { describe, it, expect } from "vitest"
import { buildJobPostVariant, cleanSpam, variantCandidates, TITLE_VARIANTS, BODY_VARIANTS, CONTACT_VARIANTS } from "../facebook-post-variants"
import { textSimilarity } from "../facebook-policy"

const position = {
  title: "מלגזן דחוף ביותר!!! - סלע לוגיסטיקה",
  description: "ניסיון במלגזת היגש\nעבודה עם מסופון\nרישיון מלגזה בתוקף\nהגעה עצמאית\nארוחות חמות\nwww.example.com",
  location: "אשדוד",
  salaryRange: "שכר מעולה 50 ₪ לשעה",
  employmentType: "full-time",
  workHours: "06:00-16:00",
  benefits: "מתנות בחגים",
  transportation: null,
  employerName: "סלע לוגיסטיקה",
}

const v = (title = 0, body = 0, contact = 0, shuffle = 1) => ({ title, body, contact, shuffle })

describe("cleanSpam", () => {
  it("מסיר 'דחוף', סימני קריאה, אותיות גדולות, אימוג'י אזעקה והבטחות מוגזמות", () => {
    const out = cleanSpam("🚨 דחוף ביותר!!! שכר מטורף ARGENT NOW 🔥 JB-589")
    expect(out).not.toMatch(/דחוף|!!|🚨|🔥|מטורף|ARGENT|JB-/)
    expect(cleanSpam("עבודה עם WMS")).toContain("WMS")
  })
})

describe("buildJobPostVariant", () => {
  it("בלי שם מעסיק, בלי 'דחוף', עם 22JOBS, תחום ועיר", () => {
    for (let title = 0; title < TITLE_VARIANTS; title++) {
      for (let body = 0; body < BODY_VARIANTS; body++) {
        const text = buildJobPostVariant(position, v(title, body))
        expect(text).not.toMatch(/סלע|דחוף|!!|example\.com/)
        expect(text).toContain("22JOBS")
        expect(text).toContain("אשדוד")
        expect(text).toContain("לוגיסטיקה ומחסן")
      }
    }
  })

  it("לפחות 5 כותרות שונות ו-3 גופים שונים", () => {
    const titles = new Set(Array.from({ length: TITLE_VARIANTS }, (_, i) => buildJobPostVariant(position, v(i)).split("\n")[0]))
    expect(titles.size).toBeGreaterThanOrEqual(5)
    const bodies = new Set(Array.from({ length: BODY_VARIANTS }, (_, i) => buildJobPostVariant(position, v(0, i))))
    expect(bodies.size).toBeGreaterThanOrEqual(3)
  })

  it("4 פורמטים לקשר: טלפון / וואטסאפ בלי מספר / קישור / תגובות", () => {
    const phone = buildJobPostVariant(position, v(0, 0, 0))
    const noNumber = buildJobPostVariant(position, v(0, 0, 1))
    const link = buildJobPostVariant(position, v(0, 0, 2))
    const comments = buildJobPostVariant(position, v(0, 0, 3))
    expect(phone).toContain("0507358667")
    expect(noNumber).toContain("וואטסאפ")
    expect(noNumber).not.toMatch(/0507358667|wa\.me/)
    expect(link).toContain("https://wa.me/972507358667")
    expect(comments).toContain("כתבו בתגובות ואחזור אליכם")
    expect(comments).not.toMatch(/0507358667|wa\.me/)
  })

  it("וריאציות שונות של אותה משרה שונות מספיק כדי לא להיות 'אותו טקסט'", () => {
    expect(textSimilarity(buildJobPostVariant(position, v(0, 0, 0, 1)), buildJobPostVariant(position, v(3, 1, 0, 5)))).toBeLessThan(0.85)
  })

  it("variantCandidates: כל השילובים, בסדר אקראי", () => {
    const list = variantCandidates(() => 0.5)
    expect(list).toHaveLength(TITLE_VARIANTS * BODY_VARIANTS * CONTACT_VARIANTS)
    expect(new Set(list.map((x) => `${x.title}${x.body}${x.contact}`)).size).toBe(list.length)
  })
})
