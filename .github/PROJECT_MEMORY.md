# TWENTY2CRM — PROJECT MEMORY
עודכן לאחרונה: 2026-12-02

## פרויקט
- **Stack:** Next.js 15 (App Router) + Prisma + Railway PostgreSQL + NextAuth
- **UI:** Tailwind CSS + shadcn/ui + lucide-react
- **כיוון:** RTL (עברית)
- **Git:** 22Geder/Twenty2CRM, branch: main

## ארכיטקטורה
- `crm-app/` — Next.js app
- `crm-app/src/app/` — App Router pages + API routes
- `crm-app/src/components/` — shared components
- `crm-app/prisma/` — Prisma schema + migrations

## שגיאות TypeScript ידועות (pre-existing, לא לתקן)
- `src/app/api/reminders/[id]/route.ts` — params type mismatch (Next.js 15 async params)
- `next.config.ts` — `instrumentationHook` deprecated
- מספר API routes — Prisma schema מחוסרת שדות (`active`, `contactEmail`, `company`, וכו')
- `src/app/api/push-subscribe/route.ts` — `pushSubscription` not in schema

## יומן LOOP

### 2025-07 — Major UI Redesign (commit: 4d808bb)
**משימה:** הוספת Vertical Left Sidebar + slim header

**קבצים שנוצרו:**
- `crm-app/src/components/sidebar.tsx` — NEW Sidebar component
  - Dark navy (`#0a0820`) collapsible sidebar
  - 3 קבוצות: ראשי / כלים / מערכת
  - קיפול/פתיחה עם ChevronLeft/Right
  - Active state: cyan indicator bar + bg highlight
  - Badge support: AI (orange) / NEW (green)
  - User avatar + online status בתחתית
  - נסתר ב-mobile (`hidden lg:flex`)
  - TypeScript fix: הגדרת `NavItem` type עם optional `exact` ו-`badge`

**קבצים ששונו:**
- `crm-app/src/app/dashboard/layout.tsx`
  - הוסף `<Sidebar />` (fixed, left)
  - Main content: `lg:ml-[240px]` offset
  - שינוי רקע: `bg-slate-50`

- `crm-app/src/components/top-navbar.tsx`
  - פושט ל-slim header (`h-14`, bg-white)
  - breadcrumb: `TWENTY2CRM / [page name]`
  - הסרת: desktop nav items, search bar, logo (עברו ל-sidebar)
  - שמירה על: mobile hamburger + mobile menu, user avatar, bell icon
  - הסרת imports לא בשימוש: `Search`, `User`

**הערות:**
- כל ה-API routes, Prisma schema, ו-business logic — לא נגעו
- Build עבר ✅ (exit code 0)
- TypeScript errors הנותרות הן pre-existing ב-API routes

---

### 2025-07 — UI Component Styling Upgrade (commit: 7fc31d8)
**משימה:** שיפור עיצוב קומפוננטים — CSS/className בלבד

**קבצים ששונו:**

- `crm-app/src/components/positions-client.tsx`
  - SearchCard: הוסף `t22-card-soft`
  - ActivePositionCard: הוסף `t22-card-elevated`
  - DraftPositionCard: הוסף `t22-card-soft`
  - כפתורי "צפה בפרטים" / "ערוך": הוסף `rounded-xl`
  - No-results card: הוסף `t22-card-soft`

- `crm-app/src/app/dashboard/positions/bulk-upload/page.tsx`
  - **שינוי מרכזי:** כל הדף שונה מ-dark theme (slate-900/800) ל-light theme (white/slate-50)
  - כותרת: עטוף ב-`t22-card-soft p-6` עם `t22-h1` + `t22-sub`
  - Cards: `bg-slate-900/60 border-slate-700/50` → `t22-card-soft`
  - Inputs/textareas/selects: `bg-slate-800 text-white border-slate-600` → `bg-white text-slate-800 border-2 border-slate-200 rounded-xl`
  - Labels: `text-slate-400` → `font-semibold text-slate-700`
  - טקסטים: `text-white/text-slate-400` → `text-slate-900/text-slate-600`
  - Tags: `bg-orange-950/40 text-orange-300 border-orange-800/30` → `bg-orange-50 text-orange-700 border-orange-200`
  - Bottom save bar: `bg-slate-950/90 border-slate-700/50` → `t22-card-soft sticky bottom-4`
  - AddTagButton: `bg-slate-800 text-white` → `bg-white text-slate-800`

- `crm-app/src/app/dashboard/positions/new/page.tsx`
  - Header wrapper: הוסף `t22-card-soft p-6 mb-6`; `h1` → `t22-h1`; `p` → `t22-sub`
  - Cards: `mb-6` → `t22-card-soft mb-6` על כל כרטיסי הטופס
  - Labels: הוסף `font-semibold text-slate-700`
  - Inputs: הוסף `rounded-xl border-2`
  - Selects: `rounded-md border border-input` → `rounded-xl border-2 border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20`
  - כפתור שמירה: הוסף `t22-btn-primary rounded-xl px-6 py-2.5`

- `crm-app/src/app/dashboard/candidates/page.tsx`
  - Search Card: הוסף `t22-card-soft`
  - Email span: `truncate` → `overflow-hidden text-ellipsis whitespace-nowrap`
  - Manual summary: inline style → classes `bg-[#FEFCE8] border-amber-100 rounded-lg`

- `crm-app/src/app/dashboard/employers/page.tsx`
  - Employer cards: הוסף `t22-card-elevated` (בנוסף ל-`t22-card-soft` קיים)
  - Description: הוסף `max-h-20 overflow-hidden`
  - "לפרטים" button: `t22-btn-outline px-3 py-1.5` → `border-2 border-blue-500 text-blue-600 hover:bg-blue-50 px-4 py-2 rounded-xl`

- `crm-app/src/app/dashboard/settings/page.tsx`
  - Outer div: `max-w-[1200px] mx-auto` → `t22-page-wrap`
  - Sticky bottom save bar: כבר קיים ב-`t22-save-bar` ✅

---

### 2025-07 — Premium SaaS UI Overhaul (commit: a268fe4)
**משימה:** שדרוג UI/UX מקיף — כותרות, כרטיסים, סטטיסטיקות — CSS/className בלבד

**קבצים ששונו:**

- `crm-app/src/app/dashboard/candidates/page.tsx`
  - Header: הוחלף ל-sticky white bar עם indigo-600 icon + orange CTA button
  - Search Card: `t22-card-soft + backdrop-blur` → `bg-white rounded-2xl border border-slate-100 shadow-sm`
  - Candidate cards: `border-slate-200/80 hover:border-[#06B6D4]/30 duration-300` → `border-slate-100 hover:border-indigo-200 shadow-sm hover:shadow-md hover:-translate-y-1 duration-200`
  - Outer container: הוסף div פנימי עם padding (עקב sticky header שנשלף מתוך ה-padding)

- `crm-app/src/app/dashboard/page.tsx`
  - Background: `var(--app-bg)` → `linear-gradient(135deg, #F0F4FF 0%, #EEF2FF 50%, #F5F3FF 100%)`
  - 3 כרטיסים גדולים (בתהליך/לא מתאים/התקבלו): header עם colored bg הוחלף ל-accent bar (w-2 h-10 rounded-full) + מספר גדול text-4xl מחוץ לתיבה
  - 5 כרטיסי סטטיסטיקות: `text-3xl` → `text-4xl font-black` + progress bar decorative (h-1 rounded-full) לכל כרטיס

- `crm-app/src/app/dashboard/candidates/[id]/page.tsx`
  - Header: `p-8 + flex justify-between` → premium card עם gradient avatar (indigo→violet) + שם גדול font-black text-2xl + כפתורים בתוך הכרטיס
  - Detail cards (פרטים אישיים, פרטי תעסוקה, קליטה לעבודה, הערות, תקציר): הוסף `rounded-2xl shadow-sm border border-slate-100 bg-white`

**הערות:**
- לא נגעו בלוגיקה, API, DB, TypeScript types
- Build עבר ✅ (exit code 0)
- Prisma DATABASE_URL error — pre-existing, נורמלי

---

## ✅ החלטות שהתקבלו

| תאריך | החלטה | סיבה |
|---|---|---|
| 2026-08-31 | לקוח חדש: טחנת האבן קואופ בע"מ — route ייעודי לכל לקוח | שמירה על מבנה עקבי של הוספת מעסיקים/משרות |
| 2026-09-03 | נמען ברירת מחדל להתראות סטטוס מועמדים: `CRM_NOTIFY_DEFAULT_EMAIL` = `office@hr22group.com` (במקום `22geder@gmail.com`). כל מיילי כניסה לתהליך / שינוי סטטוס / catch-all נשלחים ל-office. לא לשנות SMTP, Gmail scanner, replyTo למעסיקים, או env. | ריכוז התראות תפעול אצל המשרד; קוד מקומי עודכן, דורש deploy. אם ב-Railway מוגדר `CRM_NOTIFY_EMAIL` עם 22geder — לעדכן ידנית שם. |
| 2026-09-03 | בדיקה (קריאה בלבד, לא שונה קוד): מייל העלאת קורות חיים נשלח מכל מגייס — אין סינון לפי משתמש. `sendCandidateUploadEmail` אחרי שמירה מוצלחת ב-`/api/upload` (דרופזון, מובייל, Avigdor) וב-`POST /api/candidates` (יצירה ידנית / לוח גיוס). נמען: `getNotifyEmails()` → כעת `office@hr22group.com`. לא נשלח ב-confirmOnly, כפילות 409, או בסורק Gmail (`gmail-poll` / `email-auto` / `email-webhook` / `gmail-scan-history`). לא נדרש שינוי קוד למסלולי מגייסים. | אימות כיסוי התראות העלאה לכל המגייסים; סורק מיילים נשאר מחוץ למסלול הזה. |
| 2026-10-06 | מייל העלאה מכל מגייס: `sendCandidateUploadEmail` ב-`/api/upload` רץ fire-and-forget מיד אחרי שמירת המועמד ל-DB (לפני תגיות ו-auto-matching), בלי `await`. הקריאה הישנה בסוף ה-route הוסרה. נמען נשאר `office@hr22group.com`. דורש deploy לפרודקשן. | timeout/matching בסוף ה-route מנעו שליחת מייל כשמגייסים (למשל ליאל) מעלים מהדשבורד. |
| 2026-11-17 | **הסעות = מיקום משרה (בקשת משתמש):** עיר איסוף מפורשת נחשבת כאתר משרה — עיר זהה 15 נק׳, רדיוס 12 ק״מ סביבה עם ציון קרבה (`matchType: 'transport'`). `hasTransportation` הוחלף ב-`shuttleOrigins` (לא תלוי מועמד); נתמכים גם "הסעות מ: …" ו"הסעות לעובדי החברה מ…"; אזור כללי ברשימה ("ראשון לציון מרכז") לא מבטל את הערים המפורשות. נשמרו כל החסימות (מאזור/בכפוף/אפשרות/שלילה/יעד בלבד). `describePositionGeography` מחזיר `shuttleCities` ודוח המוכנות מציג אותן. סריקה: 21 משרות פעילות עם טקסט הסעות; תדיראן (4 משרות) לא זוהתה קודם ועכשיו מזוהה עם 11 ערים. 833/833 טסטים, build עבר. | `crm-app/src/lib/matching-location.ts`, `matching-engine.ts`, `__tests__/matching-location.test.ts`, `__tests__/position-readiness.report.test.ts`, `.github/instructions/matching-sync.instructions.md` |
| 2026-11-17 | לקוח חדש **מי עדן** + 16 משרות (פרוטוקול add-jobs). פרופילים רב-סניפיים פוצלו למשרה לכל סניף; `location` = עיר הסניף + ערי אזור הגיוס של הלקוח ("מבוא כרמל" נמדד דרך יוקנעם). מילון: נוספו מושגי תפקיד `collections` (גביית חובות) ו-`field_technician` (טכנאי שטח ושירות) + בדיקות חיוביות/שליליות; 744/744 טסטים ירוקים; דוח מוכנות 16/16 READY. שינוי המילון דורש deploy. עדכון 17/11: מייל מעסיק אמיתי `jobs@meyeden.co.il`, 4 מיילי הגשה ב-`contactEmails` לכל משרה + הנחיות הגשה (נושא: שם+טלפון+ת.ז+משרה; רישיון משני הצדדים; קו״ח Word בלבד), ומשרה 17: "קורס בית ספר למפיצים, סניף מודיעין" (מתחיל 18/11/2026, 12K + מענק 20K) — להשבית אחרי שהקורס מתמלא. | `crm-app/prisma/add-mey-eden-nov2026.js`, `crm-app/src/lib/matching-text.ts`, `crm-app/src/lib/__tests__/matching-text.test.ts` |

---

## 🔄 יומן LOOP (תיקונים)

| תאריך | מה תוקן | קבצים |
|---|---|---|
| 2026-08-31 | Email catch-all בסטטוס מועמד — בלוק catch-all מוסיף שליחת `sendCandidateStatusChangeEmail` לכל סטטוס שלא היה מכוסה (INTERVIEW, OFFER, NEW, ACCEPTED וכו') | `src/app/api/candidates/[id]/route.ts` |
| 2026-09-02 | תיקון חזרה מפרופיל מועמד: נשמרים חיפוש, פילטרים, סטטוס, תצוגה, גלילה והמועמד האחרון ב-`sessionStorage`; מתבצע hydrate לפני fetch ושחזור עוגן לאחר טעינת הכרטיסים. בדיקות `test` ו-`build` עברו; `tsc` ו-`lint` עדיין מדווחים בעיות קיימות שאינן קשורות. סיכון ידוע: `sessionStorage` זמני ומבודד לכל tab. | `crm-app/src/app/dashboard/candidates/page.tsx`, `crm-app/src/components/advanced-filters.tsx` |
| 2026-09-02 | **משימה מאושרת והושלמה:** פתיחת פרופיל מועמד בטאב חדש מרשימת המועמדים, מחיפוש AI וממסך ההשוואה; פתיחת משרות קשורות בטאב חדש בפרופיל המועמד וברשימת ההתאמות. מנגנון `sessionStorage` נשמר כ-fallback לשחזור הרשימה, לרבות חיפוש, פילטרים, סטטוס, תצוגה, עוגן מועמד וגלילה; איפוס המצב אטומי ועוגן חסר נופל לגלילה השמורה. בדיקות שעברו: `get_errors`, `npm test` (46 tests), `npm run build`, `git diff --check`. `tsc` ו-`lint` ממשיכים לדווח שגיאות קיימות שאינן קשורות לשינוי. | `crm-app/src/app/dashboard/candidates/page.tsx`, `crm-app/src/components/advanced-filters.tsx`, `crm-app/src/components/ai-candidate-search.tsx`, `crm-app/src/app/dashboard/candidates/[id]/page.tsx`, `crm-app/src/components/matching-positions-list.tsx` |
| 2026-09-02 | נוצר route idempotent להוספה/עדכון שתי משרות ללקוח קיים בלבד `BeFree מערכות סיוע לנכים בע"מ`: `מנהל/ת משרד לחברה בכפר סבא` ו-`איש טכני אחזקה`. ה-route לא יוצר Employer; אם BeFree לא קיים מחזיר 404 ללא כתיבה. כתיבה מוגנת ב-`key=twenty2befree2026` + `confirm=add`, ו-`dryRun=1` לבדיקה ללא כתיבה. ולידציה: `get_errors` עבר; `npm run build` נעצר ב-`EBUSY` על `.next` לפני קומפילציה; `npx tsc --noEmit --pretty false | Select-String add-befree` לא מצא שגיאות. סטטוס: קוד מוכן, endpoint לא הופעל מול DB. | `crm-app/src/app/api/positions/add-befree/route.ts` |
| 2026-09-03 | שינוי יעד מיילי התראות סטטוס: `CRM_NOTIFY_DEFAULT_EMAIL` מ-`22geder@gmail.com` ל-`office@hr22group.com`. כל מיילי כניסה לתהליך / שינוי סטטוס / catch-all נשלחים כעת ל-office. עודכנו טסטי `getNotifyEmails` — 5/5 עברו. לא נגע ב-SMTP, Gmail scanner, תבניות, `.env`, replyTo למעסיקים. סטטוס: קוד עודכן מקומית; דורש deploy לפרודקשן. אם ב-Railway מוגדר `CRM_NOTIFY_EMAIL` עם 22geder — לעדכן ידנית שם. | `crm-app/src/lib/process-notifications.ts`, `crm-app/src/lib/__tests__/process-notifications.test.ts` |
| 2026-09-03 | בדיקה בלבד (לא שונה קוד): מייל העלאת קורות חיים מכל מגייס — אין סינון לפי משתמש. `sendCandidateUploadEmail` אחרי שמירה מוצלחת ב-`/api/upload` (דרופזון, מובייל, Avigdor) וב-`POST /api/candidates` (יצירה ידנית / לוח גיוס). נמען `getNotifyEmails()` → `office@hr22group.com`. לא נשלח ב-confirmOnly, כפילות 409, או בסורק Gmail (`gmail-poll` / `email-auto` / `email-webhook` / `gmail-scan-history`). לא נדרש שינוי קוד למסלולי מגייסים. | קריאה בלבד: `crm-app/src/app/api/upload`, `crm-app/src/app/api/candidates`, `gmail-poll` / `email-auto` / `email-webhook` / `gmail-scan-history` |
| 2026-09-03 | אביגדור שלב 1+2: חילוץ `pageContextFromPath` וציון מאצ'ינג מהיר לליבות נבדקות; route משתמש ב-`scoreCandidateAgainstPosition` בלי שינוי צורת החזרה. שלב 2: פלייבוק עברית `lookupCrmHowTo` + כלי `explain_crm` (קריאה בלבד, בלי נתונים חיים/PII). לא נגע ב-schema / `.env` / `advanced-matching.ts` / `gemini-ai.ts`. טסטים: 22/22. | `crm-app/src/lib/avigdor-page-context.ts`, `crm-app/src/lib/avigdor-fast-match.ts`, `crm-app/src/lib/avigdor-system-knowledge.ts`, `crm-app/src/app/api/avigdor-chat/route.ts`, `crm-app/src/components/avigdor-ai-panel.tsx`, טסטים תואמים |
| 2026-10-06 | תיקון מייל העלאה מכל מגייס: `sendCandidateUploadEmail` הועבר למיד אחרי שמירת המועמד ל-DB (fire-and-forget, בלי await), לפני תגיות ו-auto-matching. הקריאה הישנה בסוף ה-route נמחקה כדי ש-timeout/matching לא ימנעו מייל (למשל ליאל מהדשבורד). נמען נשאר `office@hr22group.com`. לא נשלח ב-confirmOnly/409. `get_errors` על הקובץ: ללא שגיאות. דורש deploy לפרודקשן. | `crm-app/src/app/api/upload/route.ts` |
| 2026-10-11 | **שדרוג העלאת משרות המונית (bulk):** צינור דטרמיניסטי — `job-text-extractors.ts` (נרמול, פיצול CRLF/Excel/משרה בודדת, שדות מתויגים, grounding, `looksUnreadable`, `buildPositionKeywords`); `job-import-parser.ts` כמקור אמת יחיד; `saveParsedJob` כמסלול שמירה יחיד (כולל כפילות + `allowDuplicate`); `bulk-parse`/`bulk-save` דקים עם zod ו-`{error,code}`; UI: כפילות, אזהרות, פאנל מקור, "זוהו N משרות", "מזג עם הקודמת". פירוט מלא בסעיף "שדרוג העלאת משרות המונית" למטה. vitest 48/48, `get_errors` נקי; `tsc` מציג רק שגיאות קיימות (Prisma client ישן: `gmailJobImport`, `lastJobScannedAt`). | `crm-app/src/lib/job-text-extractors.ts` (חדש), `job-import-parser.ts`, `job-position-save.ts`, `api/positions/bulk-parse\|bulk-save\|extract-text/route.ts`, `api/job-imports/[id]/review/route.ts`, `dashboard/positions/bulk-upload/page.tsx`, טסטים ב-`src/lib/__tests__/` |

| 2026-10-11 | **אימות שדרוג bulk (LOOP, איטרציה 1):** תוקן `matchFieldLine` — שורת שדות עם `\|` וחלק שאינו שדה מתויג (`מיקום: X \| משרה חלקית`, אמוג'י בחלק שני) לא חילצה מיקום/שכר; כעת מחלץ ושומר חלק לא מזוהה בתיאור מילה במילה. יושר `openings` ב-review ל-500; תוקנה הוראת UI ("שתי שורות ריקות" אינן מפצלות). vitest ייעודי 50/50. כשלי vitest כלליים (15 קבצים/485) קיימים מראש ואינם קשורים. | `job-text-extractors.ts`, `job-imports/[id]/review/route.ts`, `bulk-upload/page.tsx`, `job-text-extractors.test.ts` |
| 2026-10-18 | **עדכוני סטטוס מרשימות Gmail הושלמו:** `gmail-update-scan` יוצר הצעות `CandidateUpdate` ממתינות ל-`IN_PROCESS` מרשימות מגייסים, רק בהתאמת שם מלא ייחודית ושמרנית; שמות חלקיים או דו-משמעיים מדולגים. אישור סקירה שומר `employmentStatus=IN_PROCESS` ו-`inProcessAt` בלי להמציא משרה, וה-UI מציג את הסטטוס. בדיקות `gmail-status-proposals` ו-`candidate-update-review`: 7/7; `get_errors` נקי. ללא שינוי schema/env/deploy/DB. | `gmail-status-proposals.ts`, `gmail-update-scan/route.ts`, `candidate-updates/[id]/review/route.ts`, `candidate-updates/page.tsx`, בדיקות ממוקדות |
| 2026-11-25 | **עדכון משרות לוגיסטיקר (נובמבר 2026) — סקריפט מוכן, dry-run בלבד, `--apply` טרם הורץ.** נוצר `update-logistiker-nov2026.js` (dry-run כברירת מחדל; גיבוי מלא ל-`C:\CRM-Backups\Logistiker-PreNov2026_<ts>.json` לפני כתיבה ועצירה אם נכשל; התאמה לפי מזהה/כותרת+מיקום מדויקים; ללא מחיקה/כיבוי; תגית `לוגיסטיקר` ב-connect בלבד; ולידציית keywords 8–15 + חובה בשני המקומות + "יתרון" נשאר יתרון; אימות קריאה-חזרה). dry-run: 16 עדכונים, 6 יצירות (סגן מנהל H&O/מכבי, מפעיל WMS H&O/מכבי, אחראי הפצה, רכזת גיוס, מחסנאי מד"א, מלגזן/מחסנאי חיפה), 3 פעילות שלא ברשימה לא ייגעו (סיסטם, מלגזן ערד, פקיד תפ"י). `node --check` עבר; איטרציה 1 ללא תיקונים. פלט dry-run: `C:\CRM-Backups\Logistiker-Nov2026-DRYRUN_20261125-095018.txt`. | `crm-app/prisma/update-logistiker-nov2026.js` (חדש) |
---

## שדרוג העלאת משרות המונית (bulk-upload) - 2026-10-11

**בעיות שאובחנו:**
- פיצול שגוי של הטקסט (CRLF / שורות ריקות)
- Gemini ללא `temperature` / `responseMimeType` עם 10 משרות בבקשה אחת
- הצמדת תוצאות למשרות לפי אינדקס
- `JSON.parse` ללא try
- אין grounding מול הטקסט המקורי
- bulk-save לא השתמש ב-`saveParsedJob` (אין בדיקת כפילות)

**החלטות:**
- `description` / `requirements` מילה במילה מהמקור
- Gemini רק לסיוע במבנה, batch של 3 משרות עם `id`
- grounding דטרמיניסטי במקום `validateTagsBatch`
- תגיות חדשות: type `POSITION`, צבע `#1d4ed8`, + תגיות מעסיק / עיר / סוג העסקה (עד 15)
- `active=false` כברירת מחדל
- כפילות (מעסיק + שם משרה) מדולגת אלא אם `allowDuplicate`
- `employmentType` 'לא צוין' ושדות ריקים נשמרים `null`
- טלפון איש קשר נשאר בתיאור

**קבצים:**
- `crm-app/src/lib/job-text-extractors.ts` (חדש)
- `crm-app/src/lib/job-import-parser.ts` (מקור אמת יחיד)
- `crm-app/src/lib/job-position-save.ts`
- `api/positions/bulk-parse`, `bulk-save`, `extract-text`
- `api/job-imports/[id]/review`
- `dashboard/positions/bulk-upload/page.tsx`
- שלוש סוויטות vitest (48/48 עוברות)

**הערות פתוחות:**
- `gmail-job-scan.ts` משתמש כעת בפרסר המשופר (טקסט דחוס לשורה אחת → בדרך כלל בלוק אחד)
- Prisma client ישן — דרוש `prisma generate` לפני build (בנפרד)
- ESLint `any` ב-`page.tsx` שורות ~101 ו-~217 היו קיימים מראש
- `npm run build` לא הורץ
- נדרשת בדיקה ידנית מול DB לא-פרודקשן: משרה בודדת, 3 משרות עם מפרידים, Excel, משרת נהגי מוניות
- לא בוצע deploy
- לא בוצע שינוי ב-`schema.prisma` / `package.json`

---

## 📜 היסטוריה מרכזית

| תאריך | אירוע |
|---|---|
| **2026-08-31** | תיקון: Email catch-all בסטטוס מועמד — הוספת בלוק catch-all ב-`candidates/[id]/route.ts` שמשגר `sendCandidateStatusChangeEmail` לכל שינוי סטטוס שלא היה מכוסה (INTERVIEW, OFFER, NEW, ACCEPTED וכו'), ל-22geder@gmail.com |
| **2026-09-03** | שינוי נמען התראות סטטוס מועמדים: `CRM_NOTIFY_DEFAULT_EMAIL` ב-`crm-app/src/lib/process-notifications.ts` מ-`22geder@gmail.com` ל-`office@hr22group.com`. טסטים ב-`process-notifications.test.ts` 5/5. לא שונו SMTP / Gmail scanner / replyTo / env. קוד מקומי; ממתין ל-deploy. |
| **2026-09-03** | בדיקה (קריאה בלבד): מייל העלאת קורות חיים מכל מגייס — אין סינון לפי משתמש. `sendCandidateUploadEmail` אחרי שמירה ב-`/api/upload` וב-`POST /api/candidates`. נמען `getNotifyEmails()` → `office@hr22group.com`. לא נשלח ב-confirmOnly / 409 / סורק Gmail. לא נדרש שינוי קוד. |
| **2026-10-06** | תיקון: מייל העלאה מכל מגייס — `sendCandidateUploadEmail` ב-`crm-app/src/app/api/upload/route.ts` הועבר למיד אחרי שמירת המועמד (fire-and-forget, בלי await), לפני תגיות ו-auto-matching; הקריאה בסוף ה-route הוסרה. נמען `office@hr22group.com`. דורש deploy. |
| **2026-11-05** | מודול חדש: פרסום בקבוצות פייסבוק (בהשראת ezpost.co.il, ללא העתקת קוד/נכסים). 8 מודלים ב-Prisma נדחפו ישירות ל-DB פרודקשן (`prisma db push`, אדיטיבי בלבד, אחרי גיבוי JSON מלא). Playwright נוסף כתלות + `chromium` ב-nixpacks.toml. ראה פירוט מלא בסעיף "משימות פתוחות" למטה. |
| **2026-11-30** | הרחבה: התאמת משרה-לעיר אוטומטית למודול פרסום בקבוצות פייסבוק + איחוד עם ה-mockup הישן `job-posting-bot`. שדה `city` חדש על `FacebookGroup` (migration מקומי, טרם רץ בפרודקשן). ראה פירוט מלא בסעיף "משימות פתוחות" למטה. |

---

## 📌 משימות פתוחות

### ⏳ [2026-11-05] מודול פרסום בקבוצות פייסבוק — סטטוס: קוד מקומי מלא, ממתין ל-deploy + QA עם חשבון אמיתי
- **DB (כבר רץ בפועל על פרודקשן! לא מקומי):** 8 מודלים חדשים (`FacebookAccount`, `FacebookGroup`, `FacebookGroupTemplate`, `FacebookPostTemplate`, `FacebookPost`, `FacebookSchedule`, `FacebookPublishLog`, `FacebookModuleSettings`) — נוצרו דרך `prisma db push` אחרי גיבוי JSON מלא (`C:\CRM-Backups\CRM-Backup-PreFacebookModule_2026-11-05_11-19.json`). אדיטיבי בלבד, נבדק שהדאטה הקיים שלם.
- `src/lib/facebook-session-crypto.ts` — הצפנת session (AES-256-GCM, נגזר מ-`NEXTAUTH_SECRET` הקיים — **אין צורך ב-env var חדש**)
- `src/lib/facebook-playwright.ts` — עטיפת Playwright (scrape קבוצות, פרסום לקבוצה, זיהוי checkpoint/captcha)
- `src/lib/facebook-schedule.ts` — חישוב `nextRunAt` ל-DAILY/WEEKLY עם timezone
- `src/lib/facebook-rate-limit.ts` — rate limiting בזיכרון
- `enhanceFacebookPostWithGemini` ב-`gemini-ai.ts` — שדרוג AI עם grounding check (דוחה טלפון/מייל/שכר מומצא)
- כל ה-API תחת `/api/facebook/*` (connect/status/disconnect/groups/groups-sync/group-templates/post-templates/posts/enhance-ai/schedules/publish-now/publish-log/settings) + `/api/cron/facebook-publish`
- קרון פנימי (node-cron) ב-`instrumentation.ts` — כל 10 דקות
- UI: `/dashboard/facebook-groups/*` (סקירה, חיבור, פוסט חדש, תזמונים, תבניות, לוג, הגדרות) + פריט ניווט "שיווק"
- סקריפט חיבור מקומי: `scripts/facebook-login-session.mjs`
- `package.json` + `nixpacks.toml` עודכנו (playwright + Chromium מ-Nix)
- 42 בדיקות vitest עוברות (הצפנה, grounding, rate-limit, nextRunAt, playwright helpers, לוגיקת הקרון המלאה עם מוקים)
- `npx tsc --noEmit` נקי (אין שגיאות facebook; 82 שגיאות pre-existing לא קשורות נשארו כפי שהיו)

**⚠️ סיכון ידוע (אושר ע"י המשתמש, לא לדון מחדש):** אין API רשמי של פייסבוק לפרסום אוטומטי בקבוצות (בוטל ב-2018). המימוש מבוסס אוטומציית דפדפן (Playwright) עם session אמיתי — מפר Automated Behavior Policy של פייסבוק, מסכן השעיית החשבון המחובר. מגבלות: 45 פרסומים/יום, 15 קבוצות/ריצה, השהיה אקראית 45-180 שניות, עצירה מיידית + השבתת כל התזמונים אם מתגלה checkpoint/captcha.

**נותר לביצוע (לא בוצע ע"י הסוכן - דורש גישה שאין לסוכן):**
1. **Deploy ל-Railway** (git commit + push את כל השינויים למעלה)
2. **הגדרת `CRON_SECRET` ב-Railway production** — חובה, אחרת הקרון הפנימי יחזיר 401 תמיד (ה-endpoint נכשל-סגור אם המשתנה חסר בפרודקשן, בכוונה)
3. **הרצת `node scripts/facebook-login-session.mjs` מקומית** ע"י המנהל, חיבור לחשבון הפייסבוק האישי (כולל 2FA), הדבקת ה-session במסך `/dashboard/facebook-groups/connect`
4. **QA עם חשבון אמיתי (Phase 8):** הסלקטורים מול facebook.com ב-`facebook-playwright.ts` הם best-effort (role/aria-label, לא class names) אך לא נבדקו מול DOM אמיתי — צפוי לדרוש כוונון אחרי חיבור חשבון אמיתי
5. בדיקה ויזואלית של מסכי ה-UI לא בוצעה (לא היו למסמן אישורי כניסה לפרודקשן כדי לא לנחש סיסמת מנהל) — לבדוק ידנית אחרי login
6. (היגיינה, לא חובה) `.facebook-state-*.json` הוסרו מ-`.gitignore` קדימה, אך נמצאו בהיסטוריית git — לא טופל

### ⏳ [2026-11-30] התאמת משרה-לעיר + איחוד job-posting-bot — סטטוס: קוד מקומי מלא ובדוק; עמודת ה-DB כבר קיימת בפועל (ראה הערה)

**עדכון אימות (אחרי השלמת הקוד):** בדיקת DB חיה (read-only, `information_schema.columns`) העלתה שהעמודה `city` על `FacebookGroup` **כבר קיימת בפועל ב-DB המחובר** - למרות שאני לא הרצתי migrate/db push בעצמי (נמנעתי בכוונה, לפי כללי database-safety). ייתכן שתהליך אחר בסביבה (המכונה משותפת, ריצים עליה כמה תהליכי node/Prisma/VS-Code במקביל) כבר סינכרן את זה. **יש לוודא שזה אכן קרה בכוונה/בבטחה לפני המשך עבודה.** נכון לבדיקה: 0 שורות ב-`FacebookAccount`, 0 ב-`FacebookGroup` (אין עדיין חשבון מחובר, כצפוי).

**מה הושלם (הכל מקומי, לא נפרס עדיין):**
- `city String?` חדש על `FacebookGroup` ב-`schema.prisma` + migration מקומי `prisma/migrations/20261130110000_add_facebook_group_city/migration.sql` (ADD COLUMN + אינדקס) - **טרם רץ בפרודקשן**, `npx prisma validate` עבר אך לא בוצע `migrate dev/deploy` (נדרשת החלטת DB מפורשת + גיבוי לפי `database-safety.instructions.md`)
- `src/lib/facebook-city-match.ts` — זיהוי עיר ישראלית מתוך טקסט חופשי (שם קבוצה / מיקום משרה), מבוסס על `israel-locations-complete.ts` הקיים; התאמה **מדויקת בלבד** בין עיר הקבוצה לעיר המשרה (לפי בקשת המשתמש)
- `src/lib/facebook-job-post.ts` — בניית תוכן פוסט ממשרה קיימת (כותרת/תיאור/מיקום/שכר/קשר וכו') ללא המצאת פרטים
- `src/app/api/facebook/groups/sync/route.ts` — מתייג `city` אוטומטית בעת סנכרון קבוצות (שומר על תיקון ידני קיים, לא דורס)
- `src/app/api/facebook/groups/[id]/route.ts` **(חדש)** — PATCH לתיקון ידני של עיר/סטטוס קבוצה בודדת
- `src/app/dashboard/facebook-groups/groups/page.tsx` **(חדש)** + טאב "קבוצות" ב-layout — סקירה/תיקון ידני חד-פעמי של תיוג הערים
- `src/app/dashboard/facebook-groups/posts/new/page.tsx` — בורר "מילוי מתוך משרה קיימת": ממלא תוכן + בוחר אוטומטית קבוצות לפי עיר תואמת (`?positionId=` נתמך גם מקישור ישיר), הבחירה האוטומטית **ניתנת לעריכה מלאה** לפני פרסום/תזמון
- `src/app/dashboard/positions/[id]/page.tsx` — כפתור "פרסם בקבוצות פייסבוק" מקשר למסך הנ"ל
- `src/app/dashboard/job-posting-bot/page.tsx` — הוחלף: ה-mockup הישן (קבוצות טלגרם/וואטסאפ מומצאות, פרסום לא פעיל) הוסר לגמרי והומר ל-redirect אל `/dashboard/facebook-groups/posts/new` (אין קישור ניווט אליו ממילא - הוגן כבטוח)
- בדיקות vitest חדשות: `facebook-city-match.test.ts` + `facebook-job-post.test.ts` (8/8 עוברות)
- `npx vitest run src/lib/__tests__/` - אין רגרסיה בקבצי facebook; כל הכישלונות (490) קיימים מראש ולא קשורים (push-subscribe, send-candidate-attachment, sync-logistikar וכו')
- `npx tsc --noEmit` - אפס שגיאות חדשות (53 שגיאות pre-existing נשארו ללא שינוי, אף אחת לא בקבצים שנגעתי בהם)
- `npx eslint` על כל הקבצים החדשים/שהשתנו - נקי

**⚠️ באג קיים שהתגלה (לא תוקן - לא קשור לשינוי הזה, מחוץ לסקופ):** `getProximateLocalities`/`areLocationsProximate` ב-`israel-locations-complete.ts` מערבבים אזורים גיאוגרפית לא קשורים (לדוגמה "תל אביב" מחזיר גם את כל אזור חיפה והגולן) בגלל ש-`normalizeLocalityComplete` ממפה "קריית אתא" בטעות ל"תל אביב" (כי "אתא" מכיל את הכינוי "תא"). בגלל זה ההתאמה כאן היא **מדויקת בלבד**, בלי הצעת "ערים סמוכות".

**נותר לביצוע (לא בוצע ע"י הסוכן - דורש אישור/גישה שאין לסוכן):**
1. ~~`npx prisma migrate dev --name add_facebook_group_city`~~ - **עדכון: עמודת ה-city כבר קיימת בפועל ב-DB** (ראה הערת אימות למעלה) - לוודא שזה תקין ולא תוצאה של טעות/ריצה לא מכוונת
2. לאחר חיבור חשבון פייסבוק אמיתי וסנכרון קבוצות (סעיפים 3-4 במשימה הקודמת למעלה) - לבקר במסך "קבוצות" ולוודא שהעיר זוהתה נכון, לתקן ידנית היכן שצריך
3. שאר הפריטים הפתוחים של המודול המקורי (deploy, CRON_SECRET, חיבור חשבון, QA Phase 8) עדיין רלוונטיים במלואם - ראה משימה למעלה
4. **בעיה נפרדת ולא קשורה שנמצאה:** `npx next build` מלא נכשל כרגע בגלל תלות חסרה (`jimp`, דרושה ל-`baileys`) מעבודה אחרת לא-committed בסביבה (WhatsApp Web) - לא טופל, לא בסקופ, חוסם דיפלוי של הפרויקט כולו (לא רק המודול הזה) עד שיתוקן

### ⏳ [2026-10-06] Deploy תיקון מייל העלאה מכל מגייס — סטטוס: קוד מקומי, ממתין לפרודקשן
- `sendCandidateUploadEmail` ב-`/api/upload` רץ מיד אחרי שמירת המועמד (fire-and-forget), לפני תגיות/matching
- נמען נשאר `office@hr22group.com`
- מטרה: timeout/matching לא ימנעו מייל כשמגייסים (למשל ליאל) מעלים מהדשבורד

### ⏳ [2026-09-03] Deploy נמען התראות סטטוס — סטטוס: קוד מקומי, ממתין לפרודקשן
- ברירת מחדל בקוד: `office@hr22group.com`
- אם ב-Railway מוגדר `CRM_NOTIFY_EMAIL` עם 22geder — לעדכן ידנית שם (ה-env גובר על ברירת המחדל בקוד)

### ✅ [2026-08-31] הוספת לקוח — טחנת האבן קואופ בע"מ — סטטוס: הושלם, ממתין להפעלת endpoint

**מה נוצר:**
- Route: `src/app/api/positions/add-stonemillcoop/route.ts`
- הפעלה: `GET /api/positions/add-stonemillcoop?key=twenty2stonemillcoop2026`
- מעסיק: טחנת האבן קואופ בע"מ | jobs@stonemillcoop.co.il | www.StoneMillCoop.com | רחובות
- משרה 1: נציג/ת מכירות טלפוניות — רחובות | 8,000 ₪ + עמלות עד 7,000 ₪
- משרה 2: מתאמ/ת ייבוא — רחובות | 12,000–14,000 ₪
- תגיות: ~40 תגיות עם צבעים לכל משרה

**להשלמה:** הרצת `GET /api/positions/add-stonemillcoop?key=twenty2stonemillcoop2026` בפרודקשן

---

## 2026-11-24 — Video-learning skills + market research + post-design upgrade
- Incident: PreToolUse hook (.github/hooks/dangerous-commands-guard.json) blocked ALL tools ('hook errored'). Root cause: PowerShell 5.1 mis-parses a .ps1 with Hebrew and no UTF-8 BOM / an over-quoted inline command. Fixed: .github/hooks/scripts/guard-dangerous-commands.ps1 is ASCII-only with try/catch fail-open; JSON calls it with -NoProfile -ExecutionPolicy Bypass -File. Tested isolated on PS 5.1 (normal cmd passes, 'git push --force' asks, empty/garbage stdin passes). Rule: hook scripts must stay ASCII-only or UTF-8 with BOM and fail-open.
- Skills installed in .github/skills: watch, listen, read, youtube-transcript (psabbagh/*-skill, mmockus/youtube-transcript-skill); security-reviewed; yt-dlp/whisper tools live in ~/.cache/learning-skills; library ~/learning-library. Norton did not interfere. YouTube rate-limits (429/bot-check) after heavy use — space out requests.
- Research (6 topics, all from verified YouTube videos; digests in the Copilot session files folder, not in repo): paid ads Meta (27 videos/16.0h), post design (48/20.3h), marketing capabilities (22/19.8h), sales books (23/23.8h), AI CRM (25/17.0h), recruiting/staffing (29/25.5h). Caveat: transcripts were read as extracts (about 10-45%, frames for few videos), vendor numbers are claims, Israel-specific evidence thin.
- Key findings: (1) measure cost per QUALIFIED candidate; send recruiter-approved leads back to Meta as QualifiedLead via CAPI for Click-to-WhatsApp; (2) conflict between our flexible_spec 15-17 interests / ad-set-per-city and 2026 consensus (broad/Advantage+, consolidate to ~50 events/week) — check targeting_automation.advantage_audience before changing; needs user approval; (3) creative diversity (person/format/visual/hook) not recolored templates; (4) top CRM gaps: two-way WhatsApp + AI screening, employer pipeline, self-scheduling, source attribution per candidate, sequences with auto-stop, funnel analytics; (5) honest advantage: Hebrew/RTL, Israeli geography/radius, evidence-based matching with abstention, low cost; NOT an advantage: 'WhatsApp-first', 'FB ad->lead flow' (not in code); (6) quick wins without schema change: speed-to-lead alerts, interview reminder ladder.
- Post design: NEW skill .github/skills/22jobs-post-design/SKILL.md; rule 11 in 22jobs-facebook-ads/SKILL.md replaced by pointer + palette (blue field/ink, orange single accent, red urgency only, contrast >=4.5:1, never white on #F97316); rule 10 unchanged (22JOBS brand only). NEW crm-app/scripts/build-posts.mjs (2 themes, feed 1080x1350 + story 1080x1920 safe zones, WhatsApp-only CTA, contrast/size guards, no new deps). Old build-posts-nov*.mjs left as legacy (remove only with approval). Hypotheses untested: blue vs white field, salary vs role hero, safe-zone % (verify vs Meta).
- Pending approvals: any schema.prisma change (employer pipeline, reminders.employerId, source attribution), advanced-matching/gemini-ai changes, package.json, campaign targeting changes on live Meta account, deleting legacy scripts. Legal check needed for WhatsApp/SMS automated cadences (Israeli anti-spam/consent) and Google for Jobs availability in Israel.
- Nothing committed in this session.

---

## עדכון משרות MRG – 25.11.2026
**מה בוצע:** עדכון משרות לפי טבלת MRG (68 שורות; מגייסים: יעל / שירן / יונתן; מותגים: אייס, אוטודיפו, ביתילי, אורבן, דובלה).
- **סקריפט:** `crm-app/prisma/update-mrg-nov2026.js` — DRY-RUN כברירת מחדל; `--apply` כותב גיבוי JSON ל-`C:\CRM-Backups`; אידמפוטנטי; בלי מחיקה; לא דורס תיאור/דרישות קיימים.
- **מעסיק:** EMG, id `bc525083-0c35-402f-9f47-f3d5365841b8` (אין מעסיק 'קבוצת MRG' נפרד).
- **תוצאה:** 20 עדכונים; 14 משרות חדשות (עילוט x6, תלפיות נציג און ליין, באר שבע ואשקלון קופאים, רגבה/חוצות עוזר צמיגאי, מבקיעים ו'מרכז בילו' צמיגאי, ביתילי ראשל"צ/עין שמר); עוד 10 תיקוני דרישות (סימון חובה/יתרון); מילוי תיאור לקופאי אשדוד ולמחסנאי פולג.
- **מוכנות:** 75 משרות פעילות READY.

**הנחות שדורשות אישור:**
1. 'עילוט' נרשמה כ-'נצרת – עילוט'.
2. צמיגאי 'מרכז' נרשם כ-'בילו – צומת בילו'.
3. תאריכי פתיחה לא נשמרים (אין שדה מתאים).
4. משרות פעילות שאינן בטבלה לא הושבתו (דוח בלבד).

**פתוח:** 3 משרות חוצות (סגן ACE, אינטרנט ACE, עוזר צמיגאי דיפו) עם מיקום 'חוצות (מרכז קניות)' שאינו עיר מדידה — נדרשת עיר.

**⚠️ אזהרה:** אין להריץ `seed-mrg-positions.js` ו-`update-emg-oct2026.js` — יוצרים כפילויות / מכבים משרות.

---

## ✅ [2026-12-01] מודול פרסום קבוצות פייסבוק — חיבור חשבון אמיתי + תיקוני דיוק/ביצועים קריטיים — נפרס לפרודקשן ואומת חי

**הקשר:** חשבון פייסבוק אמיתי חובר (`office@hr22group.com`, דרך `facebook-login-session.mjs` + הדבקת session ב-`/dashboard/facebook-groups/connect`). תוך כדי שימוש אמיתי התגלו ותוקנו שלוש בעיות ייצור רציניות, כולן נבדקו קצה-לקצה מול הסביבה החיה:

1. **(קריטי) תקיעת סנכרון לשעות** — `scrapeJoinedGroups` עשה `link.locator("img").first().getAttribute("src")` בלי timeout מפורש; ברירת המחדל של Playwright (30 שנ') חלה על כל קבוצה שבה לא נמצאה תמונה. עם ~447-726 קבוצות זה יכול היה לתקוע ריצה שלמה לשעות (אושר חי: סנכרון לא הסתיים אחרי 8+ דקות בלי שום שורת סיום/שגיאה בלוגים). תוקן ב-commit `84e7166` (הוספת timeout קצר מפורש — תיקון ביניים).
2. **(דיוק) זיהוי עיר מפספס ערים עם מילת יחס דבוקה** — `detectIsraeliCityInText` דרש גבול-מילה נוקשה, ולכן פספס "בחיפה"/"לאשדוד"/"מרמת גן" (מילות יחס עבריות נדבקות למילה הבאה בלי רווח — תקין דקדוקית, לא טעות). אושר חי: "דרושים - עבודות בחיפה והסביבה" תויג `city: null`. תוקן ב-commit `10a13db` — מתיר עד 3 מילות-יחס עבריות דבוקות (ב/ל/מ/ו/ה/כ/ש) *לפני* ההתאמה המדויקת, בלי לפגוע בגבול-המילה הימני/במינימום-3-תווים שמנע את באג ה"י"/"ט" המקורי. תוצאה מדודה: כיסוי עיר עלה מ-280 ל-331 קבוצות (מתוך 726) בריצה הבאה.
3. **(ביצועים) "מס" timeout על חיפוש תמונה שכמעט אף פעם לא מצליח** — גם אחרי תיקון #1, חיפוש התמונה עדיין המתין עד 1.5 שנ' *בכל קבוצה* (כי הסלקטור לא תואם בפועל את ה-DOM של פייסבוק — 0/726 תמונות נמצאו בשתי ריצות נפרדות) — סנכרון אחד נמדד ב-~32 דקות בגלל זה בלבד. תוקן ב-commit `7de7dc8`: הוחלף ל-`elementHandle().evaluate()` שקורא את ה-DOM הקיים ישירות בלי מנגנון ה-actionability/timeout של Playwright בכלל. תוצאה מדודה: סנכרון באותה סביבה (726 קבוצות, 629 נסרקו בריצה) ירד מ-~32 דקות ל-**107.6 שניות**.

**אימות סופי (אחרי שלושת התיקונים, מול ה-DB החי בפרודקשן):**
- `lastSyncedGroupsAt` מתעדכן תוך ~דקה-שתיים, לא תקוע (`isPublishing: false`)
- 726 קבוצות סה"כ, 450 מתויגות `isJobRelated`, 331 עם `city` מזוהה
- `bogusShortCityTagCount: 0` — אפס תיוגי-שווא של קודי-שכונה בני אות אחת/שתיים (ה"ט"/"י" המקורי)
- דגימת שמות קבוצות `isJobRelated=true` ו-`false` נבדקה ידנית — כל הדוגמאות נכונות (קבוצות "דרושים" אמיתיות מול הכרויות/נדל"ן/שעונים וכו')

**⚠️ פער פתוח שנשאר ללא טיפול (לא בסקופ, לא נפתר):** `imageUrl` עדיין 0/726 בפועל — הסלקטור `img` בתוך לינק הקבוצה לא תואם את מבנה ה-DOM האמיתי של פייסבוק. דורש בדיקת DOM אמיתית (session אינטראקטיבי מחובר) כדי לתקן כראוי; מחוץ ליכולת הסוכן הנוכחית.

**קבצים ששונו:** `src/lib/facebook-playwright.ts`, `src/lib/facebook-city-match.ts`, `src/lib/__tests__/facebook-city-match.test.ts` — כל השינויים נבדקו (vitest + eslint + `next build`) לפני כל deploy, דרך ה-worktree המבודד `TWENTY2CRM-wt-facebook-buildfix` (ה-worktree הראשי היה על branch אחר).

---

## 🔧 [2026-12-02] מודול פייסבוק — ה-cron לא היה רשום, חיזוק סלקטורים, תקרת ניסיונות — commits `65d166f`, `142466b`

**הממצא המרכזי:** המשתמש שאל אם הפוסטים מאתמול באמת פורסמו. בדיקה read-only ב-prod הראתה 3 תזמונים ב-`PENDING`, `FacebookPublishLog` **ריק**, publishesToday 0 — **שום דבר לא פורסם מעולם**. הסיבה: `src/instrumentation.ts` רשם jobs לתזכורות/מייל/שיחות אבל **אף פעם לא ל-`/api/cron/facebook-publish`**.

**תיקונים:**
1. `65d166f` — נוסף cron `*/10 * * * *` שקורא ל-`${NEXTAUTH_URL}/api/cron/facebook-publish` עם `X-Cron-Secret` (לוג: `📘 Facebook publish: N published, M remaining`). ✅ נרשם בלוג ההפעלה של Railway.
2. ריצה ראשונה נכשלה ב-2 קבוצות: `getByText(/מה בא לך לכתוב|write something/i)` לא נמצא תוך 15s — הסלקטור לא תואם ל-DOM החי. בנוסף נמצא **באג retry אינסופי**: קבוצות שנכשלו לא הוחרגו, אז התזמון המוקדם ביותר חזר על אותן קבוצות כל 10 דקות וחסם את כל השאר.
3. `142466b` — `publishPostToGroup` נכתב מחדש: המתנה ל-networkidle + גלילה קטנה; זיהוי `NOT_MEMBER` (כפתור הצטרפות); `COMPOSER_TRIGGER_PATTERN` עם וריאנטים רבים HE/EN ו-3 אסטרטגיות locator; הקלדה דרך `keyboard.insertText` (בטוח ל-Lexical); כפתור פרסום בתוך `[role=dialog]`; הצלחה = הדיאלוג נסגר (אחרת `DIALOG_STILL_OPEN`); כל שגיאה מצרפת `describePageState()` (url ללא query, title, ספירות buttons/textboxes/dialogs/joinButtons — בלי PII). ב-cron: `MAX_ATTEMPTS_PER_GROUP = 2` — קבוצה שנכשלה פעמיים נזנחת, התזמון מסתיים כ-`COMPLETED` / `PARTIALLY_COMPLETED` / `FAILED`, ומנהלים מקבלים התראה.
4. `b888e73`, `401f020`, `6bd710b` — איטרציות לפי האבחון החי: (א) `dismissOverlays` סוגר פופאפים שאינם הקומפוזר; (ב) **הוסר** fallback שלחץ על textbox כללי — הוא תפס **תיבת תגובה** בפיד (`role=article`), מסוכן; (ג) האבחון חשף שה-placeholder העברי הנוכחי של פייסבוק הוא **"כאן כותבים…"** — נוסף לתבנית; (ד) דיאלוג "התראות" נסתר נשאר ב-DOM, לכן הקומפוזר מזוהה לפי **עורך גלוי** בתוך דיאלוג כלשהו (`:visible`) והדיאלוג = `xpath=ancestor::*[@role="dialog"][1]`; כפתור "פרסם"/קובץ/בדיקת סגירה — כולם בהיקף הדיאלוג הזה. `describeComposerHints` מדפיס טקסטי placeholder (שם אחרי פסיק מוסתר).

**✅ תוצאה חיה (2026-12-02 06:00 UTC):** 3 פרסומים ראשונים `SUCCESS` ברצף (דרושים בחיפה|קריות|עכו, דרושים/דרושות חיפה והקריות, דרושים חיפה והקריות) — הצינור עובד מקצה לקצה.

**⚠️ מלכודת תפעולית:** כל deploy הורג ריצת cron באמצע ומשאיר `isPublishing=true` על החשבון; השחרור האוטומטי רק אחרי `maxRunDurationMinutes(60)+5` דק'. במהלך העבודה שוחרר ידנית 4 פעמים (`updateMany` על נעילה ישנה מה-deploy). שיפור אפשרי: לשחרר נעילה ב-`register()` של instrumentation בעליית התהליך.

**איך לאמת פרסום:** דף "יומן" (`/dashboard/facebook-groups/logs`) מציג SUCCESS/FAILED לכל קבוצה עם `errorMessage` הכולל את מצב הדף. `railway logs | Select-String "Facebook publish"` לריצות ה-cron.

**הערות:** `instrumentation.ts` ב-repo הראשי שייך ל-branch של סוכן אחר — נערך רק עותק ה-worktree. הטסט `instrumentation-background-jobs-safety.test.ts` שבור מראש (56 כשלונות ללא השינוי). תזמון ישן `59d4aeb6…` עם 16 קבוצות (לפני התקרה) — ה-cron חותך ל-maxGroupsPerRun, עובד בשתי ריצות. `imageUrl` עדיין 0/726 (לא נפתר).

---

## ✅ [2026-12-02] מודול פייסבוק — טייס אוטומטי: משרות חדשות קודם, אח"כ השאר, עד 120/יום — commit `7eedecb`

**הבקשה:** שהמערכת תפרסם לבד בלי שהמשתמש יבחר: משרה חדשה שעולה → למעלה ומתפרסמת ראשונה; כשנגמרו החדשות ממשיכים לשאר עד 120 פרסומים ביום, בקבוצות רלוונטיות בלבד; הוספה ידנית נשארת אפשרית; אזהרה קבועה שפרסום אוטומטי פעיל ושומר על כללי פייסבוק. המשתמש אישר schema (3 שדות), cooldown 3 ימים, הפעלה מיידית.

**Schema (הוספה בלבד, migration `20261202120000_add_facebook_autopilot`):** `FacebookModuleSettings` + `autopilotEnabled Boolean @default(true)`, `autopilotRepublishAfterDays Int @default(3)`, `autopilotLastRunAt DateTime?`.

**איך זה עובד:**
- `runAutopilot()` ב-`facebook-publish-board.ts`, נקרא מה-cron (`/api/cron/facebook-publish`, כל 10 דק') **רק כשאין תזמון שממתין לריצה**. סדר הבדיקות: מודול+טייס פעילים → חשבון CONNECTED → בעלים (`connectedById`, fallback ADMIN ראשון) → `QUEUE_BUSY` אם יש תזמון חי שמגיע תוך שעה (ידני תמיד קודם) → `remainingQuotaToday() > 0` → `pickAutopilotCandidates(board, {republishAfterDays, maxPositions:1})` → `publishPositions(mode:"NOW")`. אם נוצר תזמון — הקרון ממשיך ומעבד אותו **באותו תקתוק**.
- `pickAutopilotCandidates` (ליבה טהורה, `facebook-publish-board-core.ts`): (1) NEVER עם קבוצות ובלי תזמון חי — **החדשה ביותר קודם**; (2) PUBLISHED שפורסמה לפני ≥N ימים — הישנה ביותר קודם. מדלג על NO_GROUPS/IN_PROGRESS. משרה אחת לכל תקתוק (≤15 קבוצות לריצה; פוסט עם 41 קבוצות מתפצל ל-3 אצוות ב-40 דק' מרווח ע"י `planMultiPostBatches`).
- מיון הלוח שונה: בתוך מעסיק NEVER ממוין **חדש→ישן** (היה ישן→חדש); מעסיקים לפי "המשרה הכי חדשה שטרם פורסמה" ואז כמות.
- הגדרות: מתג + cooldown ב-`/dashboard/facebook-groups/settings` (API `PATCH /api/facebook/settings` מקבל `autopilotEnabled`, `autopilotRepublishAfterDays` 1–30). `AutopilotBanner` (`components/facebook/autopilot-banner.tsx`) ב-layout של כל דפי הפייסבוק — באנר ענבר "פרסום אוטומטי פעיל … לא לחרוג מהמגבלות".
- תשובת הקרון כוללת `autopilot: {enqueued, reason|title, groupCount}`; לוג `📘 Facebook autopilot: queued "..." to N groups`.

**אימות בפרוד (12:25):** migration רצה, `autopilotEnabled=true`; `runAutopilot()` החזיר `QUEUE_BUSY` (המשתמש תזמן ידנית הבוקר ~30 תזמונים, 39 פורסמו היום) — הטייס ייכנס לפעולה כשהתור הידני יתרוקן. `nextUp` מאומת: לאשינג חיפה (27.11, 41 קבוצות) → ביתילי (25.11). 87/87 טסטים, eslint/tsc נקיים, `next build` עבר.

**הערות:** `next build` ב-worktree נכשל פעמיים ב-`EPERM unlink .next/...` (נעילת OneDrive) — `Remove-Item -Recurse .next` פתר. אחרי deploy שוחררה נעילה יתומה אחת (`isPublishing`).

---

## ✅ [2026-12-02] מודול פייסבוק — "לוח פרסום": פוסט מוכן לכל משרה + קבוצות העיר אוטומטית + יומן פרסום כטבלה — commit `0482782`

**הבקשה:** המשתמש רצה שלא יצטרך לבחור כלום: כל משרה של כל מעסיק מוכנה מראש עם פוסט וקבוצות הדרושים של העיר שלה (משרה בלוד → כל קבוצות לוד), מה שפורסם יורד למטה, "בחר הכל", ותזמון ידני ישירות מהרשימה בלי להיכנס למשרה. בנוסף טבלת יומן עם חיפוש.

**Schema (תוספת בלבד, migration `20261202100000_add_facebook_ready_posts`):** `FacebookPost` + `source` (`MANUAL`/`AUTO_POSITION`), `positionId` (מחרוזת, **בלי relation** — מחיקת משרה לא מוחקת היסטוריה), `targetCity`, `suggestedGroupIds` (דריסה ידנית בלבד; `null`/`[]` = אוטומטי לפי עיר), `@@index([positionId])`.

**קבצים:**
- `src/lib/facebook-publish-board-core.ts` — לוגיקה טהורה: `selectGroupsForPosition` (קבוצות דרושים פעילות עם עיר זהה + ארציות באותה קטגוריה שאינה GENERAL), `computeBoard` (מצבים `NEVER`/`IN_PROGRESS`/`PUBLISHED`/`NO_GROUPS`; מיון: טרם פורסם → פורסם (הישן קודם) → בתהליך → ללא קבוצות; מעסיקים לפי כמות לא-פורסם). 9 טסטים.
- `src/lib/facebook-publish-board.ts` — שירות Prisma: `buildBoard`, `ensureReadyPost` (פוסט AUTO_POSITION אחד למשרה למשתמש; התוכן נשמר ברגע שנוצר — `PATCH resetContent` מחדש), `updateReadyPost`, `publishPositions` (תכנון גלובלי ב-`planMultiPostBatches`, טרנזקציה אחת ליצירת תזמונים, `remainingQuotaToday` רק כשמתחילים עכשיו).
- `src/lib/facebook-limits.ts` — `planMultiPostBatches` — רצף גלובלי בין פוסטים: 15 קבוצות/פוסט, 120 פוסטים/יום, 40 דק' בין אצוות, עודף נדחה לימים הבאים. 13 טסטים.
- API: `GET /api/facebook/board`, `POST /api/facebook/board/publish` (10/שעה; `mode` NOW/ONCE/RECURRING), `PATCH /api/facebook/board/[positionId]` (120/שעה). `GET /api/facebook/publish-log` שודרג: `q` (קבוצה/עיר/שם פוסט/עיר יעד), `status`, `from`/`to`, `take≤500`, מחזיר גם `summary` (groupBy). תואם לאחור.
- UI: `dashboard/facebook-groups/board/page.tsx` (טאב "לוח פרסום" — KPI, חיפוש, סינון מצב, בחר-הכל/לפי מעסיק, הרחבת קבוצות + עריכת תוכן, סרגל פעולה דביק: פרסם עכשיו / תזמן פעם אחת / חוזר); `logs/page.tsx` נכתב מחדש כטבלה (KPI קליקבילי, חיפוש עם debounce, סטטוס, טווח תאריכים, 100/200/500 שורות, ייצוא CSV עם BOM, קישור לקבוצה).
- **באג זיהוי עיר שנמצא בדרך:** "לוד - אזור תעשייה" זוהה כ-"אזור" (עיירה אמיתית) כי `ALL_ISRAEL_LOCALITIES` כולל שכונות/אזורי תעשייה. תוקן ב-`facebook-city-match.ts`: זיהוי דו-שלבי (ערים אמיתיות מ-`ISRAELI_CITIES` קודם, אח"כ כל היישובים) + `AMBIGUOUS_CITY_LOOKAHEAD` ל-"אזור" (לא לפני תעשי/מרכז/צפון…). עשוי לשפר תיוג ערים של קבוצות קיימות בסנכרון הבא.

**אימות:** 84/84 טסטי facebook, eslint נקי, `tsc` נקי לקבצי facebook, `next build` עבר ב-worktree. **לאחר deploy — לזכור לשחרר נעילת `isPublishing` יתומה** (ראה מלכודת תפעולית למעלה).

---

## ✅ [2026-12-01] מודול פייסבוק — טלפון מגייס קבוע, סיווג אוטומטי לפי עיר/תחום, תזמון אוטומטי 15/120, עיצוב מחדש — commit `c0e9e80`

**דרישות המשתמש:** (1) טלפון המגייס **0507358667** בכל פוסט; (2) קבוצות מסודרות אוטומטית לפי ערים / אנשי מכירות / סוג עבודה עם תבניות מוכנות כך שלא צריך לבחור ידנית; (3) "בחר הכל"; (4) תזמון אוטומטי עם תקרות קשיחות **15 קבוצות לפוסט** ו-**120 פוסטים ביום**; (5) כל דפי המודול מעוצבים.

**מה נבנה:**
- `src/lib/facebook-job-post.ts` — `RECRUITER_PHONE` + `ensureRecruiterPhoneInPost()`; מופעל ב-cron הפרסום וב-enhance-ai, כך שהטלפון תמיד נוכח גם אם המשתמש/AI מחק אותו.
- `src/lib/facebook-group-category.ts` — מסווג 13 תחומי עיסוק (מכירות, נהגים, לוגיסטיקה, סיעוד, אבטחה, הייטק, שירות לקוחות, אירוח, בנייה, ניקיון, חינוך, משרד, סטודנטים) + GENERAL. שדה חדש `FacebookGroup.category` (migration `20261201190000_add_facebook_group_category_and_limits`, אדיטיבי).
- `src/lib/facebook-auto-templates.ts` — `refreshAutoGroupTemplates(userId)`: תבניות "דרושים - {עיר}", "תחום - {תחום}", "{תחום} - {עיר}" (≥3 קבוצות), "כל קבוצות הדרושים". רץ אוטומטית אחרי כל סנכרון + ידנית מכפתור "רענן תבניות מוכנות".
- `src/lib/facebook-limits.ts` — `MAX_GROUPS_PER_POST=15`, `MAX_POSTS_PER_DAY=120`, `BATCH_STAGGER_MINUTES=40`; `planBatchSchedules()` טהור. `src/lib/facebook-schedule-create.ts` — יצירה מרוכזת של תזמונים מפוצלים, משותף ל-`/api/facebook/schedules` ו-`/api/facebook/publish-now`. תקרות נאכפות גם ב-cron (clamp), ב-settings (zod), וב-status. ברירת מחדל `dailyPublishLimit` 45→120.
- UI: ערכת רכיבים משותפת `src/components/facebook/facebook-ui.tsx` (StatTile/Segmented/GroupAvatar/CategoryBadge/EmptyState/PageIntro). דפים שעוצבו מחדש: קבוצות (לפי עיר / לפי תחום / רשימה), פוסט חדש (בחירה חכמה בצ'יפים לפי עיר/תחום, בחר הכל, תצוגה מקדימה של פיצול ל-N פוסטים, בחירה אוטומטית ממשרה לפי עיר + תחום), תבניות (אריחים לפי סוג), תזמונים (ציר זמן לפי יום עם מונה X/120), הגדרות (תקרות קבועות מוצגות).

**בדיקות:** 68/68 vitest, eslint נקי, `next build` עבר ב-worktree. נדחף ל-`main` (`c0e9e80`), Railway מחיל את ה-migration ב-deploy.

**פערים פתוחים:** `imageUrl` עדיין 0/726 (ללא שינוי); פרסום אמיתי ראשון מומלץ לבצע ידנית לקבוצה אחת לפני "בחר הכל"; לוודא `CRON_SECRET` מוגדר ב-Railway.

## ✅ [2026-12-02] בוט קולי (אביגדור מ-22JOBS) + תור חיוג ללידים — סטטוס

**בוט קולי:** `voice-bot/server.js` סופי ומאושר ע"י המשתמש (סקריפט כן/לא, סגירה קצרה, Resend למייל, backstop ניתוק 60ש'). מוזג ל-`main` ב-PR #3.

**Hub גיוס לקוחות (PR #5, ענף `feat/client-recruitment-hub`, workstream אחר) — מוזג ל-main 01.12 20:00:**
- עמוד `/dashboard/client-outreach` (אדמינים בלבד): ייבוא מספרים (הדבקה/CSV), מעקב "מעוניין/לא" (`voiceCallInterested`).
- **חייגן אוטומטי רציף** — `crm-app/src/lib/client-lead-calls.ts`: א׳–ה׳ 10:00–19:00, 40/יום, 13 דק' בין שיחות, claim אטומי, cron `/api/cron/call-outreach-queue` כל דקה, השהיה דרך `ClientOutreachSetting.callAutomationPaused`.

**פערים ידועים ב-main:**
- התור האוטומטי משתמש בכלל "לא חויג מעולם" ולא 450 יום (ה-450 נאכף רק בכפתור הידני).
- `voiceCallFollowedUp` לא מוצג בטבלת השיחות.
- אין זיהוי אמיתי של סיום שיחה — רק מרווח זמן 13 דק'.
- שעות/תקרה/מרווח לא ניתנים לעריכה מה-UI.

**החלטה — ענף `feat/client-outreach-email-leads` לא ימוזג:** מכיל 2 קומיטים לא ממוזגים (`435d24c` עמוד voice-leads, `3d94a75` תור חיוג `client-voice-call-queue.ts`) — **כפילות** ל-PR #5 (היו יוצרים שני חייגנים). הענף 19 מאחורי main, 6 קבצים חופפים. אם רוצים לשחזר משם (one-call-at-a-time עם `markVoiceCallFinished`, 450-יום בתור) — לפורט ידנית ל-`client-lead-calls.ts`.

**אזהרה:** עץ העבודה המקומי מכיל ~40 קבצים לא-committed של סוכן אחר (Facebook groups/WhatsApp) — לא לגעת.
