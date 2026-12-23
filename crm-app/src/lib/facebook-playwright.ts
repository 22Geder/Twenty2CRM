// עטיפת שימוש ב-Playwright למודול "פרסום בקבוצות פייסבוק".
// הערה: הסלקטורים מול facebook.com הם best-effort (מבוססי role/aria-label, לא class names שבירים) -
// אך ה-DOM של פייסבוק משתנה בלי הודעה מראש. יש לצפות לצורך בכוונון לאחר חיבור חשבון אמיתי (Phase 8 QA).

import { chromium, type Browser, type BrowserContext } from "playwright"
import { execSync } from "node:child_process"

// מזהה סימנים ב-URL שמעידים על checkpoint/login/captcha/דו-שלבי - עצירה מיידית אם מופיעים.
const BLOCKED_URL_PATTERNS = [/\/checkpoint\//i, /\/login\//i, /captcha/i, /two_factor/i, /two_step_verification/i]

export function isBlockedIndicatorUrl(url: string): boolean {
  return BLOCKED_URL_PATTERNS.some((pattern) => pattern.test(url))
}

// איזה מסך פייסבוק הציג (בלי query): login = ההתחברות כבר לא תקפה; checkpoint/two_factor = פייסבוק דורש אימות.
// נרשם ביומן כדי להבדיל בין session שפג לבין אתגר אבטחה - בלי זה אי אפשר לאבחן למה חשבון נותק.
export function describeBlockedIndicator(url: string): string {
  const path = url.split("?")[0].replace(/^https?:\/\/[^/]+/, "").slice(0, 80)
  return `BLOCKED_INDICATOR: ${path || "unknown"}`
}

// שהיה אקראית בין פעולות - מחקה קצב אנושי ולא קבוע (ברירות מחדל מ-FacebookModuleSettings).
export function randomDelayMs(minSeconds: number, maxSeconds: number): number {
  const min = Math.max(0, Math.min(minSeconds, maxSeconds))
  const max = Math.max(minSeconds, maxSeconds)
  return Math.floor(min * 1000 + Math.random() * (max - min) * 1000)
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// מאתר בינארי Chromium מערכתי (חבילת ה-Nix ב-Railway) ברצף; אם לא נמצא - Playwright ישתמש בדפדפן המובנה שלו
// (לוקאלית, אחרי `npx playwright install chromium`).
function resolveChromiumExecutablePath(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  if (process.platform !== "linux") return undefined
  try {
    const resolved = execSync("which chromium || which chromium-browser", { encoding: "utf8" }).trim()
    return resolved || undefined
  } catch {
    return undefined
  }
}

export async function launchFacebookBrowser(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    executablePath: resolveChromiumExecutablePath(),
    args: ["--disable-blink-features=AutomationControlled"],
  })
}

export async function createFacebookContext(browser: Browser, storageStateJson: string): Promise<BrowserContext> {
  const storageState = JSON.parse(storageStateJson)
  return browser.newContext({
    storageState,
    viewport: { width: 1280, height: 900 },
    locale: "he-IL",
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  })
}

export type ScrapedGroup = {
  facebookGroupId: string
  name: string
  url: string
  memberCount?: number
  imageUrl?: string
}

// קובע האם להפסיק את הגלילה: כש-count הקבוצות לא גדל במשך STABLE_ITERATIONS_TO_STOP גלילות רצופות.
// פונקציה טהורה (לא תלויה בדפדפן) כדי שניתן לבדוק אותה ביחידה - התיקון עבור תקלה שנצפתה בפועל: מספר גלילות
// קבוע (12) לא תמיד טען את כל הקבוצות (פעם אחת נמצאו 447, בפעם הבאה רק 172 מאותו חשבון).
export function shouldStopScrolling(currentCount: number, previousCount: number, stableStreak: number, stableThreshold: number): { stop: boolean; nextStreak: number } {
  if (currentCount <= previousCount) {
    const nextStreak = stableStreak + 1
    return { stop: nextStreak >= stableThreshold, nextStreak }
  }
  return { stop: false, nextStreak: 0 }
}

// שולף את רשימת הקבוצות שחשבון הפייסבוק המחובר חבר בהן.
export async function scrapeJoinedGroups(context: BrowserContext): Promise<ScrapedGroup[]> {
  const page = await context.newPage()
  try {
    await page.goto("https://www.facebook.com/groups/joins/?nav_source=tab", { waitUntil: "domcontentloaded" })
    if (isBlockedIndicatorUrl(page.url())) throw new Error("BLOCKED_INDICATOR")

    // גלילה הדרגתית לטעינת כל הקבוצות (lazy-loaded feed) - ממשיכים עד שמספר הקבוצות שנטענו יציב (לא עולה)
    // STABLE_ITERATIONS_TO_STOP גלילות רצופות, ולא לפי מספר גלילות קבוע - כדי לא לפספס קבוצות כשהטעינה איטית.
    const MAX_SCROLL_ITERATIONS = 40
    const STABLE_ITERATIONS_TO_STOP = 4
    let previousCount = 0
    let stableStreak = 0
    for (let i = 0; i < MAX_SCROLL_ITERATIONS; i++) {
      await page.mouse.wheel(0, 2000)
      await page.waitForTimeout(600)
      const currentCount = await page.locator('a[href*="/groups/"][role="link"]').count()
      const { stop, nextStreak } = shouldStopScrolling(currentCount, previousCount, stableStreak, STABLE_ITERATIONS_TO_STOP)
      stableStreak = nextStreak
      previousCount = currentCount
      if (stop) break
    }

    const groupLinks = page.locator('a[href*="/groups/"][role="link"]')
    const count = await groupLinks.count()
    const seen = new Map<string, ScrapedGroup>()

    for (let i = 0; i < count; i++) {
      const link = groupLinks.nth(i)
      const href = await link.getAttribute("href", { timeout: 2000 }).catch(() => null)
      if (!href) continue
      const match = href.match(/\/groups\/([^/?]+)/)
      if (!match) continue
      const facebookGroupId = match[1]
      if (seen.has(facebookGroupId)) continue
      const name = (await link.innerText({ timeout: 2000 }).catch(() => ""))?.trim()
      if (!name) continue
      // תמונת הקבוצה (תמונת כיסוי/תמונה ממוזערת) - best-effort, לא קריטי אם לא נמצאת.
      // קריאה ישירה ל-DOM דרך evaluate() (לא locator().getAttribute()) בכוונה: locator ממתין ל"actionability"
      // ומחכה עד timeout מלא בכל פעם שאין img בכלל - עם מאות קבוצות ברצף זו הייתה "מס" של דקות ארוכות על
      // כל סנכרון (גם אחרי שתוקן ל-1500ms/קבוצה - ראה היסטוריית התיקון). evaluate() קורא את ה-DOM הקיים מיידית
      // ללא המתנה מובנית, ולכן לא "משלם" timeout בכלל כשלא נמצאה תמונה.
      const linkHandle = await link.elementHandle({ timeout: 1000 }).catch(() => null)
      const imageUrl = linkHandle
        ? ((await linkHandle.evaluate((el) => el.querySelector("img")?.getAttribute("src") ?? null).catch(() => null)) || undefined)
        : undefined
      seen.set(facebookGroupId, {
        facebookGroupId,
        name,
        url: `https://www.facebook.com/groups/${facebookGroupId}/`,
        imageUrl,
      })
    }

    return [...seen.values()]
  } finally {
    await page.close()
  }
}

export type PublishResult = { success: boolean; blocked?: boolean; error?: string; memberCount?: number; mediaAttached?: boolean }

// הודעות שפייסבוק מפנה למשתמש על הגבלה/אזהרה/אימות. ביטויים כלליים ("ספאם") לא נכללים - הם מופיעים בכללי קבוצות.
const FACEBOOK_WARNING_PATTERN =
  /מהר מדי|מגבילים את (?:התדירות|מספר)|החשבון שלך הוגבל|נחסמת|נחסמה לך|חסום זמנית|אינך יכול.{0,3} לפרסם|לאמת את הזהות|אמת את זהותך|נוגד את (?:כללי|תקנוני) הקהילה שלנו|temporarily blocked|temporarily restricted|we limit how often|going too fast|you(?:'|’)re restricted|confirm your identity|against our community standards/i

export function findFacebookWarning(text: string | null | undefined): string | null {
  const match = (text ?? "").match(FACEBOOK_WARNING_PATTERN)
  return match ? match[0] : null
}

async function readWarning(page: import("playwright").Page): Promise<string | null> {
  // טקסט הפוסט עצמו (העורך) לא נבדק - רק מה שפייסבוק כותב
  const texts = await page
    .locator('[role="dialog"], [role="alert"]')
    .evaluateAll((els) =>
      els.map((el) => {
        const copy = el.cloneNode(true) as HTMLElement
        copy.querySelectorAll('[role="textbox"], [contenteditable="true"]').forEach((n) => n.remove())
        return (copy.textContent ?? "").slice(0, 800)
      })
    )
    .catch(() => [] as string[])
  for (const text of texts) {
    const warning = findFacebookWarning(text)
    if (warning) return warning
  }
  return null
}

const PHOTO_BUTTON_PATTERN = /תמונה\/סרטון|תמונה או סרטון|photo\/video|photo or video/i

/** מצרף תמונה לקומפוזר. אם אין שדה קובץ - לוחץ קודם על "תמונה/סרטון". כשלון = פרסום טקסט בלבד. */
async function attachMedia(page: import("playwright").Page, composerDialog: import("playwright").Locator, files: string[]): Promise<boolean> {
  try {
    const fileInput = composerDialog.locator('input[type="file"]').first()
    if ((await fileInput.count()) === 0) await composerDialog.getByRole("button", { name: PHOTO_BUTTON_PATTERN }).first().click({ timeout: 5_000 })
    await fileInput.setInputFiles(files, { timeout: 10_000 })
    await page.waitForTimeout(5_000)
    return true
  } catch {
    return false
  }
}

const MEMBER_COUNT_PATTERN = /(\d[\d.,]*)[ \t]*(K|M|אלף|מיליון|thousand|million)?[ \t]*(?:חברים|חברות|חברי|members?)/i

/**
 * מפענח מספר חברים מטקסט של פייסבוק: "45.2K חברים", "12,345 חברים", "1.2 אלף חברים", "3.4M members".
 * טהור - ניתן לבדיקה. מחזיר null כשאין מספר ברור (לא מנחשים).
 */
export function parseMemberCount(text: string | null | undefined): number | null {
  if (!text) return null
  const clean = text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\u00a0/g, " ")
  const match = clean.match(MEMBER_COUNT_PATTERN)
  if (!match) return null
  const suffix = (match[2] ?? "").toLowerCase()
  const multiplier = suffix === "k" || suffix === "אלף" || suffix === "thousand" ? 1_000 : suffix === "m" || suffix === "מיליון" || suffix === "million" ? 1_000_000 : 1
  const value = multiplier === 1 ? Number(match[1].replace(/[.,]/g, "")) : Number(match[1].replace(",", ".")) * multiplier
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null
}

// קורא את מספר החברים מדף הקבוצה הפתוח (best-effort): קודם קישורי "חברים" בכותרת הקבוצה, אחרת תחילת טקסט הדף.
async function readGroupMemberCount(page: import("playwright").Page): Promise<number | undefined> {
  try {
    const texts = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('a[href*="/members"]')).map((a) => (a.textContent ?? "").trim()).filter(Boolean).slice(0, 10)
      return [...anchors, (document.body?.innerText ?? "").slice(0, 4000)]
    })
    for (const text of texts) {
      const count = parseMemberCount(text)
      if (count) return count
    }
  } catch {
    // לא קריטי - מספר החברים משמש רק לדירוג הקבוצות
  }
  return undefined
}

// ביקור קצר בדף קבוצה רק כדי לקרוא את מספר החברים (להשלמת נתונים לקבוצות שעוד לא פורסם בהן).
export async function scrapeGroupMemberCount(context: BrowserContext, groupUrl: string): Promise<{ memberCount: number | null; blocked?: boolean }> {
  const page = await context.newPage()
  try {
    await page.goto(groupUrl, { waitUntil: "domcontentloaded" })
    if (isBlockedIndicatorUrl(page.url())) return { memberCount: null, blocked: true }
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {})
    await page.mouse.wheel(0, 250)
    await page.waitForTimeout(1_000)
    return { memberCount: (await readGroupMemberCount(page)) ?? null }
  } catch {
    return { memberCount: null }
  } finally {
    await page.close()
  }
}

// וריאציות הטקסט שפייסבוק מציג על "פותח תיבת הפוסט" בקבוצה - משתנה לפי שפה, גרסת UI ומגדר המשתמש.
const COMPOSER_TRIGGER_PATTERN =
  /כאן כותבים|מה בא לך לכתוב|כתוב.{0,6}משהו|כתבי משהו|כתבו משהו|על מה את.? חושב|על מה אתה חושב|מה שלומך|צור פוסט|יצירת פוסט|כתיבת פוסט|פוסט ציבורי|פרסם משהו|שתף.{0,3} משהו|write something|write here|what'?s on your mind|public post|create post|start a discussion|share something|הצטרפ.? לשיחה|התחל.? דיון/i

// טריגר קומפוזר גנרי: כפתור קצר שמסתיים ב-"..." או "?" (placeholder) - משמש רק כניסיון אחרון, מחוץ לפוסטים בפיד.
const COMPOSER_PLACEHOLDER_HINT = /(\.\.\.|…|\?)\s*$/

const NOT_MEMBER_PATTERN = /^(הצטרפות לקבוצה|הצטרף לקבוצה|הצטרפי לקבוצה|join group|join this group|ביטול בקשה|cancel request)$/i

// כפתורי סגירה של חלונות קופצים שפייסבוק מציג בכניסה לקבוצה (התראות, "שמור פרטי התחברות", כללי קבוצה וכו').
const DISMISS_BUTTON_PATTERN = /^(סגור|סגירה|close|לא עכשיו|not now|אולי מאוחר יותר|maybe later|הבנתי|got it|אישור|ok|okay|המשך|continue|דלג|skip)$/i
const POST_BUTTON_PATTERN = /^(פרסם|פרסום|פרסמי|post)$/i

// אבחון קצר למקרה כישלון - ללא PII: רק URL (בלי query), כותרת הדף, מוני אלמנטים ותווית הדיאלוג הפתוח.
async function describePageState(page: import("playwright").Page): Promise<string> {
  try {
    const url = page.url().split("?")[0]
    const title = (await page.title()).slice(0, 60)
    const [buttons, textboxes, dialogs, joinButtons, dialogLabel] = await Promise.all([
      page.locator('[role="button"]').count(),
      page.locator('[role="textbox"], [contenteditable="true"]').count(),
      page.locator('[role="dialog"]').count(),
      page.getByRole("button", { name: NOT_MEMBER_PATTERN }).count(),
      page.locator('[role="dialog"]').evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? "?").join("|")).catch(() => null),
    ])
    const label = dialogLabel ? ` dialogLabels="${dialogLabel.slice(0, 80)}"` : ""
    return `url=${url} title="${title}" buttons=${buttons} textboxes=${textboxes} dialogs=${dialogs} joinButtons=${joinButtons}${label}`
  } catch {
    return "state=unavailable"
  }
}

// סוגר חלונות קופצים שאינם תיבת הפוסט (אין בהם עורך טקסט): קודם כפתור סגירה, אחרת Escape. עד 3 סבבים.
async function dismissOverlays(page: import("playwright").Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const dialog = page.locator('[role="dialog"]').first()
    if (!(await dialog.isVisible().catch(() => false))) return
    if (await dialog.locator('[role="textbox"], [contenteditable="true"]').first().isVisible().catch(() => false)) return
    const closeButton = dialog.getByRole("button", { name: DISMISS_BUTTON_PATTERN }).first()
    if (await closeButton.isVisible().catch(() => false)) {
      await closeButton.click({ timeout: 3_000 }).catch(() => {})
    } else {
      await page.keyboard.press("Escape").catch(() => {})
    }
    await page.waitForTimeout(800)
  }
}

// במצב COMPOSER_NOT_FOUND: טקסטים קצרים של כפתורי placeholder באזור הראשי (לא בתוך פוסטים) - כדי ללמוד
// איך פייסבוק מכנה את טריגר הקומפוזר בפועל. שם המשתמש אחרי פסיק מוסתר (ללא PII).
async function describeComposerHints(page: import("playwright").Page): Promise<string> {
  try {
    const texts = await page
      .locator('[role="main"] [role="button"]:not([role="article"] [role="button"])')
      .evaluateAll((els) =>
        els
          .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
          .filter((t) => t.length >= 4 && t.length <= 60 && /(\.\.\.|…|\?)\s*$/.test(t))
          .slice(0, 5)
          .map((t) => t.replace(/,.*$/, ",***").slice(0, 40))
      )
    return texts.length ? `hints=[${texts.map((t) => `"${t}"`).join(", ")}]` : "hints=[]"
  } catch {
    return "hints=unavailable"
  }
}

// מפרסם פוסט טקסטואלי (+ מדיה אופציונלית) לקבוצה בודדת.
export async function publishPostToGroup(
  context: BrowserContext,
  groupUrl: string,
  content: string,
  mediaFilePaths: string[] = []
): Promise<PublishResult> {
  const page = await context.newPage()
  let mediaAttached = false
  try {
    await page.goto(groupUrl, { waitUntil: "domcontentloaded" })
    if (isBlockedIndicatorUrl(page.url())) return { success: false, blocked: true, error: describeBlockedIndicator(page.url()) }
    // הפיד והקומפוזר נטענים באיחור (hydration) - ממתינים לרגיעה קצרה ומבצעים גלילה קטנה שמעוררת טעינה.
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {})
    await page.mouse.wheel(0, 300)
    await page.waitForTimeout(1_200)
    await page.mouse.wheel(0, -300)

    const entryWarning = await readWarning(page)
    if (entryWarning) return { success: false, error: `FACEBOOK_WARNING: ${entryWarning}` }
    await dismissOverlays(page)
    const memberCount = await readGroupMemberCount(page)

    if (await page.getByRole("button", { name: NOT_MEMBER_PATTERN }).first().isVisible().catch(() => false)) {
      return { success: false, memberCount, error: "NOT_MEMBER: החשבון אינו חבר בקבוצה (או שהבקשה ממתינה לאישור)" }
    }

    // ניסיון 1: טקסט ה-placeholder; ניסיון 2: כפתור בשם תואם; ניסיון 3: כל role=button שהטקסט שלו תואם;
    // ניסיון 4: כפתור placeholder (מסתיים ב-"..."/"?") באזור הראשי שאינו בתוך פוסט בפיד (role=article -
    // שם יושבות תיבות התגובה, ואסור לגעת בהן). הצלחה תמיד = נפתח דיאלוג עם עורך טקסט.
    const mainButtons = page.locator('[role="main"] [role="button"]:not([role="article"] [role="button"])')
    const candidates = [
      page.getByText(COMPOSER_TRIGGER_PATTERN).first(),
      page.getByRole("button", { name: COMPOSER_TRIGGER_PATTERN }).first(),
      page.locator('[role="button"]').filter({ hasText: COMPOSER_TRIGGER_PATTERN }).first(),
      mainButtons.filter({ hasText: COMPOSER_PLACEHOLDER_HINT }).first(),
    ]
    // דיאלוגים נסתרים (למשל "התראות") נשארים ב-DOM - לכן מזהים את הקומפוזר לפי עורך *גלוי* בתוך דיאלוג כלשהו,
    // והדיאלוג של הקומפוזר הוא האב הקרוב של העורך הזה.
    const visibleDialogEditor = page.locator('[role="dialog"] [role="textbox"]:visible, [role="dialog"] [contenteditable="true"]:visible').first()
    let opened = false
    for (const candidate of candidates) {
      if (!(await candidate.isVisible().catch(() => false))) continue
      await candidate.scrollIntoViewIfNeeded().catch(() => {})
      await candidate.click({ timeout: 8_000 }).catch(() => {})
      if (await visibleDialogEditor.waitFor({ state: "visible", timeout: 8_000 }).then(() => true).catch(() => false)) {
        opened = true
        break
      }
    }
    if (!opened) {
      return { success: false, memberCount, error: `COMPOSER_NOT_FOUND: לא נמצאה תיבת כתיבת פוסט. ${await describePageState(page)} ${await describeComposerHints(page)}` }
    }

    const editor = visibleDialogEditor
    const composerDialog = editor.locator('xpath=ancestor::*[@role="dialog"][1]')
    await editor.click()
    // העורך של פייסבוק (Lexical) לא תמיד מגיב ל-fill() - insertText מדמה הקלדה אמיתית ועובד יציב יותר.
    await page.keyboard.insertText(content)
    await page.waitForTimeout(800)

    if (mediaFilePaths.length > 0) mediaAttached = await attachMedia(page, composerDialog, mediaFilePaths)

    const postButton = composerDialog.getByRole("button", { name: POST_BUTTON_PATTERN }).last()
    await postButton.waitFor({ state: "visible", timeout: 10_000 })
    await postButton.click({ timeout: 30_000 })
    // הצלחה = דיאלוג הקומפוזר נסגר; אם נשאר פתוח אחרי 15 שנ' - כנראה שגיאת פייסבוק (אישור מנהל/חסימה/שדה חובה).
    const closed = await composerDialog.waitFor({ state: "hidden", timeout: 15_000 }).then(() => true).catch(() => false)
    await page.waitForTimeout(2_000)

    if (isBlockedIndicatorUrl(page.url())) return { success: false, blocked: true, error: describeBlockedIndicator(page.url()) }
    const warning = await readWarning(page)
    if (warning) return { success: false, memberCount, error: `FACEBOOK_WARNING: ${warning}` }
    if (!closed) return { success: false, memberCount, error: `DIALOG_STILL_OPEN: הדיאלוג לא נסגר אחרי לחיצה על פרסם. ${await describePageState(page)}` }

    return { success: true, memberCount, mediaAttached }
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : "UNKNOWN_ERROR"
    return { success: false, error: `${reason} | ${await describePageState(page)}` }
  } finally {
    await page.close()
  }
}
