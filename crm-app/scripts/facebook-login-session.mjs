// סקריפט חד-פעמי להרצה ידנית מקומית: פותח דפדפן אמיתי (headed) להתחברות לפייסבוק
// (כולל 2FA אם צריך), ואז שומר את ה-session (storageState) לקובץ מקומי.
// את תוכן הקובץ יש להדביק במסך "חיבור חשבון" ב-CRM (/dashboard/facebook-groups/connect).
//
// הרצה: node scripts/facebook-login-session.mjs
//
// אזהרה: הקובץ שנוצר מכיל cookies/session רגישים - אין להעלות אותו ל-git, ואין לשתף אותו.

import { chromium } from "playwright"
import { writeFileSync } from "node:fs"

const OUTPUT_FILE = "facebook-storage-state.json"

async function main() {
  console.log("פותח דפדפן להתחברות לפייסבוק...")
  const browser = await chromium.launch({ headless: false })
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto("https://www.facebook.com/login")

  console.log("")
  console.log("1. התחבר/י לחשבון הפייסבוק בחלון שנפתח (כולל אימות דו-שלבי אם מבוקש).")
  console.log("2. לאחר שאתה/את רואה את עמוד הבית של פייסבוק - חזור/י לכאן ולחץ/י Enter.")
  console.log("")

  await new Promise((resolve) => {
    process.stdin.resume()
    process.stdin.once("data", resolve)
  })

  const storageState = await context.storageState()

  // בדיקה שה-session באמת תקף: פותחים חלון נפרד עם ה-session שנשמר ובודקים שפייסבוק לא מנתק אותו.
  // (קרה בפועל: פייסבוק ניתק חשבון מיד אחרי השמירה, והמערכת קיבלה session מת וסנכרנה 0 קבוצות.)
  console.log("בודק שההתחברות נשמרה כמו שצריך...")
  const checkContext = await browser.newContext({ storageState })
  const checkPage = await checkContext.newPage()
  await checkPage.goto("https://www.facebook.com/", { waitUntil: "domcontentloaded" })
  await checkPage.waitForTimeout(6000)
  const stillLoggedIn = (await checkContext.cookies("https://www.facebook.com")).some((c) => c.name === "c_user")
  await checkContext.close()

  if (!stillLoggedIn) {
    console.log("")
    console.log("❌ פייסבוק ניתק את ההתחברות - הקובץ לא נשמר.")
    console.log("   מה לעשות: לאשר את ההתחברות החדשה בהתראה/במייל של פייסבוק ('זה היית אתה?'),")
    console.log("   לבחור 'שמור דפדפן / סמוך על המכשיר הזה' אם פייסבוק שואל, לחכות דקה בעמוד הבית, ולהריץ שוב.")
    await browser.close()
    process.exit(2)
  }

  writeFileSync(OUTPUT_FILE, JSON.stringify(storageState, null, 2), "utf8")
  console.log(`✅ ההתחברות תקפה. נשמר: ${OUTPUT_FILE}`)
  console.log('פתח/י את הקובץ, העתק/י את כל התוכן, והדבק/י אותו במסך "חיבור חשבון" ב-CRM.')
  console.log("לאחר ההעתקה - מומלץ למחוק את הקובץ המקומי הזה.")

  await browser.close()
  process.exit(0)
}

main().catch((error) => {
  console.error("שגיאה:", error)
  process.exit(1)
})
