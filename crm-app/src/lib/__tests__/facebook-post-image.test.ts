import { describe, it, expect } from "vitest"
import { pickImageTemplate, buildImageHtml, IMAGE_TEMPLATES } from "../facebook-post-image"

describe("תמונות למשרה - 3 תבניות ברוטציה", () => {
  it("לפחות 3 תבניות", () => {
    expect(IMAGE_TEMPLATES.length).toBeGreaterThanOrEqual(3)
  })

  it("לא אותה תמונה כמו הפעם הקודמת של המשרה ולא כמו הפוסט האחרון", () => {
    for (let i = 0; i < 20; i++) {
      const picked = pickImageTemplate(["blue", "orange"], () => i / 20)
      expect(picked).toBe("red")
    }
  })

  it("HTML: כותרת, עיר, 22JOBS, פונט עברי מוטמע, בלי מעסיק", () => {
    const html = buildImageHtml({ title: "מלגזן - סלע", city: "אשדוד", field: "לוגיסטיקה ומחסן", employerName: "סלע" }, "blue", "QUJD")
    expect(html).toContain("מלגזן")
    expect(html).toContain("אשדוד")
    expect(html).toContain("22JOBS")
    expect(html).toContain("base64,QUJD")
    expect(html).toContain('dir="rtl"')
    expect(html).not.toContain("סלע")
  })

  it("מנקה HTML מהנתונים", () => {
    expect(buildImageHtml({ title: "<script>x</script>", city: "", field: "כללי" }, "red", "QUJD")).not.toContain("<script>x")
  })
})
