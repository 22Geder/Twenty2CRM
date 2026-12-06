import { describe, expect, it } from "vitest"
import type { ParsedJob } from "../job-import-parser"
import {
  enrichJobsFromEmployerHistory,
  mergeUploadRoleProfiles,
  type HistoricalEmployerPosition,
} from "../job-enrichment"

function makeJob(overrides: Partial<ParsedJob>): ParsedJob {
  return {
    title: "מוכרן",
    location: "ראשון לציון",
    description: "מיקום סניף: ראשון לציון\nאייס: דיפו\nמגייס: יונתן\nתאריך פתיחת המשרה: 4.10.2026",
    requirements: "",
    employmentType: "לא צוין",
    salaryRange: "עד 43 לשעה + בונוסים",
    workHours: "",
    benefits: "",
    transportation: "",
    contactName: "יונתן",
    tags: ["ראשון לציון", "2026", "000", "מוכרן"],
    suggestedTags: [],
    openings: 1,
    originalText: "",
    confidence: 60,
    ...overrides,
  }
}

describe("mergeUploadRoleProfiles — שילוב אקסל + Word באותה העלאה", () => {
  it("משלב תיאור תפקיד, דרישות ותגיות ממסמך Word לתוך שורות אקסל תואמות וסופג תבנית כללית ללא עיר", () => {
    const excelRow1 = makeJob({ title: "קופאית", location: "ראשון לציון", salaryRange: "עד 45" })
    const excelRow2 = makeJob({ title: "קופאיות", location: "חולון", salaryRange: "" })
    const wordRoleProfile = makeJob({
      title: "קופאי/ת – רשת אייס",
      location: "",
      description: "לרשת ACE אייס דרוש/ה קופאי/ת לסניפים בפריסה ארצית.\nהתפקיד כולל ביצוע חשבון ללקוחות ומכירת מוצרי קופה.",
      requirements: "• תודעת שירות גבוהה – חובה\n• ניסיון כקופאי/ת – יתרון",
      salaryRange: "40 ₪ לשעה + בונוסים",
      workHours: "משמרות בוקר וערב",
      benefits: "עובד/ת חברה מהיום הראשון | מתנות בחגים",
      employmentType: "משרה מלאה",
      tags: ["קופאות", "שירות לקוחות", "קמעונאות"],
    })

    const { jobs, mergedCount, absorbedTemplateCount } = mergeUploadRoleProfiles([
      excelRow1,
      excelRow2,
      wordRoleProfile,
    ])

    expect(mergedCount).toBe(2)
    expect(absorbedTemplateCount).toBe(1)
    expect(jobs).toHaveLength(2)

    // שורת ראשון לציון שומרת על המיקום שלה והשכר שלה (עם פורמט תקין) ומקבלת תיאור + דרישות + תגיות נקיות
    expect(jobs[0].location).toBe("ראשון לציון")
    expect(jobs[0].salaryRange).toBe("עד 45 ₪ לשעה")
    expect(jobs[0].description).toContain("ביצוע חשבון ללקוחות")
    expect(jobs[0].requirements).toContain("תודעת שירות גבוהה – חובה")
    expect(jobs[0].tags).toContain("שירות לקוחות")
    expect(jobs[0].tags).not.toContain("2026")
    expect(jobs[0].tags).not.toContain("000")
    expect(jobs[0].enrichedFrom?.source).toBe("upload-doc")

    // שורת חולון שומרת על חולון ומקבלת גם שכר שהיה חסר לה
    expect(jobs[1].location).toBe("חולון")
    expect(jobs[1].salaryRange).toBe("40 ₪ לשעה + בונוסים")
  })

  it("שומר משרת Word שיש לה עיר ספציפית משלה ולא מוחק אותה", () => {
    const excelRow = makeJob({ title: "מחסנאי", location: "רמלוד", salaryRange: "עד 50" })
    const specificWordJob = makeJob({
      title: "נציגת שירות לקוחות דיגיטלי",
      location: "אשדוד",
      description: "דרוש/ה נציג/ת שירות לקוחות דיגיטלי בצ׳אט ובוואטסאפ למוקד באשדוד, טיפול בפניות לקוחות ותיאום אספקות.",
      requirements: "• ניסיון בשירות לקוחות – יתרון\n• שליטה במחשב – חובה",
      salaryRange: "38 ₪ לשעה",
    })

    const { jobs } = mergeUploadRoleProfiles([excelRow, specificWordJob])
    expect(jobs).toHaveLength(2)
    expect(jobs[1].location).toBe("אשדוד")
  })
})

describe("enrichJobsFromEmployerHistory — השלמה ממשרות קודמות של אותו לקוח בלבד וללא מיקום", () => {
  const history: HistoricalEmployerPosition[] = [
    {
      id: "hist-1",
      title: "מחסנאי/ת – ACE אייס נצרת",
      location: "נצרת",
      description: "מחסנאי/ת לסניף נצרת.\nניהול ובקרה על קליטת סחורות, החזרות לספקים והעברות סחורה בין סניפים.",
      requirements: "• ניסיון קודם כמחסנאי/ת – חובה\n• רישיון נהיגה – חובה\n• תעודת מלגזה – יתרון",
      salaryRange: "עד 50 ₪ לשעה",
      workHours: "א׳–ה׳ 08:30–17:00",
      benefits: "עובד חברה מהיום הראשון | הסעות בנצרת | מתנות בחגים",
      employmentType: "משרה מלאה",
      tags: [{ name: "מחסנאי" }, { name: "קליטת סחורה" }, { name: "מסופון" }, { name: "נצרת" }],
    },
    {
      id: "hist-2",
      title: "סגן/ת מנהל/ת – אוטודיפו ראשל\"צ",
      location: "ראשון לציון",
      description: "ממלא/ת מקום ומסייע/ת למנהל הסניף בניהול השירות, המכירה והמלאי.",
      requirements: "• ניסיון ניהולי – יתרון\n• יכולת הנעת צוות – חובה",
      salaryRange: "עד 10,000 ₪",
      workHours: "משרה מלאה",
      benefits: "עובד חברה מהיום הראשון",
      employmentType: "משרה מלאה",
      tags: [{ name: "ניהול" }, { name: "אוטודיפו" }],
    },
  ]

  it("משלים תיאור, דרישות, שעות ותגיות ממשרה דומה אך לעולם לא מעתיק מיקום או עיר זרה", () => {
    const excelWarehouse = makeJob({
      title: "מחסנאי",
      location: "קריית אתא",
      description: "מיקום סניף: קרית אתא\nאייס: אייס\nמגייס: שירן",
      salaryRange: "",
      tags: ["2026", "000"],
    })

    const { jobs, enrichedCount } = enrichJobsFromEmployerHistory([excelWarehouse], history)
    expect(enrichedCount).toBe(1)
    expect(jobs[0].location).toBe("קריית אתא")
    expect(jobs[0].description).toContain("ניהול ובקרה על קליטת סחורות")
    expect(jobs[0].description).not.toContain("נצרת")
    expect(jobs[0].benefits).toContain("מתנות בחגים")
    expect(jobs[0].benefits).not.toContain("נצרת")
    expect(jobs[0].requirements).toContain("ניסיון קודם כמחסנאי/ת – חובה")
    expect(jobs[0].salaryRange).toBe("עד 50 ₪ לשעה")
    expect(jobs[0].tags).toContain("קליטת סחורה")
    expect(jobs[0].tags).not.toContain("נצרת")
    expect(jobs[0].tags).not.toContain("2026")
    expect(jobs[0].enrichedFrom?.source).toBe("employer-history")
  })

  it("לא משלים כלום כאשר המשרה אינה דומה לאף משרה קודמת של הלקוח", () => {
    const unrelatedJob = makeJob({
      title: "רואה חשבון מוסמך",
      location: "תל אביב",
      description: "מיקום: תל אביב",
      requirements: "",
      salaryRange: "",
    })

    const { jobs, enrichedCount } = enrichJobsFromEmployerHistory([unrelatedJob], history)
    expect(enrichedCount).toBe(0)
    expect(jobs[0].requirements).toBe("")
    expect(jobs[0].salaryRange).toBe("")
    expect(jobs[0].location).toBe("תל אביב")
  })

  it("מרחיב קיצור טבלאי 'סגן' ל-'סגן/ת מנהל/ת' ומתאים למותג אוטודיפו", () => {
    const shorthandDeputy = makeJob({
      title: "סגן",
      location: "אשדוד",
      description: "מיקום סניף: אשדוד\nאייס: דיפו",
      salaryRange: "עד 10,000",
    })

    const { jobs } = enrichJobsFromEmployerHistory([shorthandDeputy], history)
    expect(jobs[0].title).toBe("סגן/ת מנהל/ת")
    expect(jobs[0].location).toBe("אשדוד")
    expect(jobs[0].salaryRange).toBe("עד 10,000 ₪")
    expect(jobs[0].requirements).toContain("יכולת הנעת צוות – חובה")
  })
})
