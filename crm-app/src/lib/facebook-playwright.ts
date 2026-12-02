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

export type PublishResult = { success: boolean; blocked?: boolean; error?: string }

// וריאציות הטקסט שפייסבוק מציג על "פותח תיבת הפוסט" בקבוצה - משתנה לפי שפה, גרסת UI ומגדר המשתמש.
const COMPOSER_TRIGGER_PATTERN =
  /מה בא לך לכתוב|כתוב משהו|כתבי משהו|כתבו משהו|על מה את.? חושב|על מה אתה חושב|מה שלומך|צור פוסט|יצירת פוסט|כתיבת פוסט|write something|what'?s on your mind|create a public post|create post|write a public post|start a discussion|הצטרפ.? לשיחה|התחל.? דיון/i

const NOT_MEMBER_PATTERN = /^(הצטרפות לקבוצה|הצטרף לקבוצה|הצטרפי לקבוצה|join group|join this group|ביטול בקשה|cancel request)$/i

// כפתורי סגירה של חלונות קופצים שפייסבוק מציג בכניסה לקבוצה (התראות, "שמור פרטי התחברות", כללי קבוצה וכו').
const DISMISS_BUTTON_PATTERN = /^(סגור|סגירה|close|לא עכשיו|not now|אולי מאוחר יותר|maybe later|הבנתי|got it|אישור|ok|okay|המשך|continue|דלג|skip)$/i
const POST_BUTTON_PATTERN = /^(פרסם|פרסום|פרסמי|post)$/i
const DIALOG_EDITOR_SELECTOR = '[role="dialog"] [role="textbox"], [role="dialog"] [contenteditable="true"]'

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
      page.locator('[role="dialog"]').first().getAttribute("aria-label", { timeout: 1_000 }).catch(() => null),
    ])
    const label = dialogLabel ? ` dialogLabel="${dialogLabel.slice(0, 40)}"` : ""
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

// במצב קומפוזר inline אין דיאלוג שנסגר - הצלחה נמדדת בכך שהעורך התרוקן (פייסבוק מנקה אותו אחרי פרסום).
async function waitForEditorEmpty(editor: import("playwright").Locator, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const text = await editor.textContent({ timeout: 1_000 }).catch(() => null)
    if (text === null || text.trim().length === 0) return true
    await editor.page().waitForTimeout(500)
  }
  return false
}

// מפרסם פוסט טקסטואלי (+ מדיה אופציונלית) לקבוצה בודדת.
export async function publishPostToGroup(
  context: BrowserContext,
  groupUrl: string,
  content: string,
  mediaFilePaths: string[] = []
): Promise<PublishResult> {
  const page = await context.newPage()
  try {
    await page.goto(groupUrl, { waitUntil: "domcontentloaded" })
    if (isBlockedIndicatorUrl(page.url())) return { success: false, blocked: true, error: "BLOCKED_INDICATOR" }
    // הפיד והקומפוזר נטענים באיחור (hydration) - ממתינים לרגיעה קצרה ומבצעים גלילה קטנה שמעוררת טעינה.
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {})
    await page.mouse.wheel(0, 300)
    await page.waitForTimeout(1_200)
    await page.mouse.wheel(0, -300)

    await dismissOverlays(page)

    if (await page.getByRole("button", { name: NOT_MEMBER_PATTERN }).first().isVisible().catch(() => false)) {
      return { success: false, error: "NOT_MEMBER: החשבון אינו חבר בקבוצה (או שהבקשה ממתינה לאישור)" }
    }

    // ניסיון 1: טקסט ה-placeholder; ניסיון 2: כפתור בשם תואם; ניסיון 3: כל role=button שהטקסט שלו תואם;
    // ניסיון 4: תיבת טקסט שאינה חיפוש (בחלק מהפריסות הטריגר/הקומפוזר הוא textbox ישירות בדף).
    const candidates = [
      page.getByText(COMPOSER_TRIGGER_PATTERN).first(),
      page.getByRole("button", { name: COMPOSER_TRIGGER_PATTERN }).first(),
      page.locator('[role="button"]').filter({ hasText: COMPOSER_TRIGGER_PATTERN }).first(),
      page.locator('[role="main"] [role="textbox"]:not(input), [role="main"] [contenteditable="true"]').first(),
    ]
    // העורך: בתוך דיאלוג (ברירת המחדל) או inline בדף (fallback) - כפתור "פרסם" נבחר באותו היקף.
    let editor: import("playwright").Locator | null = null
    let scope: import("playwright").Locator | import("playwright").Page = page
    for (const candidate of candidates) {
      if (!(await candidate.isVisible().catch(() => false))) continue
      await candidate.scrollIntoViewIfNeeded().catch(() => {})
      await candidate.click({ timeout: 8_000 }).catch(() => {})
      const dialogEditor = page.locator(DIALOG_EDITOR_SELECTOR).first()
      if (await dialogEditor.isVisible({ timeout: 6_000 }).catch(() => false)) {
        editor = dialogEditor
        scope = page.locator('[role="dialog"]')
        break
      }
      const isEditable = await candidate.evaluate((el) => (el as HTMLElement).isContentEditable).catch(() => false)
      if (isEditable) {
        editor = candidate
        break
      }
    }
    if (!editor) {
      return { success: false, error: `COMPOSER_NOT_FOUND: לא נמצאה תיבת כתיבת פוסט. ${await describePageState(page)}` }
    }

    await editor.click()
    // העורך של פייסבוק (Lexical) לא תמיד מגיב ל-fill() - insertText מדמה הקלדה אמיתית ועובד יציב יותר.
    await page.keyboard.insertText(content)
    await page.waitForTimeout(800)

    if (mediaFilePaths.length > 0) {
      const fileInput = page.locator('input[type="file"]').first()
      await fileInput.setInputFiles(mediaFilePaths)
      await page.waitForTimeout(2_000)
    }

    const inDialog = scope !== page
    const postButton = scope.getByRole("button", { name: POST_BUTTON_PATTERN }).last()
    await postButton.waitFor({ state: "visible", timeout: 10_000 })
    await postButton.click({ timeout: 15_000 })
    // הצלחה = הדיאלוג נסגר (או, במצב inline, העורך התרוקן); אם לא תוך 15 שנ' - כנראה שגיאת פייסבוק (אישור מנהל/חסימה/שדה חובה).
    const closed = inDialog
      ? await page.locator('[role="dialog"]').first().waitFor({ state: "hidden", timeout: 15_000 }).then(() => true).catch(() => false)
      : await waitForEditorEmpty(editor, 15_000)
    await page.waitForTimeout(2_000)

    if (isBlockedIndicatorUrl(page.url())) return { success: false, blocked: true, error: "BLOCKED_INDICATOR" }
    if (!closed) return { success: false, error: `DIALOG_STILL_OPEN: הדיאלוג לא נסגר אחרי לחיצה על פרסם. ${await describePageState(page)}` }

    return { success: true }
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : "UNKNOWN_ERROR"
    return { success: false, error: `${reason} | ${await describePageState(page)}` }
  } finally {
    await page.close()
  }
}
