import { describe, expect, it } from "vitest"
import {
  buildUnsubscribeUrl,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from "../client-outreach-unsubscribe"
import { buildClientOutreachEmailBody, buildClientOutreachEmailHtml } from "../client-outreach"
import { normalizeLeadJobType } from "../client-lead-job-types"
import { extractEmailAddress, isAutomatedBounceOrReply } from "../client-outreach-replies"

describe("קישור הסרה מרשימת תפוצה", () => {
  it("מאמת טוקן תקין ודוחה טוקן מזויף או מייל אחר", () => {
    const token = createUnsubscribeToken("HR@Example.com")
    expect(verifyUnsubscribeToken("hr@example.com", token)).toBe(true)
    expect(verifyUnsubscribeToken("other@example.com", token)).toBe(false)
    expect(verifyUnsubscribeToken("hr@example.com", "invalid-token")).toBe(false)
    expect(verifyUnsubscribeToken("", token)).toBe(false)
  })

  it("המייל כולל קישור הסרה חתום לכתובת הנמען", () => {
    const url = buildUnsubscribeUrl("hr@example.com", "https://crm.example")
    expect(url).toContain("https://crm.example/api/client-leads/unsubscribe?email=hr%40example.com&token=")
    const html = buildClientOutreachEmailHtml(buildClientOutreachEmailBody(), {
      baseUrl: "https://crm.example",
      recipientEmail: "hr@example.com",
    })
    expect(html).toContain("להסרה מרשימת התפוצה")
    expect(html).toContain("hr%40example.com")
  })
})

describe("ניקוי ואיחוד תחומים לעברית", () => {
  it("מאחד תחומים באנגלית ובעברית לקטגוריות אחידות", () => {
    expect(normalizeLeadJobType("automotive")).toBe("רכב ותחבורה")
    expect(normalizeLeadJobType("transportation/trucking/railroad")).toBe("רכב ותחבורה")
    expect(normalizeLeadJobType("logistics & supply chain")).toBe("לוגיסטיקה ושילוח")
    expect(normalizeLeadJobType("information technology & services")).toBe("הייטק וטכנולוגיה")
    expect(normalizeLeadJobType("accounting")).toBe("פיננסים וביטוח")
    expect(normalizeLeadJobType("בנקאות")).toBe("פיננסים וביטוח")
    expect(normalizeLeadJobType("מסעדנות")).toBe("מסעדנות ואירוח")
    expect(normalizeLeadJobType("   ")).toBeNull()
    expect(normalizeLeadJobType(null)).toBeNull()
  })
})

describe("סריקת תשובות נכנסות במייל", () => {
  it("מחלץ כתובת מייל מכותרת From", () => {
    expect(extractEmailAddress('"Dana Levi" <Dana@Company.co.il>')).toBe("dana@company.co.il")
    expect(extractEmailAddress("hr@company.com")).toBe("hr@company.com")
    expect(extractEmailAddress("no email here")).toBeNull()
  })

  it("מסנן הודעות שגיאה / bounces, מענה אוטומטי והזמנות יומן", () => {
    expect(isAutomatedBounceOrReply("mailer-daemon@googlemail.com")).toBe(true)
    expect(isAutomatedBounceOrReply("no-reply@company.com")).toBe(true)
    expect(isAutomatedBounceOrReply("dana@company.com", "auto-replied")).toBe(true)
    expect(
      isAutomatedBounceOrReply(
        "22geder@gmail.com",
        null,
        "Updated invitation: לא התקבל/ה: אריאל יצחקוב @ Mon Nov 30, 2026"
      )
    ).toBe(true)
    expect(isAutomatedBounceOrReply("dana@company.com", null, "Invitation: פגישה")).toBe(true)
    expect(isAutomatedBounceOrReply("dana@company.com", "no", "Re: שיתוף פעולה")).toBe(false)
    expect(isAutomatedBounceOrReply("dana@company.com", null, "נשמח לדבר")).toBe(false)
  })
})
