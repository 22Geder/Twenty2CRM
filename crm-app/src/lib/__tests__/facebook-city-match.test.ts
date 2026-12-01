import { describe, it, expect } from "vitest"
import { detectIsraeliCityInText, matchGroupsToCity } from "../facebook-city-match"

describe("detectIsraeliCityInText", () => {
  it("מזהה עיר ידועה בתוך שם קבוצה חופשי", () => {
    expect(detectIsraeliCityInText("דרושים! עבודות באזור תל אביב והסביבה")).toBe("תל אביב")
    expect(detectIsraeliCityInText("משרות חיפה והקריות")).toBe("חיפה")
    expect(detectIsraeliCityInText("קבוצת עבודה - באר שבע והדרום")).toBe("באר שבע")
  })

  it("מחזיר null עבור טקסט ריק או לא מוגדר", () => {
    expect(detectIsraeliCityInText("")).toBeNull()
    expect(detectIsraeliCityInText(null)).toBeNull()
    expect(detectIsraeliCityInText(undefined)).toBeNull()
  })

  it("מחזיר null כשאין התאמה ודאית ליישוב מוכר", () => {
    expect(detectIsraeliCityInText("VIP Customers Group #42 - Internal Only")).toBeNull()
  })
})

describe("matchGroupsToCity", () => {
  const groups = [
    { id: "1", city: "תל אביב" },
    { id: "2", city: "חיפה" },
    { id: "3", city: null },
    { id: "4", city: "תל אביב" },
  ]

  it("מחזיר רק קבוצות עם התאמה מדויקת לעיר המשרה", () => {
    const result = matchGroupsToCity(groups, "תל אביב")
    expect(result.exact.sort()).toEqual(["1", "4"])
  })

  it("מחזיר תוצאה ריקה כשאין עיר למשרה", () => {
    expect(matchGroupsToCity(groups, null)).toEqual({ exact: [] })
  })
})
