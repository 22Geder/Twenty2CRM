import { describe, it, expect } from "vitest"
import { CLIENT_PHONE, generateClientPostContent, ensureClientPhoneInPost, selectGroupsForClientPost } from "../facebook-client-post"
import { ensureRecruiterPhoneInPost, stripPersonalContacts, RECRUITER_PHONE } from "../facebook-job-post"

const g = (id: string, memberCount: number | null, extra: Partial<{ active: boolean; isJobRelated: boolean }> = {}) => ({ id, memberCount, active: true, isJobRelated: true, ...extra })

describe("פוסט גיוס לקוחות", () => {
  it("מכיל את טלפון המכירות ופונה למעסיקים - בלי טלפון המגייס ובלי מיילים", () => {
    const post = generateClientPostContent()
    expect(post).toContain(CLIENT_PHONE)
    expect(CLIENT_PHONE).toBe("0505229520")
    expect(post).toContain("מחפשים עובדים")
    expect(post).not.toContain(RECRUITER_PHONE)
    expect(post).not.toContain("@")
    expect(post.length).toBeLessThan(600)
  })

  it("שער הפרסום שומר על טלפון המכירות ולא מוסיף את טלפון המגייס", () => {
    const post = generateClientPostContent()
    expect(ensureClientPhoneInPost(post)).toBe(post)
    expect(ensureClientPhoneInPost("מחפשים עובדים? דברו איתנו dana@x.co.il 052-1234567")).toContain(CLIENT_PHONE)
    expect(ensureClientPhoneInPost("מחפשים עובדים? dana@x.co.il 052-1234567")).not.toMatch(/dana|1234567/)
    expect(ensureClientPhoneInPost("")).toContain(CLIENT_PHONE)
  })

  it("רק שני מספרי החברה שורדים ניקוי; פוסט משרה עדיין מקבל את טלפון המגייס", () => {
    expect(stripPersonalContacts("050-5229520 | 0507358667 | 054-9998877")).toBe("050-5229520 | 0507358667 |")
    expect(ensureRecruiterPhoneInPost("דרוש מחסנאי")).toContain(RECRUITER_PHONE)
  })
})

describe("selectGroupsForClientPost", () => {
  const groups = [g("a", 100), g("b", 900), g("c", 500), g("d", null), g("off", 9999, { active: false }), g("social", 9999, { isJobRelated: false })]

  it("הגדולות ביותר קודם, רק קבוצות דרושים פעילות", () => {
    expect(selectGroupsForClientPost(groups, [], 3).map((x) => x.id)).toEqual(["b", "c", "a"])
  })

  it("סבב: קבוצות שקיבלו לאחרונה נדחות לסוף, אבל משלימות כשאין אחרות", () => {
    expect(selectGroupsForClientPost(groups, ["b", "c"], 2).map((x) => x.id)).toEqual(["a", "d"])
    expect(selectGroupsForClientPost(groups, ["b", "c"], 4).map((x) => x.id)).toEqual(["a", "d", "b", "c"])
  })
})
