import { describe, it, expect } from "vitest"
import { detectIsraeliCityInText, looksLikeJobRelatedGroup, matchGroupsToCity } from "../facebook-city-match"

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

  it("לא מתייג שכונות/קודים קצרים כמו אותיות בודדות כעיר (באג שתוקן - כל טקסט עברי מכיל י/ט)", () => {
    expect(detectIsraeliCityInText("Coolink")).toBeNull()
    expect(detectIsraeliCityInText("קבוצת מכירות ושירות ללקוחות")).toBeNull()
    expect(detectIsraeliCityInText("עדכונים ותוכן כללי לחברים")).toBeNull()
  })

  it("מזהה עיר רק כביטוי עצמאי בגבולות מילה, לא כתת-מחרוזת בתוך מילה אחרת", () => {
    // "גת" הוא יישוב אמיתי, אבל "דיגיטל" לא אמור להיחשב כהתאמה
    expect(detectIsraeliCityInText("קבוצת שיווק דיגיטלי ומדיה")).toBeNull()
  })

  it("מזהה עיר גם כשמילת יחס עברית נדבקת לה ישירות (ב/ל/מ/ו/ה/כ/ש ללא רווח)", () => {
    expect(detectIsraeliCityInText("דרושים - עבודות בחיפה והסביבה")).toBe("חיפה")
    expect(detectIsraeliCityInText("משרות לאשדוד והסביבה")).toBe("אשדוד")
    expect(detectIsraeliCityInText("דירות מרמת גן למכירה")).toBe("רמת גן")
    expect(detectIsraeliCityInText("עבודה ושבתל אביב וגם במרכז")).toBe("תל אביב")
    // ודא שגם עיר שמתחילה באחת מאותיות היחס עצמן עדיין מזוהה נכון ללא קידומת (אין רווח לפניה)
    expect(detectIsraeliCityInText("קבוצת דרושים באר שבע והדרום")).toBe("באר שבע")
  })
})

describe("looksLikeJobRelatedGroup", () => {
  it("מזהה קבוצות דרושים/גיוס לפי מילות מפתח בעברית, אנגלית ורוסית", () => {
    expect(looksLikeJobRelatedGroup("דרושים! עבודות באזור תל אביב")).toBe(true)
    expect(looksLikeJobRelatedGroup("משרות חיפה והקריות")).toBe(true)
    expect(looksLikeJobRelatedGroup("Jobs in Tel Aviv - Hiring Now")).toBe(true)
    expect(looksLikeJobRelatedGroup("Работа в Израиле - Вакансии")).toBe(true)
  })

  it("מחזיר false לקבוצות כלליות/לא קשורות לדרושים", () => {
    expect(looksLikeJobRelatedGroup("לוח מודעות כללי - קנייה ומכירה")).toBe(false)
    expect(looksLikeJobRelatedGroup("Dog Lovers Israel")).toBe(false)
    expect(looksLikeJobRelatedGroup("")).toBe(false)
    expect(looksLikeJobRelatedGroup(null)).toBe(false)
  })
})

describe("matchGroupsToCity", () => {
  const groups = [
    { id: "1", city: "תל אביב", isJobRelated: true },
    { id: "2", city: "חיפה", isJobRelated: true },
    { id: "3", city: null, isJobRelated: true },
    { id: "4", city: "תל אביב", isJobRelated: true },
    { id: "5", city: "תל אביב", isJobRelated: false }, // לא קבוצת דרושים - לא אמורה להיבחר אוטומטית
  ]

  it("מחזיר רק קבוצות דרושים עם התאמה מדויקת לעיר המשרה", () => {
    const result = matchGroupsToCity(groups, "תל אביב")
    expect(result.exact.sort()).toEqual(["1", "4"])
  })

  it("מחזיר תוצאה ריקה כשאין עיר למשרה", () => {
    expect(matchGroupsToCity(groups, null)).toEqual({ exact: [] })
  })

  it("מתייחס לקבוצה ללא isJobRelated כברירת מחדל ככלולה (תאימות לאחור)", () => {
    const legacyGroups = [{ id: "9", city: "תל אביב" }]
    expect(matchGroupsToCity(legacyGroups, "תל אביב").exact).toEqual(["9"])
  })
})

describe("detectIsraeliCityInText - עיר לפני שכונה", () => {
  it("'לוד - אזור תעשייה' מזוהה כלוד ולא כשכונה גנרית", () => {
    expect(detectIsraeliCityInText("לוד - אזור תעשייה")).toBe("לוד")
  })
  it("'מפעל באזור התעשייה של אשדוד' -> אשדוד", () => {
    expect(detectIsraeliCityInText("מפעל באזור התעשייה של אשדוד")).toBe("אשדוד")
  })
})
