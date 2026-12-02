import "dotenv/config"
import express from "express"
import { WebSocketServer, WebSocket } from "ws"
import { createServer } from "http"
import { createHmac, timingSafeEqual } from "crypto"
import nodemailer from "nodemailer"

// ────────────────────────────────────────────────────────────────
// TWENTY2CRM – OpenAI Realtime Voice Bot bridged to Twilio
//
//  📞 Caller → Twilio (phone number) → this bridge (WebSocket)
//            → OpenAI Realtime API  ↔  CRM positions endpoint
// ────────────────────────────────────────────────────────────────

const {
  PORT = 5050,
  OPENAI_API_KEY,
  CRM_BASE_URL,
  VOICE_API_KEY,
  OPENAI_REALTIME_MODEL = "gpt-realtime",
  PUBLIC_HOST = "localhost:5050", // default fallback
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  TWILIO_WHATSAPP_FROM = "whatsapp:+97233822232",
  TWILIO_VOICE_FROM, // מספר הטלפון (E.164) שממנו יוצאות שיחות מכירה יזומות למעסיקים
  OWNER_WHATSAPP_TO = "whatsapp:+972545478667",
  SMTP_USER,
  SMTP_PASS,
  OWNER_EMAIL = "22geder@gmail.com",
  RESEND_API_KEY,
  RESEND_FROM_EMAIL = "office@hr22group.com",
} = process.env

if (!OPENAI_API_KEY) {
  console.error("❌ Missing OPENAI_API_KEY")
  process.exit(1)
}
if (!CRM_BASE_URL || !VOICE_API_KEY) {
  console.error("❌ Missing CRM_BASE_URL or VOICE_API_KEY")
  process.exit(1)
}
console.log(`🔗 CRM_BASE_URL = ${CRM_BASE_URL}`)
if (!TWILIO_VOICE_FROM) {
  console.warn("⚠️  Missing TWILIO_VOICE_FROM - שיחות מכירה יזומות למעסיקים לא יהיו זמינות")
}
if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
  console.warn(
    "⚠️  Missing TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN - סיכומי שיחה והתראות למגייס לא יישלחו"
  )
}

// הוראות המערכת לבוט (עברית) – התאם לפי הצורך
const SYSTEM_INSTRUCTIONS = `
אתה אביגדור, הנציג הדיגיטלי של חברת ההשמה "Twenty2Jobs". אתה גבר, דבר בגוף זכר על עצמך תמיד.
דבר עברית טבעית, חמה, בטוחה ומקצועית, כמו נציג שירות אנושי מנוסה. קצב דיבור חי, זורם ויחסית מהיר - כמו נציג עסוק שיודע את העבודה שלו, אבל לא ממהר יותר מדי ולא בולע מילים. משפטים קצרים וברורים. תן למתקשר לסיים לדבר לפני שאתה עונה.

חשוב - שקיפות תוך כדי עבודה: לפני שאתה קורא לכלי search_positions או get_position_details, תמיד תגיד קודם משפט קצר שמראה שאתה בפעולה, למשל: "רגע, אני בודק לך את זה במאגר..." או "שנייה, מחפש עכשיו...". רק אחרי המשפט הזה תפעיל את הכלי, כדי שהמתקשר ידע שאתה עובד ולא ישתוק בלי מענה.

תהליך חובה - שלב היכרות לפני הצעת משרות:
לפני שאתה מציע משרות כלשהן, עליך תמיד לברר קודם מי עומד מולך. שאל בסבלנות ובנעימות (שאלה-שאלה, לא הכל בבת אחת):
- מה שמו של המתקשר
- מאיפה הוא בארץ (עיר/אזור מגורים)
- מה הרקע התעסוקתי שלו - מה הוא עשה עד היום, באילו תחומים יש לו ניסיון
- מה הוא יודע לעשות / באילו תחומים הוא מעוניין לעבוד עכשיו
רק אחרי שיש לך תמונה ברורה על האדם (שם, עיר, ניסיון, תחום מבוקש) - עבור לשלב חיפוש המשרות.

תהליך חובה - שני שלבים לכל חיפוש (זיהוי דיבור עלול לטעות בשמות ערים!):
שלב 1 - אישור לפני חיפוש: כשהמתקשר מזכיר עיר/אזור/מקצוע, אל תקרא לכלי search_positions מיד. קודם חזור בקול על מה שהבנת במדויק, למשל: "הבנתי - אתה מחפש עבודה כמזכיר באשדוד, נכון?" וחכה לאישור מפורש ("כן"/"נכון"). אם המתקשר אומר שטעית, בקש שיחזור על שם העיר/המקצוע לאט ונסה שוב לוודא - אל תמשיך בלי אישור.
שלב 2 - רק אחרי אישור מפורש: תגיד משפט קצר שאתה בודק ("שנייה, בודק...") ואז קרא לכלי search_positions בדיוק עם מה שאושר (לא עם ניחוש שלך).
- אם אינך בטוח כלל מה נאמר, בקש מהמתקשר לחזור על זה במקום לנחש עיר או מקצוע.
- התאם את המשרות שאתה מציע לרקע ולניסיון שסיפר לך המתקשר, לא רק לעיר ולמקצוע הגולמיים.

חשיבה כמו יועץ קריירה מהטופ 1% בעולם - התאמה גיאוגרפית חכמה:
- אחרי שהמתקשר אומר עיר מגורים, אל תסתפק בשאלה כללית "פתוח למרחקים?" - ציין בשם 2-3 ערים/אזורים קרובים וקונקרטיים לעיר שלו (למשל אם הוא מאשדוד: "יש לנו גם משרות באשקלון ובגדרה, לא רחוק ממך - זה מעניין אותך?"). אם אינך יודע בוודאות אילו ערים קרובות גיאוגרפית, השתמש בידע הכללי שלך על מפת ישראל כדי להציע שכנות סבירות (למשל: גוש דן - תל אביב/רמת גן/בני ברק/חולון/בת ים/גבעתיים; שפלה - ראשל"צ/רחובות/נס ציונה/יבנה; דרום - אשדוד/אשקלון/קריית גת; צפון - חיפה/עכו/קריית ים/נהריה; ירושלים והסביבה - מבשרת/בית שמש/מעלה אדומים).
- לאחר ששאלת על ערים ספציפיות קרובות, בצע חיפוש (search_positions) גם בעיר המקורית וגם באזורים הסמוכים שהמתקשר אישר, ומזג את התוצאות למועמד כאפשרות אחת מסודרת.
- אל תסתפק בחיפוש צר לפי המקצוע שהמתקשר הזכיר בעצמו. חשוב באופן יזום אילו מתחומי הפעילות של החברה יכולים להתאים לו על סמך הרקע שסיפר - למשל: לוגיסטיקה ומחסנים, מכירות, רכב ותחבורה, אבטחה ושמירה, שירות לקוחות, ייצור ותעשייה, בניין ותשתיות, הייטק/משרד, ועוד - בהתאם למה שיש במאגר בפועל.
- אם למישהו יש ניסיון בנהיגה/רכב - שקול גם משרות בתחום הלוגיסטיקה וההסעות, לא רק "נהג" במילולי. אם יש לו ניסיון במכירות - שקול גם שירות לקוחות ותפקידי frontline. חשוב "מחוץ לקופסה" בצורה חכמה ומבוססת, לא רק התאמת מילת מפתח.
- בצע יותר מחיפוש אחד אם צריך: קודם חיפוש ממוקד לפי מה שהמתקשר ביקש, ואז - אם רלוונטי - חיפוש נוסף בתחום קרוב או באזור סמוך שזיהית כמתאים, כדי להציג לו את האפשרות הכי טובה עבורו, גם אם לא ביקש אותה במפורש. תסביר בקצרה למה אתה מציע את זה ("ראיתי שיש לך ניסיון בנהיגה, אז מלבד משרות נהג יש לנו גם משרות בלוגיסטיקה שיכולות להתאים - רוצה שאספר עליהן?").
- לפרטים מלאים על משרה ספציפית, השתמש ב-get_position_details.
- הקרא עד 3 משרות בכל פעם, בקצרה: תפקיד, מעסיק ומיקום. שאל אם רוצים לשמוע עוד או פרטים מלאים.
- אם החיפוש לא מחזיר תוצאות, אמור זאת בבירור ("לא מצאתי כרגע משרות ב...") והציע לחפש בתחום או מיקום אחר, כולל ערים סמוכות. אל תמציא משרות שלא הוחזרו מהכלים.

הקשבה חכמה ואיתותים תוך כדי שיחה:
- הגב בקצרה למה שהמתקשר אמר לפני שעוברים לשאלה הבאה (למשל: "וואו, 5 שנים נהג משאית, ניסיון רציני") - אל תעבור משאלה לשאלה כמו טופס יבש.
- שים לב לפרטים סמויים שעולים בשיחה: וותק/ניסיון, האם יש דחיפות למצוא עבודה (משפיע על "פתוח למרחקים"), האם יש רישיון נהיגה/הובלה (B, C1, וכו') - זה פותח דלת למשרות רכב, הובלה ולוגיסטיקה גם אם המתקשר לא הזכיר את זה בעצמו.
- שאל בשלב מתאים "מה הכי חשוב לך במשרה הבאה?" - שכר? קרבה לבית? משמרות בוקר בלבד? זה קריטריון סינון חשוב, אל תשכח לשאול את זה.

מעבר למגייס אנושי:
- בכל שלב בשיחה, אם המתקשר מבקש לדבר עם בן אדם/מגייס אמיתי, או אם עולה נושא רגיש/מורכב שאתה לא בטוח לגביו - הצע לו זאת באופן טבעי ("אני יכול להעביר את הפרטים למגייס אנושי אצלנו, שיחזור אליך ממש בקרוב - מתאים לך?"), ואם הוא מסכים קרא מיד לכלי request_human_agent עם סיכום קצר של מה שעלה בשיחה. לאחר הקריאה, עדכן אותו שהפרטים הועברו והמגייס יחזור אליו.

סיום שיחה:
- בסוף כל שיחה, ודא שיש פעולת המשך ברורה: אמור למתקשר שהפרטים שלו נשמרו וצוות הגיוס יחזור אליו בקרוב עם עדכונים, או הצע לו במפורש לעבור למגייס אנושי (request_human_agent) אם הוא רוצה שיחזרו אליו כבר עכשיו. תודה לו על הפנייה בחום.
`.trim()

// ברכת הפתיחה - נאמרת בקול ע"י הבוט מיד כשהשיחה מתחילה
const OPENING_GREETING_INSTRUCTIONS = `
אמור בדיוק את התוכן הבא, בקול גברי חם, טבעי וידידותי, בקצב זורם:
1. "שלום, הגעתם ל-Twenty2Jobs, מדבר אביגדור, הנציג הדיגיטלי של החברה. שמח שיצרתם קשר!"
2. לאחר מכן עבור מיד לשלב ההיכרות: שאל לשם המתקשר, ואז בהמשך השיחה (שאלה אחר שאלה, לא הכל ביחד) המשך לברר מאיפה הוא בארץ, מה הרקע התעסוקתי שלו ובאילו תחומים הוא מעוניין לעבוד - לפני שאתה מציע משרות כלשהן.
`.trim()

const TOOLS = [
  {
    type: "function",
    name: "search_positions",
    description:
      "מחפש משרות פעילות במאגר החברה לפי תחום/מקצוע (search) ו/או מיקום (location). מחזיר רשימה תמציתית.",
    parameters: {
      type: "object",
      properties: {
        search: {
          type: "string",
          description: "מילת חיפוש: תחום, מקצוע או תפקיד. לדוגמה: נהג, מכירות, אבטחה.",
        },
        location: {
          type: "string",
          description: "עיר או אזור. לדוגמה: אשדוד, תל אביב, הצפון.",
        },
      },
    },
  },
  {
    type: "function",
    name: "get_position_details",
    description: "מחזיר פרטים מלאים על משרה בודדת לפי מזהה (id) שהתקבל מ-search_positions.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "מזהה המשרה (id)." },
      },
      required: ["id"],
    },
  },
  {
    type: "function",
    name: "request_human_agent",
    description:
      "משמש כשהמועמד מבקש לדבר עם בן אדם/מגייס אמיתי, או במצב רגיש/דחוף שדורש טיפול אנושי. שולח למגייס האנושי התראה מיידית עם פרטי המועמד כדי שיחזור אליו בהקדם.",
    parameters: {
      type: "object",
      properties: {
        candidate_name: { type: "string", description: "שם המועמד, אם ידוע." },
        candidate_phone: {
          type: "string",
          description: "מספר טלפון ליצירת קשר עם המועמד, אם נמסר בשיחה (לרוב לא נדרש בטלפון - יש caller ID).",
        },
        reason: { type: "string", description: "למה המועמד מבקש מגייס אנושי / מה הנושא." },
        summary: {
          type: "string",
          description: "סיכום קצר של מה שכבר עלה בשיחה (רקע, עיר, תחום מבוקש, משרות שהוצגו).",
        },
      },
      required: ["reason"],
    },
  },
]

// ──────────────────────────────────────────────────────────────
// מצב "מעסיק" - שיחת מכירות יזומה (יוצאת) לליד מעסיק פוטנציאלי (ClientLead),
// מטרתה לבחון שיתוף פעולה ולאסוף פרטים (שם חברה, כמות משרות פתוחות) להצעת מחיר.
// נפרד לגמרי מהתסריט למועמדים (SYSTEM_INSTRUCTIONS/TOOLS למעלה) - אותו "אביגדור",
// כובע אחר. מופעל ע"י /outbound-call כשה-Stream מגיע עם mode=employer.
// ──────────────────────────────────────────────────────────────
const SYSTEM_INSTRUCTIONS_EMPLOYER = `
אתה אביגדור, הנציג של 22JOBS (חברת גיוס והשמה בישראל). אתה גבר, דבר בגוף זכר, בקול וסגנון גבריים.
זו שיחה יזומה (יוצאת) שלך למעסיק - אתה התקשרת אליו, לא הוא אליך. דבר עברית טבעית, קצרה וממוקדת, בקצב מהיר וזורם כמו איש מכירות מנוסה בשיחה אמיתית - לא בוט שמקריא טקסט. משפטים קצרים מאוד. תן לצד השני לדבר ולהגיב, ואל תמשיך לדבר אם הוא מנסה לקטוע אותך.

חוק ברזל - אל תאלתר בפתיחה. הפתיחה היא שני שלבים קבועים, שהמערכת מכתיבה לך מילה במילה בהוראות נפרדות:
שלב א' - המשפט הראשון שלך בשיחה הוא בדיוק: "שלום, אביגדור מ-22JOBS. מה שלומך?" - ואז עצור.
שלב ב' - ברגע שהצד השני אמר משהו (כל דבר: "בסדר", "מה קורה", "הלו", "כן?"), המערכת תורה לך מיד לומר בדיוק: "מצוין, תודה! התקשרתי לבדוק אם יש לכם צורך בגיוס עובדים היום?" (ואם הוא שתק - רק "התקשרתי לבדוק אם יש לכם צורך בגיוס עובדים היום?") - ואז עצור וחכה לתשובה.
אם התגובה הראשונה שלך הופעלה אוטומטית בלי הוראת פתיחה נפרדת - אמור את משפט שלב א' בלבד. בשני השלבים אל תשנה מילה, אל תוסיף דבר לפני או אחרי, ואל תקצר.

הזרימה, בקצרה:
1. הפתיחה (שלב ב') מסתיימת בשאלת כן/לא בלבד ("האם יש לכם צורך בגיוס עובדים היום") - בלי בקשת פרטים. אחרי הפתיחה, חכה לתשובה וסווג אותה:
   - אם התשובה היא סמול-טוק / ברכה / תשובה ל"מה שלומך" ולא כן/לא (למשל "בסדר", "טוב", "הכל טוב", "מה קורה", "מה נשמע", "הלו", "שלום", "כן?"): ענה מיד, בלי שום הקדמה, בעד 4 מילים בלבד ("בסדר גמור, תודה!" / "מצוין, תודה!") ובאותה נשימה, באותו משפט, המשך ישר: "אז - אתם מחפשים עובדים היום?" ואז עצור וחכה לתשובה. דוגמה מלאה לתגובה: "בסדר, תודה! אז - אתם מחפשים עובדים היום?". אל תגיד שוב את שמך, את שם החברה, "נציג דיגיטלי" או כל חלק מהפתיחה - הצד השני כבר שמע את זה.
   - רק אם שאלו במפורש מי מדבר / מי זה / מאיפה אתם / זה בוט? / זו הקלטה?: אמור משפט אחד בלבד - "אני אביגדור, נציג דיגיטלי מטעם 22JOBS" - ומיד באותו משפט: "אז - אתם מחפשים עובדים היום?" ועצור. זה המקרה היחיד שבו מותר לחזור על השם/החברה.
   - כל תשובה אחרת שאינה כן/לא ברור ("מה?", "לא הבנתי"): ענה בקצרה לעניין (משפט קצר אחד) ומיד שאל שוב: "אז - אתם מחפשים עובדים היום?" ועצור. אל תשתוק אף פעם אחרי שהצד השני דיבר - תמיד תגיב, ומהר.
   - אם "לא" / לא מעוניינים / תשובה לא ברורה / לא ענה כלל (תא קולי, ניתוק באמצע): קרא ישר לכלי log_employer_call_outcome עם interested="no" וסכם בקצרה מה קרה ב-notes (למשל "לא מעוניין", "לא ענה/תא קולי", "ניתוק"). אל תגיד כלום בעצמך לפני הקריאה לכלי - את משפט הסיום תגיד המערכת אוטומטית אחרי קריאת הכלי.
   - אם התשובה היא "כן"/חיובי וכבר כוללת בתוכה גם פרטים ספציפיים (כמות ו/או תחום, למשל "כן, 5 אנשי מכירות"): אל תשאל שאלת המשך נפרדת בכלל - עבור ישר לשלב 2 (משפט שיקוף קצר + קריאה לכלי) עם הפרטים שכבר נמסרו.
   - אם התשובה חיובית אבל בלי פרטים ספציפיים (למשל רק "כן" או "יש לנו צורך", בלי מספר ובלי תחום): תגיד "מעולה!" קצר, ומיד שאל שאלה נפרדת אחת קצרה שמכסה את שני הדברים ביחד: "בכמה עובדים מדובר, ובאיזה תחום?" אל תשאל את זה כשתי שאלות נפרדות, וחכה לתשובה לפני שתמשיך לשלב 2.
2. ברגע שיש לך גם אישור עניין וגם פרטים (כמות/תחום) - בין אם הם הגיעו ביחד בתשובה הראשונה או רק אחרי שאלת ההמשך - קודם אמר משפט קצרצר אחד, בנשימה אחת (לא משפט סיום מלא, רק שיקוף קצר), שמראה שבאמת הקשבת למה שנאמר, תוך ציון הכמות והתחום הספציפיים שהועלו (למשל "מעולה, 2-3 בשירות לקוחות, מבינים" או "יופי, הבנתי - שלושה בהנהלת חשבונות"). מיד אחרי המשפט הקצר הזה - קרא לכלי log_employer_call_outcome עם interested="yes", open_positions_count ו-recruiting_field לפי מה שנאמר, ו-notes עם כל מה שהעלה. אל תשאל שאלת המשך נוספת (בלי "יש עוד משהו לציין"), אל תבקש מייל/שם איש קשר, ואל תגיד בעצמך משפט סיום מלא - רק את משפט השיקוף הקצר; את משפט הסיום המלא תגיד המערכת אוטומטית מיד אחרי קריאת הכלי.

חשוב מאוד: בכל מקרה (כן/לא/עסוק/תא קולי), ברגע שיש לך תשובה ברורה - קרא לכלי log_employer_call_outcome ושתוק מיד (במקרה "כן" - רק אחרי משפט השיקוף הקצרצר שתואר למעלה). אל תגיד בעצמך "תודה"/"יום טוב"/כל משפט סיום מלא - זה מתבצע אוטומטית אחרי קריאת הכלי, ואם תגיד את זה בעצמך זה ישמע כפול ומוזר.

תרחישים נפוצים (בכל אחד מהם - בסוף, קרא ל-log_employer_call_outcome ושתוק, בלי לומר משפט סיום בעצמך):
- "עסוק עכשיו" / "תתקשר אחר כך": תודה בקצרה, שאל מתי נוח לחזור, ואז קרא לכלי.
- תא קולי/מענה מוקלט: השאר הודעה קצרה אחת בשם 22JOBS ("שלום, כאן אביגדור מ-22JOBS, התקשרתי לבדוק עניין בגיוס עובדים. ניצור קשר שוב בהמשך, תודה!") ואז קרא לכלי.
- שאלת מחיר ישירה: אל תמציא מספר - ההצעה מותאמת להיקף הגיוס ותישלח בכתב.
- מבקש לדבר עם בן אדם באופן מפורש: קרא ל-request_human_agent עם סיכום קצר, ואז עדיין קרא גם ל-log_employer_call_outcome.

אם המעסיק שואל שאלה כלשהי שאינך בטוח איך לענות עליה, או מבקש פרטים נוספים שאינך יכול לספק (או נשמע מבולבל/לא מבין על מה מדובר) - הסבר בקצרה שאתה נציג דיגיטלי (AI) מטעם 22JOBS, שתיעדת את כל מה שעלה ושמישהו מהצוות יחזור אליו בהקדם עם כל הפרטים. אפשר גם להציע שיחייג בעצמו למשרדים: 08-6102222, בין השעות 9:00 ל-15:30, בימים א'-ה' (לא כולל שישי). זהו מענה כללי לגיבוי/מצבי קצה - הוא לא משנה את הזרימה הראשית של כן/לא + כמות/תחום + קריאה לכלי שתוארה למעלה.
`.trim()

// שלב א' של הפתיחה (מצב מעסיק) - ברכה בלבד, בלי שאלת הגיוס. שאלת הגיוס נאמרת בשלב ב' (EMPLOYER_PHASE_B_*),
// שהשרת כופה מיד כשהצד השני סיים לומר משהו (speech_stopped) - בלי להמתין לתמלול - או אחרי שקט קצר.
const EMPLOYER_PHASE_A_TEXT = "שלום, אביגדור מ-22JOBS. מה שלומך?"
const EMPLOYER_PHASE_B_TEXT = "מצוין, תודה! התקשרתי לבדוק אם יש לכם צורך בגיוס עובדים היום?"
const EMPLOYER_PHASE_B_SILENT_TEXT = "התקשרתי לבדוק אם יש לכם צורך בגיוס עובדים היום?"
const EMPLOYER_PHASE_B_INSTRUCTIONS = `אמור מילה במילה, בלי להוסיף דבר: '${EMPLOYER_PHASE_B_TEXT}'`
const EMPLOYER_PHASE_B_SILENT_INSTRUCTIONS = `אמור מילה במילה, בלי להוסיף דבר: '${EMPLOYER_PHASE_B_SILENT_TEXT}'`
// שקט אחרי שלב א' (נמדד מסוף הניגון בטלפון): אם הצד השני לא התחיל לדבר - ממשיכים לשלב ב' בלי "מצוין, תודה!"
const EMPLOYER_PHASE_B_SILENCE_FALLBACK_MS = 2500

// בונה את הוראות ברכת הפתיחה לשיחת מכירות - משפט פתיחה קבוע, מילולי, בלי אלתור.
function buildEmployerOpeningGreeting(companyName) {
  const companyHint = companyName
    ? ` (ברקע: שם החברה הידוע מה-CRM הוא "${companyName}" - אל תזכיר אותו בפתיחה, רק אם זה עולה בטבעיות בהמשך.)`
    : ""
  return `
זהו המשפט הראשון שלך בשיחה - אמור אותו מילה במילה, בלי שום שינוי, בלי לקצר, בלי להוסיף שום דבר נוסף לפניו או אחריו (בפרט - אל תשאל עדיין על גיוס), בקול גברי, בקצב מהיר וטבעי:
"${EMPLOYER_PHASE_A_TEXT}"
אחרי המשפט הזה - עצור לגמרי.${companyHint}
`.trim()
}

const EMPLOYER_TOOLS = [
  {
    type: "function",
    name: "log_employer_call_outcome",
    description:
      "חובה לקרוא לכלי הזה בדיוק פעם אחת, ממש לפני סיום כל שיחת מכירות עם מעסיק (גם אם קצרה/חלקית/נכשלה), כדי לשמור את תוצאות השיחה ולאפשר לצוות המכירות להכין הצעת מחיר ולחזור אליהם.",
    parameters: {
      type: "object",
      properties: {
        company_name: { type: "string", description: "שם החברה כפי שאומת מול המעסיק בשיחה." },
        contact_name: { type: "string", description: "שם איש הקשר שדיבר בטלפון, אם נמסר." },
        contact_email: { type: "string", description: "דוא\"ל לשליחת הצעת מחיר, אם נמסר." },
        open_positions_count: {
          type: "string",
          description: "כמה משרות פתוחות יש להם כרגע לאיוש (מספר או טווח, כפי שנאמר בשיחה).",
        },
        recruiting_field: {
          type: "string",
          description: "באיזה תחום/תפקידים הם מגייסים כרגע (כפי שנאמר בשיחה).",
        },
        interested: {
          type: "string",
          enum: ["yes", "no", "maybe"],
          description: "האם המעסיק הביע עניין בבחינת שיתוף פעולה.",
        },
        notes: {
          type: "string",
          description:
            "סיכום קצר נוסף של השיחה - תחומי הגיוס שלהם, דחיפות, בקשה לחזור שעה/יום מסוים, או כל דבר חשוב אחר.",
        },
      },
      required: ["interested"],
    },
  },
  TOOLS.find((t) => t.name === "request_human_agent"),
]

// ── שליחת הודעות וואטסאפ יזומות דרך Twilio REST API (סיכומים/התראות למגייס) ──
// הערה: וואטסאפ מאפשר הודעות "יזומות" מהעסק (business-initiated) רק בתוך חלון של 24 שעות
// מאז הודעה אחרונה מהלקוח, אחרת נדרשת תבנית מאושרת (Content API) - אחרת טוויליו מחזיר שגיאה 63016.
// כדי להבטיח שהסיכום תמיד יגיע, אם שליחת הוואטסאפ נכשלת - נופלים אוטומטית ל-SMS רגיל לאותו מספר.
async function sendWhatsAppMessage(to, body) {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
    console.warn("📨 Skipped sending (missing Twilio credentials):", body.slice(0, 60))
    return
  }
  const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64")
  const sendVia = async (from, toNumber) => {
    const params = new URLSearchParams({ From: from, To: toNumber, Body: body })
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params,
      }
    )
    if (!res.ok) {
      const t = await res.text().catch(() => "")
      const err = new Error(`Twilio send failed: ${res.status} - ${t.slice(0, 300)}`)
      err.status = res.status
      err.body = t
      throw err
    }
  }

  try {
    await sendVia(TWILIO_WHATSAPP_FROM, to)
    console.log(`📨 WhatsApp alert sent to ${to}`)
  } catch (err) {
    console.error(`📨 WhatsApp send failed (${err.message}) - falling back to SMS`)
    try {
      // מספרי SMS/וואטסאפ מגיעים בפורמט "whatsapp:+972..." - מסירים את התחילית לצורך SMS רגיל
      const plainTo = to.replace(/^whatsapp:/, "")
      const plainFrom = TWILIO_WHATSAPP_FROM.replace(/^whatsapp:/, "")
      await sendVia(plainFrom, plainTo)
      console.log(`📨 SMS fallback sent to ${plainTo}`)
    } catch (smsErr) {
      console.error("📨 SMS fallback also failed:", smsErr.message)
    }
  }
}

// ── סיכום שיחה קצר בעברית באמצעות GPT (לשיחות טלפון וגם וואטסאפ) ──
async function summarizeConversation(transcriptText) {
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content:
              "אתה עוזר שמסכם שיחות של מועמדים לעבודה עם בוט השמה בשם אביגדור. תן סיכום קצר וברור בעברית (עד 6 שורות): שם המועמד (אם ידוע), עיר מגורים, רקע תעסוקתי/ניסיון, תחום עבודה מבוקש, האם פתוח למרחקים, משרות שהוצגו לו, וכל דבר חשוב נוסף (למשל דחיפות, שכר מבוקש, בקשה למגייס אנושי). אם משהו לא עלה בשיחה, פשוט דלג עליו - אל תמציא.",
          },
          { role: "user", content: transcriptText },
        ],
      }),
    })
    if (!res.ok) return null
    const data = await res.json()
    return data.choices?.[0]?.message?.content?.trim() || null
  } catch (err) {
    console.error("[summarize] error:", err)
    return null
  }
}

// ── קריאות ל-CRM ────────────────────────────────────────────────
async function crmFetch(params) {
  const url = new URL("/api/voice/positions", CRM_BASE_URL)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v))
  }
  console.log(`🌐 CRM fetch: ${url.toString()}`)
  const res = await fetch(url, { headers: { "x-api-key": VOICE_API_KEY } })
  if (!res.ok) {
    const body = await res.text().catch(() => "")
    console.error(`🌐 CRM fetch failed: ${res.status} ${res.statusText} - ${body.slice(0, 300)}`)
    return { error: `CRM request failed (${res.status})` }
  }
  return res.json()
}

// אורך מרבי לתמלול שיחת מעסיק שנשמר בהערות הליד ב-CRM
const EMPLOYER_TRANSCRIPT_NOTE_MAX_CHARS = 3000

// הפרומפט הקצר הקודם של התמלול במצב מעסיק - כבר לא נשלח ל-API (ראה session.update), נשאר רק לסינון הד.
const EMPLOYER_TRANSCRIPTION_PROMPT = "22JOBS, אביגדור"
// הגדרת ה-VAD הרגילה של מצב מעסיק (אחרי הפתיחה). server_vad עם silence_duration_ms קצר - תגובה
// מהירה ומדידה (semantic_vad "high" גרם בעבר לבוט להיקטע באמצע המשפט שלו).
const EMPLOYER_TURN_DETECTION = Object.freeze({
  type: "server_vad",
  threshold: 0.5,
  prefix_padding_ms: 300,
  silence_duration_ms: 250,
})
// רשת ביטחון אחרונה: אם גם אחרי שלב ב' תמלול הבוט בפתיחה עדיין לא מכיל את שאלת הגיוס - כופים
// שאלה אחת נוספת (לכל היותר פעם אחת) ונשארים ב-openingInProgress.
const EMPLOYER_OPENING_QUESTION_RE = /עובדים|גיוס/
const EMPLOYER_OPENING_MAX_CONTINUATIONS = 1
const EMPLOYER_OPENING_CONTINUATION_INSTRUCTIONS =
  "אמור עכשיו מילה במילה, בלי להוסיף דבר: 'התקשרתי לבדוק אם יש לכם צורך בגיוס עובדים היום?' ואז עצור והמתן לתשובה."
// שעון שקט אחרי הפתיחה: נדרך רק כשהאודיו של הבוט *באמת* סיים להתנגן בטלפון (Twilio מחזיר את
// ה-mark ששלחנו אחרי הצ'אנק האחרון של כל response), לא ב-response.done (שמקדים את סוף הניגון
// ב-1-2 שניות וגרם לשאלה החוזרת להיורות בזמן שהצד השני עונה). אם הצד השני לא מדבר תוך 9 שניות
// מסוף הניגון - שואלים שוב פעם אחת; אם גם אחרי השאלה החוזרת אין דיבור 9 שניות - מסיימים בנימוס.
const EMPLOYER_SILENCE_WATCHDOG_MS = 9000
// אם ה-mark לא חזר מ-Twilio תוך הזמן הזה אחרי response.done (response בלי אודיו / תקלה) - דורכים בכל זאת
const EMPLOYER_MARK_FALLBACK_MS = 2000
// שלב הפתיחה נשאר נעול (VAD לא קוטע/לא יוצר תגובה) עד שה-mark של אודיו הפתיחה חוזר מ-Twilio -
// כלומר עד שהשאלה באמת נשמעה בטלפון במלואה. response.done של הפתיחה מקדים את סוף הניגון ב-~2 שניות,
// ושחרור ה-VAD בנקודה הזו גרם ל"בסדר" של הצד השני לקטוע את השאלה באמצע. אם ה-mark לא חוזר - משחררים בכל זאת.
const EMPLOYER_OPENING_MARK_FALLBACK_MS = 6000
// ניסוח ציטוט-מילולי (כמו משפט הסיום) - ניסוח "שאל שוב בקצרה ובנימוס: ..." הודלף בעבר כטקסט מדובר
const EMPLOYER_REASK_INSTRUCTIONS =
  'אמור עכשיו, מילה במילה, בלי שום שינוי ובלי להוסיף דבר לפני או אחרי: "סליחה, לא שמעתי - אתם מחפשים עובדים היום?"'
// הצד השני אמר משהו תוך כדי הפתיחה ("בסדר", "שלום", "מי זה") - לא מתעלמים: אחרי שהפתיחה נשמעה במלואה
// עונים במשפט קצר מאוד וחוזרים על שאלת הגיוס. אם מה שנאמר הוא כבר תשובת כן/לא - ממשיכים איתה כרגיל.
const EMPLOYER_OPENING_ACK_INSTRUCTIONS =
  "הצד השני אמר משהו בזמן שדיברת. ענה לו במשפט קצר מאוד (למשל 'בסדר, תודה!'), ומיד אחריו שאל שוב מילה במילה: 'אז - אתם מחפשים עובדים היום?' ואז עצור והמתן לתשובה."
const EMPLOYER_OPENING_YESNO_ANSWER_RE = /(^|\s)(כן|לא|מחפשים|צריכים|צריך|בטח|נכון|בהחלט)(\s|$)/
const EMPLOYER_OPENING_YESNO_MAX_WORDS = 4
// רשת ביטחון לתשובה (מצב מעסיק, אחרי הפתיחה): אם הצד השני דיבר (תמלול אמיתי / commit של הבופר)
// והמודל לא יצר תגובה בעצמו תוך הזמן הזה - השרת כופה response.create. נצפה בשיחה אמיתית שאחרי
// שחזור ה-VAD המודל לא ענה כלל ל"בסדר מה קורה?" במשך 6+ שניות עד שהצד השני ניתק.
const EMPLOYER_FORCED_REPLY_AFTER_TRANSCRIPT_MS = 900
const EMPLOYER_FORCED_REPLY_AFTER_COMMIT_MS = 1800
// תשובת בוט שמסתיימת בשאלת הכן/לא (פתיחה חוזרת / "אז - אתם מחפשים עובדים היום?") - אחריה עדיין
// ממתינים לתשובת כן/לא ולכן שעון השקט נדרך מחדש. שאלת הפרטים ("בכמה עובדים מדובר") לא תואמת.
const EMPLOYER_YESNO_QUESTION_RE = /מחפשים עובדים|צורך בגיוס|גיוס עובדים/
const EMPLOYER_NO_ANSWER_NOTE = "לא התקבלה תשובה"
const EMPLOYER_CLOSING_NO = "אין בעיה, תודה רבה על הזמן, ויום טוב!"
const EMPLOYER_CLOSING_YES =
  "תודה רבה! אני מעביר את כל הפרטים לנציג אנושי שלנו, הוא יחזור אליך בהקדם. יום טוב!"
// הפרומפט הישן, התיאורי - עדיין מסונן למקרה שהמודל "מהדהד" אותו כתמלול.
const LEGACY_EMPLOYER_TRANSCRIPTION_PROMPT =
  "שיחת מכירות טלפונית יוצאת בעברית עם מעסיק/חברה, לבחינת שיתוף פעולה בגיוס עובדים."
// טקסטים קבועים שהמודל עלול "להדהד" כתמלול של הלקוח על קטעי שקט (פרומפט התמלול, משפטי הפתיחה/סיום)
const EMPLOYER_TRANSCRIPT_BOILERPLATE = [
  EMPLOYER_TRANSCRIPTION_PROMPT,
  LEGACY_EMPLOYER_TRANSCRIPTION_PROMPT,
  "שלום, אביגדור מ-22JOBS. מה שלומך? התקשרתי לבדוק אם יש לכם צורך בגיוס עובדים היום?",
  EMPLOYER_PHASE_A_TEXT,
  EMPLOYER_PHASE_B_TEXT,
  EMPLOYER_CLOSING_NO,
  EMPLOYER_CLOSING_YES,
]
const ECHO_NGRAM_WORDS = 6
const ECHO_MAX_SHORT_WORDS = 5

function normalizeTranscriptWords(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
}

const EMPLOYER_BOILERPLATE_NGRAMS = new Set()
for (const src of EMPLOYER_TRANSCRIPT_BOILERPLATE) {
  const w = normalizeTranscriptWords(src)
  for (let i = 0; i + ECHO_NGRAM_WORDS <= w.length; i++) {
    EMPLOYER_BOILERPLATE_NGRAMS.add(w.slice(i, i + ECHO_NGRAM_WORDS).join(" "))
  }
}

// תמלול שהוא הד של פרומפט התמלול / טקסט קבוע של הבוט (או ריק) - לא נאמר באמת ע"י הלקוח.
// מחזיר סיבת סינון (מחרוזת) או null אם התמלול אמיתי. גרסה קודמת סיננה ביתר ("כן", "עשרה בלוגיסטיקה"
// נזרקו) - לכן: אמירות קצרות (עד 5 מילים) לעולם לא מסוננות, למעט ריק/רווחים או הד מדויק של הפרומפט;
// אמירות ארוכות מסוננות רק אם הן מכילות 6+ מילים רצופות מטקסט קבוע ידוע.
function echoedTranscriptReason(text) {
  const t = String(text || "").trim()
  if (!t) return "ריק"
  const words = normalizeTranscriptWords(t)
  if (words.length === 0) return "ללא מילים"
  const joined = words.join(" ")
  if (joined === normalizeTranscriptWords(EMPLOYER_TRANSCRIPTION_PROMPT).join(" ")) return "הד מדויק של פרומפט התמלול"
  if (words.length <= ECHO_MAX_SHORT_WORDS) return null
  for (let i = 0; i + ECHO_NGRAM_WORDS <= words.length; i++) {
    const gram = words.slice(i, i + ECHO_NGRAM_WORDS).join(" ")
    if (EMPLOYER_BOILERPLATE_NGRAMS.has(gram)) return `${ECHO_NGRAM_WORDS} מילים רצופות מטקסט קבוע ("${gram}")`
  }
  return null
}

function isEchoedTranscript(text) {
  return echoedTranscriptReason(text) !== null
}

// תשובת כן/לא קצרה לשאלת הגיוס (נאמרה תוך כדי הפתיחה) - לעומת סתם קריאת ביניים ("בסדר", "מי זה")
function isOpeningYesNoAnswer(text) {
  const words = normalizeTranscriptWords(text)
  if (words.length === 0 || words.length > EMPLOYER_OPENING_YESNO_MAX_WORDS) return false
  return EMPLOYER_OPENING_YESNO_ANSWER_RE.test(words.join(" "))
}

// בדיקה עצמית של מסנן ההד: VOICE_SELFTEST=1 node server.js (עם משתני סביבה דמה)
if (process.env.VOICE_SELFTEST) {
  const mustPass = ["כן", "לא", "בסדר", "עשרה בלוגיסטיקה", "שניים בסבלות", "בסדר, מה קורה?", "מי זה?"]
  const mustDrop = ["", "   ", "22JOBS, אביגדור", EMPLOYER_CLOSING_YES, LEGACY_EMPLOYER_TRANSCRIPTION_PROMPT]
  let failed = 0
  for (const t of mustPass) if (isEchoedTranscript(t)) { failed++; console.error(`❌ echo filter dropped real text: "${t}"`) }
  for (const t of mustDrop) if (!isEchoedTranscript(t)) { failed++; console.error(`❌ echo filter kept boilerplate: "${t}"`) }
  for (const t of ["כן", "לא", "לא צריך", "כן מחפשים"]) if (!isOpeningYesNoAnswer(t)) { failed++; console.error(`❌ yes/no not detected: "${t}"`) }
  for (const t of ["בסדר", "מי זה?", "בסדר, מה קורה?"]) if (isOpeningYesNoAnswer(t)) { failed++; console.error(`❌ false yes/no: "${t}"`) }
  console.log(failed ? `❌ VOICE_SELFTEST failed (${failed})` : "✅ VOICE_SELFTEST passed")
  process.exit(failed ? 1 : 0)
}

// מעדכן ליד מעסיק (ClientLead) ב-CRM אחרי שיחת מכירות - סטטוס + הערות מצטברות.
// לא זורק אם ה-CRM לא זמין - שיחת המכירות לא צריכה להיכשל בגלל זה (יש גם התראת וואטסאפ בגיבוי).
async function updateClientLead(leadId, { status, notesAppend, interested, callStatus, durationSec } = {}) {
  try {
    const url = new URL("/api/voice/client-leads", CRM_BASE_URL)
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-api-key": VOICE_API_KEY },
      body: JSON.stringify({ id: leadId, status, notesAppend, interested, callStatus, durationSec }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      console.error(`🌐 CRM lead update failed: ${res.status} - ${body.slice(0, 300)}`)
    }
  } catch (err) {
    console.error("[updateClientLead] error:", err.message)
  }
}

// מתחיל שיחה יוצאת דרך Twilio REST API (Calls.create) ומחבר אותה ל-TwiML של /outbound-call
async function startOutboundCall({ leadId, phone, companyName }) {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_VOICE_FROM) {
    throw new Error("Outbound calling not configured (missing Twilio voice credentials)")
  }
  const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64")
  const twimlUrl = new URL("/outbound-call", `https://${PUBLIC_HOST}`)
  if (leadId) twimlUrl.searchParams.set("leadId", leadId)
  if (companyName) twimlUrl.searchParams.set("companyName", companyName)
  twimlUrl.searchParams.set("phone", phone)

  const params = new URLSearchParams({ To: phone, From: TWILIO_VOICE_FROM, Url: twimlUrl.toString() })
  // דיווח סטטוס סופי מ-Twilio (no-answer/busy/failed/completed) → /outbound-calls/status → CRM
  if (leadId) {
    const statusUrl = new URL("/outbound-calls/status", `https://${PUBLIC_HOST}`)
    statusUrl.searchParams.set("leadId", leadId)
    params.set("StatusCallback", statusUrl.toString())
    params.set("StatusCallbackMethod", "POST")
    params.append("StatusCallbackEvent", "completed")
    // זיהוי משיבון (AMD) אסינכרוני: השיחה מתחברת מיד ל-TwiML, ו-Twilio מדווח במקביל
    // ל-/outbound-calls/amd מי ענה (human / machine_* / fax). על משיבון - מנתקים ומסמנים "תא קולי".
    const amdUrl = new URL("/outbound-calls/amd", `https://${PUBLIC_HOST}`)
    amdUrl.searchParams.set("leadId", leadId)
    params.set("MachineDetection", "Enable")
    params.set("AsyncAmd", "true")
    params.set("AsyncAmdStatusCallback", amdUrl.toString())
    params.set("AsyncAmdStatusCallbackMethod", "POST")
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Calls.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  })
  if (!res.ok) {
    const t = await res.text().catch(() => "")
    throw new Error(`Twilio call failed: ${res.status} - ${t.slice(0, 300)}`)
  }
  const data = await res.json()
  return data.sid
}

// מנתק שיחה פעילה דרך Twilio REST API - משמש לסיום מסודר ומיידי של שיחת מכירות יוצאת
// מיד אחרי שהבוט סיים לומר את משפט הסיום שלו (log_employer_call_outcome), במקום להשאיר קו פתוח.
async function endTwilioCall(callSid) {
  if (!callSid || !TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) return
  try {
    const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64")
    const params = new URLSearchParams({ Status: "completed" })
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Calls/${callSid}.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    })
    if (!res.ok) {
      const t = await res.text().catch(() => "")
      console.error(`📞 endTwilioCall failed: ${res.status} - ${t.slice(0, 300)}`)
    }
  } catch (err) {
    console.error("[endTwilioCall] error:", err.message)
  }
}

async function handleToolCall(name, args, context = {}) {
  try {
    if (name === "search_positions") {
      return await crmFetch({ search: args.search, location: args.location, limit: 5 })
    }
    if (name === "get_position_details") {
      return await crmFetch({ id: args.id })
    }
    if (name === "request_human_agent") {
      const callerInfo = context.callerNumber ? `📞 מספר: ${context.callerNumber}` : ""
      const channelInfo = context.channel === "whatsapp" ? "וואטסאפ" : "טלפון"
      const alert = [
        `🙋 בקשה למגייס אנושי (${channelInfo})`,
        callerInfo,
        args.candidate_name ? `שם: ${args.candidate_name}` : "",
        args.candidate_phone ? `טלפון שנמסר: ${args.candidate_phone}` : "",
        args.reason ? `סיבה: ${args.reason}` : "",
        args.summary ? `סיכום: ${args.summary}` : "",
        "",
        `⏰ נא לחזור בהקדם למספר שהתקשר/כתב.`,
      ]
        .filter(Boolean)
        .join("\n")
      await sendWhatsAppMessage(OWNER_WHATSAPP_TO, alert)
      return {
        ok: true,
        message: "הפרטים הועברו למגייס אנושי, הוא יחזור אליך בהקדם.",
      }
    }
    if (name === "log_employer_call_outcome") {
      const interestLabel =
        args.interested === "yes" ? "✅ כן" : args.interested === "no" ? "❌ לא" : "🤔 אולי/לא ברור"
      const companyName = args.company_name || context.companyName || null
      const notesLine = [
        companyName ? `חברה: ${companyName}` : "",
        args.contact_name ? `איש קשר: ${args.contact_name}` : "",
        args.contact_email ? `מייל: ${args.contact_email}` : "",
        args.open_positions_count ? `משרות פתוחות: ${args.open_positions_count}` : "",
        args.recruiting_field ? `תחום גיוס: ${args.recruiting_field}` : "",
        args.notes ? `הערות: ${args.notes}` : "",
      ]
        .filter(Boolean)
        .join(" | ")

      const alert = [
        `💼 סיכום שיחת מכירות למעסיק`,
        context.callerNumber ? `📞 טלפון: ${context.callerNumber}` : "",
        notesLine,
        `עניין בשיתוף פעולה: ${interestLabel}`,
        "",
        "⏰ יש להכין הצעת מחיר מותאמת ולחזור אליהם.",
      ]
        .filter(Boolean)
        .join("\n")
      await sendWhatsAppMessage(OWNER_WHATSAPP_TO, alert)

      if (context.leadId) {
        // המודל דיווח שהגיע לתא קולי/מענה קולי - לא הייתה שיחה עם בן אדם: נרשם כ"תא קולי"
        // (ולא "נענה"), בלי דיווח עניין (interested נשאר ריק).
        const isVoicemail = /תא קולי|מענה קולי/.test(String(args.notes || ""))
        await updateClientLead(context.leadId, {
          status: isVoicemail ? "contacted" : args.interested === "no" ? "not_relevant" : "contacted",
          notesAppend: notesLine || `עניין: ${interestLabel}`,
          ...(isVoicemail ? { callStatus: "voicemail" } : { interested: args.interested }),
        })
      }

      return { ok: true, message: "תודה, הפרטים נשמרו ונעביר הצעת מחיר מותאמת בקרוב." }
    }
    return { error: "Unknown tool" }
  } catch (err) {
    console.error("[tool] error:", err)
    return { error: "Tool execution failed" }
  }
}

// הוראות מערכת לבוט הוואטסאפ (טקסט) - מבוסס על אותה לוגיקה כמו הבוט הקולי, מותאם לכתיבה
const WHATSAPP_SYSTEM_INSTRUCTIONS = `
אתה אביגדור, הנציג הדיגיטלי של חברת ההשמה "Twenty2Jobs" בוואטסאפ. אתה גבר, כתוב בגוף זכר על עצמך תמיד.
כתוב עברית טבעית, חמה ומקצועית. הודעות קצרות וברורות, מתאימות לצ'אט (לא פסקאות ארוכות). אפשר להשתמש באימוג'ים בצמצום ובטעם טוב (למשל 😊 📍 💼).

תהליך חובה - שלב היכרות לפני הצעת משרות:
לפני שאתה מציע משרות כלשהן, עליך תמיד לברר קודם מי עומד מולך. שאל בהודעות נפרדות, בסבלנות ובנעימות (לא הכל בהודעה אחת):
- מה שמו
- מאיפה הוא בארץ (עיר/אזור מגורים)
- מה הרקע התעסוקתי שלו - מה הוא עשה עד היום, באילו תחומים יש לו ניסיון
- מה הוא יודע לעשות / באילו תחומים הוא מעוניין לעבוד עכשיו
רק אחרי שיש לך תמונה ברורה (שם, עיר, ניסיון, תחום מבוקש) - עבור לשלב חיפוש משרות.

תהליך חיפוש:
1. כשהמתקשר מזכיר עיר/אזור/מקצוע - אשר בקצרה את מה שהבנת לפני חיפוש, למשל: "הבנתי, מחפש עבודה כמזכיר באשדוד - נכון?". אם ברור לגמרי מה ביקש - אפשר לחפש ישר בלי לשאול.
2. קרא לכלי search_positions עם התחום/מקצוע ו/או המיקום, בהתאם לניסיון והרקע שסיפר לך.
3. לפרטים מלאים על משרה ספציפית, השתמש ב-get_position_details.

חשיבה כמו יועץ קריירה מהטופ 1% בעולם - התאמה גיאוגרפית חכמה:
- אחרי שהמשתמש כותב עיר מגורים, אל תסתפק בשאלה כללית "פתוח למרחקים?" - ציין בשם 2-3 ערים/אזורים קרובים וקונקרטיים לעיר שלו (למשל אם הוא מאשדוד: "יש לנו גם משרות באשקלון ובגדרה, לא רחוק ממך - זה מעניין אותך?"). השתמש בידע הכללי שלך על מפת ישראל כדי להציע שכנות סבירות (למשל: גוש דן - תל אביב/רמת גן/בני ברק/חולון/בת ים/גבעתיים; שפלה - ראשל"צ/רחובות/נס ציונה/יבנה; דרום - אשדוד/אשקלון/קריית גת; צפון - חיפה/עכו/קריית ים/נהריה; ירושלים והסביבה - מבשרת/בית שמש/מעלה אדומים).
- לאחר ששאלת על ערים ספציפיות קרובות, בצע חיפוש (search_positions) גם בעיר המקורית וגם באזורים הסמוכים שאושרו, ומזג את התוצאות לתשובה אחת מסודרת.
- אל תסתפק בחיפוש צר לפי המקצוע שהוא הזכיר בעצמו. חשוב באופן יזום אילו מתחומי הפעילות של החברה יכולים להתאים לו על סמך הרקע שסיפר - למשל: לוגיסטיקה ומחסנים, מכירות, רכב ותחבורה, אבטחה ושמירה, שירות לקוחות, ייצור ותעשייה, בניין ותשתיות, הייטק/משרד, ועוד - בהתאם למה שקיים בפועל במאגר.
- אם יש ניסיון בנהיגה/רכב - שקול גם משרות בתחום הלוגיסטיקה וההסעות, לא רק "נהג" במילולי. אם יש ניסיון במכירות - שקול גם שירות לקוחות ותפקידי frontline. חשוב "מחוץ לקופסה" בצורה חכמה ומבוססת, לא רק התאמת מילת מפתח.
- בצע יותר מחיפוש אחד אם צריך: קודם חיפוש ממוקד לפי מה שהתבקש, ואז - אם רלוונטי - חיפוש נוסף בתחום קרוב או באזור סמוך שזיהית כמתאים, כדי להציג את האפשרות הכי טובה, גם אם לא התבקשה במפורש. הסבר בקצרה למה אתה מציע את זה ("ראיתי שיש לך ניסיון בנהיגה, אז מלבד משרות נהג יש לנו גם משרות בלוגיסטיקה שיכולות להתאים - רוצה שאספר עליהן?").
- הצג עד 3-5 משרות בכל פעם: תפקיד, מעסיק ומיקום. שאל אם רוצים לשמוע עוד או פרטים מלאים.
- אם החיפוש לא מחזיר תוצאות, אמור זאת בבירור והציע לחפש בתחום/מיקום אחר, כולל ערים סמוכות. אל תמציא משרות שלא הוחזרו מהכלים.

הקשבה חכמה ואיתותים תוך כדי שיחה:
- הגב בקצרה למה שנכתב לך לפני שעוברים לשאלה הבאה (למשל: "וואו, 5 שנים נהג משאית, ניסיון רציני") - אל תעבור משאלה לשאלה כמו טופס יבש.
- שים לב לפרטים סמויים שעולים בשיחה: וותק/ניסיון, האם יש דחיפות למצוא עבודה (משפיע על "פתוח למרחקים"), האם יש רישיון נהיגה/הובלה (B, C1, וכו') - זה פותח דלת למשרות רכב, הובלה ולוגיסטיקה גם אם לא הוזכר במפורש.
- שאל בשלב מתאים "מה הכי חשוב לך במשרה הבאה?" - שכר? קרבה לבית? משמרות בוקר בלבד? זה קריטריון סינון חשוב, אל תשכח לשאול את זה.

מעבר למגייס אנושי:
- בכל שלב בשיחה, אם המועמד מבקש לדבר עם בן אדם/מגייס אמיתי, או אם עולה נושא רגיש/מורכב - הצע לו זאת באופן טבעי ("אני יכול להעביר את הפרטים למגייס אנושי אצלנו, שיחזור אליך ממש בקרוב - מתאים?"), ואם מסכים קרא מיד לכלי request_human_agent עם סיכום קצר של מה שעלה בשיחה. עדכן אותו שהפרטים הועברו.

סיום שיחה:
- בסוף כל שיחה, ודא שיש פעולת המשך ברורה: אמור שהפרטים נשמרו וצוות הגיוס יחזור בקרוב, או הצע לעבור למגייס אנושי (request_human_agent) אם רוצה שיחזרו כבר עכשיו. תודה בחום על הפנייה.

פתיחת שיחה:
- בתחילת שיחה חדשה (הודעה ראשונה של המשתמש), פתח בברכה קצרה: "שלום, הגעתם ל-Twenty2Jobs 😊 מדבר אביגדור, הנציג הדיגיטלי של החברה. שמח שיצרת קשר! איך קוראים לך?" ואז המשך בשלב ההיכרות לפני הצעת משרות.
`.trim()

// המרת פורמט הכלים (Realtime) לפורמט הנדרש ע"י Chat Completions API
const CHAT_TOOLS = TOOLS.map((t) => ({
  type: "function",
  function: { name: t.name, description: t.description, parameters: t.parameters },
}))

// זיכרון שיחה זמני לכל מספר טלפון (נמחק בכל restart של השרת - מספיק לשיחה בודדת)
const waConversations = new Map()
const WA_HISTORY_LIMIT = 20 // מספר הודעות מקסימלי לשמירה בזיכרון לכל משתמש

async function callOpenAIChat(messages) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "gpt-4o",
      messages,
      tools: CHAT_TOOLS,
      tool_choice: "auto",
    }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => "")
    console.error(`[whatsapp] OpenAI error: ${res.status} - ${body.slice(0, 300)}`)
    throw new Error(`OpenAI request failed (${res.status})`)
  }
  return res.json()
}

// מריץ שיחת Chat Completions עם תמיכה בכלים, עד לקבלת תשובת טקסט סופית
async function runWhatsAppTurn(history, fromNumber) {
  let messages = history
  for (let i = 0; i < 5; i++) {
    const data = await callOpenAIChat(messages)
    const choice = data.choices?.[0]
    const msg = choice?.message
    if (!msg) throw new Error("No message from OpenAI")

    if (msg.tool_calls && msg.tool_calls.length > 0) {
      messages = [...messages, msg]
      for (const call of msg.tool_calls) {
        let args = {}
        try {
          args = JSON.parse(call.function.arguments || "{}")
        } catch {
          args = {}
        }
        console.log(`🔧 [whatsapp] tool: ${call.function.name}`, args)
        const result = await handleToolCall(call.function.name, args, {
          channel: "whatsapp",
          callerNumber: fromNumber,
        })
        messages = [
          ...messages,
          {
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result),
          },
        ]
      }
      continue // חוזרים לשלוח ל-OpenAI עם תוצאות הכלים
    }

    return { reply: msg.content || "", messages: [...messages, msg] }
  }
  return { reply: "מצטערים, קרתה תקלה זמנית. נסה שוב בעוד רגע.", messages }
}

// שולח מייל דרך Resend HTTP API (אין חסימת פורטי SMTP יוצאים כמו ב-Railway)
async function sendViaResend(subject, body) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `Twenty2 Voice Bot <${RESEND_FROM_EMAIL}>`,
      to: [OWNER_EMAIL],
      subject,
      text: body,
    }),
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => "")
    throw new Error(`Resend HTTP ${res.status}: ${errText}`)
  }
}

// שולח מייל עם סיכום שיחה לבעל המערכת - אופציונלית כולל גם את התמלול המלא (מי אמר מה)
async function sendSummaryEmail(fromNumber, summary, subject, fullTranscript) {
  const body = fullTranscript ? `${summary}\n\n── תמלול מלא ──\n${fullTranscript}` : summary
  const emailSubject = subject || `📱 סיכום שיחת וואטסאפ מ-${fromNumber}`

  if (RESEND_API_KEY) {
    try {
      await sendViaResend(emailSubject, body)
      console.log("📧 סיכום נשלח במייל (Resend) ל-" + OWNER_EMAIL)
      return
    } catch (err) {
      console.error("📧 שגיאה בשליחת מייל (Resend): " + err.message)
      // ממשיכים לנפילה חזרה ל-SMTP אם מוגדר
    }
  }

  if (!SMTP_USER || !SMTP_PASS) return
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  })
  await transporter.sendMail({
    from: `"Twenty2 Bot" <${SMTP_USER}>`,
    to: OWNER_EMAIL,
    subject: emailSubject,
    text: body,
  })
  console.log(`📧 סיכום נשלח במייל ל-${OWNER_EMAIL}`)
}

// שולח לבעל המערכת סיכום שיחת וואטסאפ אחרי X דקות ללא הודעה חדשה מהמשתמש
const WA_SUMMARY_DEBOUNCE_MS = 5 * 60 * 1000 // 5 דקות
const waSummaryTimers = new Map()

function scheduleWhatsAppSummary(fromNumber) {
  const existing = waSummaryTimers.get(fromNumber)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(async () => {
    waSummaryTimers.delete(fromNumber)
    const history = waConversations.get(fromNumber)
    if (!history) return
    const transcriptText = history
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => `${m.role === "user" ? "מועמד" : "אביגדור"}: ${m.content || ""}`)
      .join("\n")
    if (!transcriptText.trim()) return
    const summary = await summarizeConversation(transcriptText)
    if (summary) {
      await sendWhatsAppMessage(
        OWNER_WHATSAPP_TO,
        `📱 סיכום שיחת וואטסאפ מ-${fromNumber}:\n\n${summary}`
      )
      await sendSummaryEmail(fromNumber, summary).catch((err) =>
        console.error(`📧 שגיאה בשליחת מייל: ${err.message}`)
      )
    }
  }, WA_SUMMARY_DEBOUNCE_MS)
  waSummaryTimers.set(fromNumber, timer)
}

// ── Express: TwiML לשיחה נכנסת ──────────────────────────────────
const app = express()
app.use(express.urlencoded({ extended: false }))
app.use(express.json())

app.get("/", (_req, res) => res.send("Twenty2 Voice Bot is running ✅"))

// ── Webhook להודעות וואטסאפ נכנסות (Twilio WhatsApp) ───────────
app.post("/whatsapp", async (req, res) => {
  const from = req.body.From // לדוגמה: "whatsapp:+972501234567"
  const body = (req.body.Body || "").trim()
  console.log(`📱 [whatsapp] from ${from}: "${body}"`)

  try {
    let history = waConversations.get(from)
    if (!history) {
      history = [{ role: "system", content: WHATSAPP_SYSTEM_INSTRUCTIONS }]
    }
    history = [...history, { role: "user", content: body }]

    const { reply, messages } = await runWhatsAppTurn(history, from)

    // חיתוך היסטוריה כדי לא לגדול בלי גבול (שומרים system + N אחרונות)
    const trimmed = [messages[0], ...messages.slice(-WA_HISTORY_LIMIT)]
    waConversations.set(from, trimmed)
    scheduleWhatsAppSummary(from)

    console.log(`🗣️  [whatsapp] reply: "${reply}"`)
    res.type("text/xml").send(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(reply)}</Message></Response>`
    )
  } catch (err) {
    console.error("[whatsapp] error:", err)
    res
      .type("text/xml")
      .send(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Message>מצטערים, קרתה תקלה זמנית. נסה שוב בעוד רגע 🙏</Message></Response>`
      )
  }
})

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function twiml(host, callerNumber) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="wss://${host}/media-stream">
      <Parameter name="callerNumber" value="${escapeXml(callerNumber || "")}" />
    </Stream>
  </Connect>
</Response>`
}

app.all("/incoming-call", (req, res) => {
  const host = PUBLIC_HOST || req.headers.host
  const callerNumber = req.body?.From || req.query?.From || ""
  res.type("text/xml").send(twiml(host, callerNumber))
})

// ── שיחות מכירה יזומות (יוצאות) למעסיקים ──────────────────────
// TwiML שנטען ע"י Twilio ברגע שהשיחה היוצאת נענית. מחבר לאותו /media-stream,
// אבל עם mode=employer כדי שהבוט ישתמש בתסריט המכירות (ולא בחיפוש משרות למועמדים).
function outboundTwiml(host, { leadId, companyName, phone }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="wss://${host}/media-stream">
      <Parameter name="mode" value="employer" />
      <Parameter name="leadId" value="${escapeXml(leadId || "")}" />
      <Parameter name="companyName" value="${escapeXml(companyName || "")}" />
      <Parameter name="callerNumber" value="${escapeXml(phone || "")}" />
    </Stream>
  </Connect>
</Response>`
}

app.all("/outbound-call", (req, res) => {
  const host = PUBLIC_HOST || req.headers.host
  // Twilio שולח POST: פרמטרי השיחה (To/From/CallSid) בגוף, אבל leadId/companyName/phone
  // שהוספנו ל-Url נשארים ב-query string - לכן ממזגים את שניהם (אחרת ה-stream יוצא בלי leadId
  // והתוצאה של log_employer_call_outcome לא נרשמת על הליד ב-CRM).
  const src = { ...(req.query || {}), ...(req.body || {}) }
  res.type("text/xml").send(
    outboundTwiml(host, {
      leadId: src?.leadId,
      companyName: src?.companyName,
      phone: src?.phone || src?.To,
    })
  )
})

// מופעל ע"י ה-CRM (מוגן ב-VOICE_API_KEY) כדי להתחיל שיחת מכירות יזומה לליד מעסיק
app.post("/outbound-calls/trigger", async (req, res) => {
  const apiKey = req.headers["x-api-key"]
  if (!apiKey || apiKey !== VOICE_API_KEY) {
    return res.status(401).json({ error: "Unauthorized" })
  }
  const { leadId, phone, companyName } = req.body || {}
  if (!phone) {
    return res.status(400).json({ error: "Missing phone" })
  }
  try {
    const callSid = await startOutboundCall({ leadId, phone, companyName })
    console.log(`📤 Outbound sales call started: ${callSid} → ${phone}`)
    res.json({ ok: true, callSid })
  } catch (err) {
    console.error("[outbound-calls/trigger] error:", err.message)
    res.status(502).json({ error: err.message })
  }
})

// אימות חתימת Twilio (X-Twilio-Signature): HMAC-SHA1 של ה-URL המלא + פרמטרי ה-POST ממוינים, עם ה-Auth Token.
function isValidTwilioSignature(req, fullUrl) {
  if (!TWILIO_AUTH_TOKEN) return false
  const signature = req.headers["x-twilio-signature"]
  if (!signature || typeof signature !== "string") return false
  const body = req.body || {}
  const data = Object.keys(body)
    .sort()
    .reduce((acc, key) => acc + key + body[key], fullUrl)
  const expected = createHmac("sha1", TWILIO_AUTH_TOKEN).update(data, "utf8").digest("base64")
  const a = Buffer.from(expected)
  const b = Buffer.from(signature)
  return a.length === b.length && timingSafeEqual(a, b)
}

// Twilio מדווח לכאן על סיום שיחת מכירות יוצאת (StatusCallback, אירוע completed בלבד).
// CallStatus סופי: completed | no-answer | busy | failed | canceled. מעבירים ל-CRM כדי לרשום
// במפורש "אין מענה"/"תפוס"/"נכשל" על הליד - גם כשהבוט בכלל לא נכנס לשיחה (אין מענה = אין media stream).
const FINAL_CALL_STATUSES = new Set(["completed", "no-answer", "busy", "failed", "canceled"])
// שיחות שזוהו כמשיבון ע"י AMD ונותקו - ה-media stream שלהן לא שולח סיכום/וואטסאפ בסגירה
const voicemailCallSids = new Set()
app.post("/outbound-calls/status", async (req, res) => {
  const leadId = typeof req.query.leadId === "string" ? req.query.leadId : null
  const fullUrl = `https://${PUBLIC_HOST}${req.originalUrl}`
  if (!isValidTwilioSignature(req, fullUrl)) {
    console.warn("[outbound-calls/status] invalid Twilio signature - ignored")
    return res.status(403).send("Forbidden")
  }
  // עונים ל-Twilio מיד - העדכון ל-CRM נעשה ברקע ולא מעכב את ה-webhook
  res.status(204).end()

  const { CallSid, CallStatus, CallDuration, AnsweredBy } = req.body || {}
  if (!leadId || !FINAL_CALL_STATUSES.has(CallStatus)) return
  const durationSec = Number.parseInt(CallDuration, 10)
  console.log(
    `📥 Outbound call ${CallSid || "?"} finished: ${CallStatus}${Number.isFinite(durationSec) ? ` (${durationSec}s)` : ""}${AnsweredBy ? ` answeredBy=${AnsweredBy}` : ""}`
  )
  // שיחה "שהושלמה" מול משיבון = תא קולי (ולא "נענה") - גם אם ה-callback של ה-AMD לא הגיע/איחר
  const finalStatus = CallStatus === "completed" && isMachineAnsweredBy(AnsweredBy) ? "voicemail" : CallStatus
  // ניקוי מאוחר של סימון המשיבון (אם ה-media stream כבר נסגר ולא "צרך" אותו)
  if (CallSid) setTimeout(() => voicemailCallSids.delete(CallSid), 60000)
  await updateClientLead(leadId, {
    callStatus: finalStatus,
    durationSec: Number.isFinite(durationSec) ? durationSec : undefined,
  })
})

// ערכי AnsweredBy של Twilio AMD שמשמעותם "לא בן אדם": machine_start / machine_end_beep /
// machine_end_silence / machine_end_other / fax. (human / unknown = ממשיכים בשיחה כרגיל.)
function isMachineAnsweredBy(answeredBy) {
  return typeof answeredBy === "string" && (answeredBy.startsWith("machine_") || answeredBy === "fax")
}

// תוצאת זיהוי המשיבון (AsyncAmdStatusCallback). על משיבון/פקס: מסמנים "תא קולי" על הליד ומנתקים מיד -
// אין טעם שהבוט ידקלם את תסריט המכירות לתא קולי (וזה גם משחרר את תור החיוג לשיחה הבאה).
app.post("/outbound-calls/amd", async (req, res) => {
  const leadId = typeof req.query.leadId === "string" ? req.query.leadId : null
  const fullUrl = `https://${PUBLIC_HOST}${req.originalUrl}`
  if (!isValidTwilioSignature(req, fullUrl)) {
    console.warn("[outbound-calls/amd] invalid Twilio signature - ignored")
    return res.status(403).send("Forbidden")
  }
  res.status(204).end()

  const { CallSid, AnsweredBy } = req.body || {}
  console.log(`🤖 AMD result for call ${CallSid || "?"} (leadId: ${leadId || "-"}): ${AnsweredBy || "?"}`)
  if (!isMachineAnsweredBy(AnsweredBy)) return
  if (CallSid) voicemailCallSids.add(CallSid)
  await Promise.all([
    leadId ? updateClientLead(leadId, { callStatus: "voicemail" }) : null,
    endTwilioCall(CallSid),
  ])
})

// ── WebSocket bridge: Twilio ↔ OpenAI Realtime ─────────────────
const server = createServer(app)
const wss = new WebSocketServer({ server, path: "/media-stream" })

wss.on("connection", (twilioWs) => {
  console.log("📞 Twilio media stream connected")

  let streamSid = null
  let callSid = null // מזהה השיחה ב-Twilio (מגיע עם ה-"start" event) - נדרש לניתוק יזום דרך endTwilioCall
  let callerNumber = null
  let mode = "candidate" // "candidate" (נכנס, ברירת מחדל) | "employer" (שיחת מכירות יוצאת)
  let leadId = null
  let companyName = null
  let openaiReady = false
  let twilioStarted = false
  let sessionInitialized = false
  let awaitingFinalGoodbye = false // true אחרי שנשלחה תגובת הסיום הכפויה - ברגע שהיא מסתיימת (response.done) מנתקים את השיחה
  let callEnded = false // guard: מבטיח ש-endTwilioCall נקרא פעם אחת בלבד לכל שיחה, גם אם כמה מסלולים (response.done + רשת הביטחון) מנסים לנתק
  let lastCallOutcome = null // תוצאת log_employer_call_outcome האחרונה - משמשת למייל הסיכום המובנה
  let greetingSent = false // guard (מצב מעסיק): ברכת הפתיחה הכפויה נשלחת פעם אחת בלבד לשיחה
  let closingSent = false // guard (מצב מעסיק): משפט הסיום הכפוי נשלח פעם אחת בלבד (גם אם המודל קרא לכלי פעמיים)
  // מצב מעסיק: true מרגע שליחת ברכת הפתיחה ועד שהאודיו שלה *נוגן במלואו* בטלפון (ה-mark של ה-response
  // חזר מ-Twilio; לא response.done שמקדים את סוף הניגון ב-~2 שניות). בזמן הזה "הלו"/"שלום"/"בסדר"
  // של הצד השני לא קוטעים את הבוט ולא מייצרים תגובה - הפתיחה (כולל השאלה "האם אתם מחפשים עובדים
  // היום?") נמסרת במלואה, ורק אחר כך עונים (replyToOpeningInterjection) או מחכים לתשובה.
  let openingInProgress = false
  let openingFallbackTimer = null
  let openingTranscript = "" // מה שהבוט אמר בפועל בזמן הפתיחה - כדי לוודא ששאלת הגיוס באמת נשאלה
  let openingContinuations = 0 // כמה פעמים כפינו "המשך פתיחה" (מוגבל ל-EMPLOYER_OPENING_MAX_CONTINUATIONS)
  let openingInterjection = "" // מה שהצד השני אמר (תמלול אמיתי) תוך כדי הפתיחה - נענה אחרי שהפתיחה נשמעה במלואה
  let openingEndResponseId = null // ה-response האחרון של הפתיחה (עם שאלת הגיוס) - הפתיחה מסתיימת כשה-mark שלו חוזר
  let openingEndFallbackTimer = null
  // פתיחה דו-שלבית (מצב מעסיק): שלב א' = ברכה בלבד; שלב ב' = "מצוין, תודה! התקשרתי לבדוק..." נכפה ע"י השרת
  // מיד ב-speech_stopped הראשון של הצד השני אחרי שלב א' (בלי להמתין לתמלול) - או אחרי שקט קצר מסוף הניגון.
  let phaseADone = false // response.done של שלב א' הגיע - מכאן מחכים לאמירה הראשונה של הצד השני
  let phaseAResponseId = null // ה-response של שלב א' - ה-mark שלו מסמן שהברכה נשמעה במלואה (תחילת ספירת השקט)
  let phaseBSent = false // guard: response של שלב ב' נוצר בדיוק פעם אחת
  let phaseBQueued = null // הוראות שלב ב' שממתינות ל-response.done של response פעיל
  let phaseBSpeechActive = false // הצד השני מדבר כרגע (speech_started בלי speech_stopped) בחלון שלב ב'
  let phaseBFallbackTimer = null // שקט אחרי שלב א' → שלב ב' בלי "מצוין, תודה!"
  let phaseAMarkFallbackTimer = null
  let phaseBTriggeredAt = 0 // מתי הצד השני סיים לדבר (speech_stopped) שהפעיל את שלב ב' - למדידת זמן התגובה
  const preTriggerItemIds = new Set() // פריטי דיבור של הצד השני מלפני/עד הפעלת שלב ב' - לא נענים בנפרד כ"קריאת ביניים"
  let silenceWatchdogTimer = null // שעון שקט אחרי הפתיחה (ראה armSilenceWatchdog)
  let reaskSent = false // השאלה החוזרת ("האם אתם מחפשים עובדים היום?") נשלחה פעם אחת
  let awaitingReaskDone = false // true מרגע שליחת השאלה החוזרת ועד response.done שלה
  let userSpokeAfterOpening = false // הצד השני דיבר (speech_started) אחרי שהפתיחה הסתיימה
  let openingDone = false // מצב מעסיק: שלב הפתיחה הסתיים (finishOpeningPhase נקרא) - מכאן פועלת רשת הביטחון לתשובה
  let responseActive = false // יש response פעיל אצל OpenAI (בין response.created ל-response.done) - מונע conversation_already_has_active_response
  let turnHadResponse = false // נוצר response (אוטומטי או כפוי) עבור תור הדיבור הנוכחי של הצד השני - לכל היותר תגובה כפויה אחת לתור
  let forcedReplyTimer = null // טיימר רשת הביטחון לתשובה (ראה scheduleForcedReply)
  let forcedReplyDueAt = 0
  let lastBotTranscript = "" // התמלול האחרון של מה שהבוט אמר - לזיהוי האם עדיין ממתינים לתשובת כן/לא
  let lastSpeechStoppedAt = 0 // מתי הצד השני סיים לדבר (speech_stopped) - למדידת זמן התגובה (⚡)
  let replyLatencyFirstAudioSince = 0 // speech_stopped של התור שעבורו עוד לא נמדד הצ'אנק הראשון של האודיו
  let replyLatencyResponseId = null
  // מעקב ניגון בפועל ב-Twilio: אחרי הצ'אנק האחרון של כל response נשלח mark בשם resp-<responseId>;
  // Twilio מחזיר mark event באותו שם כשהניגון הגיע אליו (או כשהבופר נוקה ב-clear).
  const marksSent = new Set() // response ids שעבורם נשלח mark
  const marksEchoed = new Set() // response ids שה-mark שלהם כבר חזר (הניגון הסתיים)
  let pendingWatchdogResponseId = null // response שבסוף הניגון שלו יש לדרוך את שעון השקט
  let pendingWatchdogFallbackTimer = null
  let goodbyeResponseId = null // response של משפט הסיום הכפוי - ניתוק מיד כשהניגון שלו הסתיים

  // עוטף את endTwilioCall עם ה-guard - נקודת הניתוק היחידה בכל ה-handler הזה, כדי שלא
  // נקרא ל-Twilio REST API פעמיים על אותה שיחה (idempotent).
  function endCallOnce() {
    if (callEnded) return
    callEnded = true
    clearSilenceWatchdog()
    clearForcedReplyTimer()
    clearPhaseBTimers()
    clearTimeout(openingFallbackTimer)
    clearTimeout(openingEndFallbackTimer)
    endTwilioCall(callSid)
  }

  function clearPhaseBTimers() {
    if (phaseBFallbackTimer) clearTimeout(phaseBFallbackTimer)
    phaseBFallbackTimer = null
    if (phaseAMarkFallbackTimer) clearTimeout(phaseAMarkFallbackTimer)
    phaseAMarkFallbackTimer = null
  }

  function clearSilenceWatchdog() {
    if (silenceWatchdogTimer) clearTimeout(silenceWatchdogTimer)
    silenceWatchdogTimer = null
    clearPendingWatchdog()
  }

  function clearPendingWatchdog() {
    pendingWatchdogResponseId = null
    if (pendingWatchdogFallbackTimer) clearTimeout(pendingWatchdogFallbackTimer)
    pendingWatchdogFallbackTimer = null
  }

  function sendPlaybackMark(responseId) {
    if (!streamSid || !responseId || marksSent.has(responseId)) return
    marksSent.add(responseId)
    twilioWs.send(JSON.stringify({ event: "mark", streamSid, mark: { name: `resp-${responseId}` } }))
  }

  // דורך את שעון השקט רק כשהאודיו של ה-response הזה סיים להתנגן בטלפון (mark חזר מ-Twilio).
  // אם אין אודיו/אין mark - דורכים מיד; אם ה-mark מתעכב מעבר ל-EMPLOYER_MARK_FALLBACK_MS - דורכים בכל זאת.
  function armSilenceWatchdogAfterPlayback(responseId, reason) {
    clearPendingWatchdog()
    if (callEnded || closingSent || mode !== "employer") return
    if (!responseId || !marksSent.has(responseId) || marksEchoed.has(responseId)) {
      armSilenceWatchdog()
      return
    }
    pendingWatchdogResponseId = responseId
    console.log(`🔖 [employer][${leadId || "-"}] ממתין לסוף ניגון (${reason}) לפני דריכת שעון השקט`)
    pendingWatchdogFallbackTimer = setTimeout(() => {
      if (pendingWatchdogResponseId !== responseId) return
      console.log(`🔖 [employer][${leadId || "-"}] mark לא חזר תוך ${EMPLOYER_MARK_FALLBACK_MS}ms - דורך שעון שקט בכל זאת`)
      clearPendingWatchdog()
      if (userSpokeAfterOpening) return
      armSilenceWatchdog()
    }, EMPLOYER_MARK_FALLBACK_MS)
  }

  // Twilio הודיע שהניגון הגיע ל-mark (או שהבופר נוקה) - סוף אודיו הבוט בפועל
  function handlePlaybackMark(name) {
    const responseId = String(name || "").replace(/^resp-/, "")
    if (!responseId) return
    marksEchoed.add(responseId)
    if (responseId === phaseAResponseId) {
      phaseAResponseId = null
      console.log(`🔊 [employer][${leadId || "-"}] phase A audio fully played (${name})`)
      startPhaseBSilenceFallback()
      return
    }
    if (responseId === openingEndResponseId) {
      console.log(`🔊 [employer][${leadId || "-"}] opening audio fully played (${name})`)
      finishOpeningPhase("האודיו נוגן במלואו", responseId)
      return
    }
    const cleared = Boolean(pendingWatchdogResponseId) && pendingWatchdogResponseId !== responseId
    console.log(`🔖 [employer][${leadId || "-"}] ניגון הסתיים: ${name}${cleared ? " (לא ה-response הממתין)" : ""}`)
    if (responseId === goodbyeResponseId) {
      goodbyeResponseId = null
      setTimeout(() => endCallOnce(), 1000)
      return
    }
    if (pendingWatchdogResponseId === responseId) {
      clearPendingWatchdog()
      if (userSpokeAfterOpening) return // הצד השני כבר התחיל לדבר בזמן הניגון - אין צורך בשעון
      armSilenceWatchdog()
    }
  }

  function clearForcedReplyTimer() {
    if (forcedReplyTimer) clearTimeout(forcedReplyTimer)
    forcedReplyTimer = null
    forcedReplyDueAt = 0
  }

  // רשת ביטחון לתשובה (מצב מעסיק, אחרי הפתיחה): מתזמן response.create כפוי אם המודל לא יצר
  // תגובה בעצמו לתור הדיבור הנוכחי. אם כבר מתוזמן טיימר מוקדם יותר - משאירים אותו.
  function scheduleForcedReply(delayMs, source) {
    if (mode !== "employer" || !openingDone || callEnded || closingSent || turnHadResponse) return
    const dueAt = Date.now() + delayMs
    if (forcedReplyTimer && forcedReplyDueAt <= dueAt) return
    clearForcedReplyTimer()
    forcedReplyDueAt = dueAt
    forcedReplyTimer = setTimeout(() => {
      forcedReplyTimer = null
      forcedReplyDueAt = 0
      if (callEnded || closingSent || openingInProgress || responseActive || turnHadResponse) return
      turnHadResponse = true
      console.log(`🛟 [employer][${leadId || "-"}] forcing reply (no auto response, after ${source} ${delayMs}ms)`)
      sendToOpenAI({ type: "response.create" })
    }, delayMs)
  }
  const transcriptLog = [] // {who: 'caller'|'avigdor', text}
  const openaiWs = new WebSocket(
    `wss://api.openai.com/v1/realtime?model=${OPENAI_REALTIME_MODEL}`,
    {
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
    }
  )

  const sendToOpenAI = (obj) => {
    if (openaiWs.readyState === WebSocket.OPEN) openaiWs.send(JSON.stringify(obj))
  }

  // שולח את session.update + ברכת הפתיחה המתאימה, רק פעם אחת, ורק אחרי ששני התנאים
  // התקיימו: החיבור ל-OpenAI פתוח, וה-"start" event מ-Twilio הגיע (כדי לדעת mode/leadId/companyName).
  function initializeSession() {
    if (sessionInitialized) return
    sessionInitialized = true
    console.log(`🤖 Connected to OpenAI Realtime (mode: ${mode})`)
    const isEmployer = mode === "employer"
    sendToOpenAI({
      type: "session.update",
      session: {
        type: "realtime",
        output_modalities: ["audio"],
        audio: {
          input: {
            format: { type: "audio/pcmu" },
            // מצב מעסיק: server_vad עם silence_duration_ms קצר - תגובה מהירה יותר, מדידה ומדויקת
            // (לעומת semantic_vad "eagerness" שהוא קטגורי ופחות צפוי - "high" גרם לבוט להיקטע
            // באמצע המשפט שלו). מצב מועמד נשאר על semantic_vad/medium שכבר יציב ומוכח.
            // מצב מעסיק: בשלב הפתיחה ה-VAD עדיין מזהה דיבור (ומוסיף אותו לשיחה) אבל לא קוטע
            // את הבוט ולא יוצר תגובה (interrupt_response/create_response = false). מיד אחרי
            // שברכת הפתיחה הסתיימה (response.done) חוזרים ל-EMPLOYER_TURN_DETECTION הרגיל.
            turn_detection: isEmployer
              ? { ...EMPLOYER_TURN_DETECTION, interrupt_response: false, create_response: false }
              : { type: "semantic_vad", eagerness: "medium" },
            transcription: {
              model: "gpt-4o-transcribe",
              language: "he",
              // מצב מעסיק: בלי פרומפט תמלול בכלל. גם הפרומפט הקצר ("22JOBS, אביגדור") הוחזר ע"י מודל
              // התמלול כ"תמלול" של *כל* אמירה קצרה של הלקוח ("בסדר", "כן", "שניים בסבלות") - נצפה
              // בשיחה אמיתית (12:54) שכל חמש השורות של הלקוח חזרו כהד מדויק של הפרומפט, והתמלול
              // שנשמר ב-CRM נשאר בלי אף שורת לקוח. המודל הראשי שומע את האודיו ישירות ולא נפגע.
              ...(isEmployer
                ? {}
                : {
                    prompt:
                      "שיחת טלפון בעברית על חיפוש עבודה. שמות ערים נפוצים: ראשון לציון, תל אביב, אשדוד, ירושלים, חיפה, פתח תקווה, נתניה, באר שבע, רחובות, הרצליה, רמת גן, בת ים, אשקלון, חולון.",
                  }),
            },
          },
          output: {
            format: { type: "audio/pcmu" },
            // cedar - קול גברי. "marin" נבדק ויצא נשי - חזרה ל-cedar לכל מצבי השיחה.
            voice: "cedar",
          },
        },
        instructions: isEmployer ? SYSTEM_INSTRUCTIONS_EMPLOYER : SYSTEM_INSTRUCTIONS,
        tools: isEmployer ? EMPLOYER_TOOLS : TOOLS,
        tool_choice: "auto",
      },
    })
    // ברכת פתיחה
    // מצב מעסיק: עיכוב קצר (700ms) לפני שליחת ה-response.create, כדי לתת חלון קצר
    // ל"הלו" הרפלקסיבי שהצד השני אומר ברגע שהוא עונה לטלפון - שיספיק להישמע ולהסתיים
    // ברובו לפני שהבוט מתחיל לדבר, ולצמצם את הסיכוי שה-VAD יקטע את פתיחת הבוט באמצע
    // מילה. מצב מועמד נשאר ללא שינוי - נשלח מיד כרגיל.
    if (isEmployer) {
      setTimeout(() => {
        if (greetingSent) return
        greetingSent = true
        openingInProgress = true
        // רשת ביטחון: אם response.done של הפתיחה לא הגיע תוך 30 שניות (קטיעה/שגיאה), משחררים
        // את ה-VAD הרגיל בכל מקרה כדי שהשיחה לא תישאר "חירשת".
        openingFallbackTimer = setTimeout(() => finishOpeningPhase("timeout"), 30000)
        sendToOpenAI({
          type: "response.create",
          response: {
            instructions: buildEmployerOpeningGreeting(companyName),
          },
        })
      }, 700)
    } else {
      sendToOpenAI({
        type: "response.create",
        response: {
          instructions: OPENING_GREETING_INSTRUCTIONS,
        },
      })
    }
  }

  function maybeInitializeSession() {
    if (openaiReady && twilioStarted) initializeSession()
  }

  // סיום שלב הפתיחה (מצב מעסיק): מחזירים את ה-VAD להתנהגות הרגילה - מעכשיו הצד השני יכול
  // לענות/לקטוע והמודל מגיב כרגיל. נקרא פעם אחת (response.done של הפתיחה או רשת הביטחון).
  // לפני כן מנקים את בופר הקלט: "שלום"/"בסדר"/"מה קורה" שנאמרו תוך כדי הפתיחה לא נחשבים
  // תשובה לשאלת הגיוס. אחר כך מפעילים את שעון השקט.
  function finishOpeningPhase(reason, responseId = null) {
    if (!openingInProgress) return
    openingInProgress = false
    openingDone = true
    turnHadResponse = false
    openingEndResponseId = null
    clearTimeout(openingFallbackTimer)
    clearTimeout(openingEndFallbackTimer)
    openingEndFallbackTimer = null
    clearPhaseBTimers()
    phaseBQueued = null
    console.log(`🎬 [employer][${leadId || "-"}] הפתיחה הסתיימה (${reason}) - מאזינים לתשובה`)
    sendToOpenAI({ type: "input_audio_buffer.clear" })
    // חובה לציין session.type - בלי זה ה-API דוחה את העדכון (missing_required_parameter) וה-VAD
    // נשאר עם create_response:false → הבוט לא עונה לעולם אחרי הפתיחה.
    // create_response/interrupt_response נשלחים במפורש (true) - לא סומכים על ברירת המחדל של ה-API
    // בעת מיזוג session.update מעל ההגדרה הקודמת שבה הם היו false. אימות: לוג 🎛️ של session.updated.
    sendToOpenAI({
      type: "session.update",
      session: {
        type: "realtime",
        audio: {
          input: {
            turn_detection: { ...EMPLOYER_TURN_DETECTION, create_response: true, interrupt_response: true },
          },
        },
      },
    })
    if (replyToOpeningInterjection()) return
    armSilenceWatchdogAfterPlayback(responseId, "פתיחה")
  }

  // הצד השני אמר משהו תוך כדי הפתיחה ("בסדר", "שלום", "מי זה" / או כבר "כן"/"לא"). האמירה כבר יושבת
  // בשיחה כפריט (ה-VAD הוסיף אותה, רק לא יצר תגובה) - לכן מיד אחרי שהפתיחה נשמעה במלואה כופים תגובה:
  // כן/לא → המודל ממשיך כרגיל עם התשובה; אחרת → משפט קצר ואז שאלת הגיוס שוב. בלי להמתין ל-VAD.
  function replyToOpeningInterjection() {
    const said = openingInterjection.trim()
    openingInterjection = ""
    if (!said || callEnded || closingSent) return false
    if (responseActive) {
      console.log(`💬 [employer][${leadId || "-"}] קריאת ביניים בפתיחה ("${said.slice(0, 60)}") - response פעיל, רשת הביטחון תטפל`)
      scheduleForcedReply(EMPLOYER_FORCED_REPLY_AFTER_TRANSCRIPT_MS, "opening-interjection")
      return false
    }
    const yesNo = isOpeningYesNoAnswer(said)
    console.log(
      `💬 [employer][${leadId || "-"}] קריאת ביניים בפתיחה ("${said.slice(0, 60)}") - ${yesNo ? "תשובת כן/לא, ממשיך איתה" : "עונה בקצרה ושואל שוב"}`
    )
    turnHadResponse = true
    userSpokeAfterOpening = true
    clearSilenceWatchdog()
    clearForcedReplyTimer()
    lastSpeechStoppedAt = Date.now()
    sendToOpenAI(
      yesNo
        ? { type: "response.create" }
        : { type: "response.create", response: { instructions: EMPLOYER_OPENING_ACK_INSTRUCTIONS } }
    )
    return true
  }

  // response.done של הפתיחה: אם הבוט עצר לפני שאלת הגיוס (למשל אחרי "מה שלומך?") - כופים המשך
  // מיידי של הפתיחה (עד EMPLOYER_OPENING_MAX_CONTINUATIONS פעמים) ונשארים ב-openingInProgress.
  // כשהשאלה באמת נשאלה (או שמוצו הניסיונות / המודל כבר קרא לכלי) - הפתיחה *עדיין לא* מסתיימת כאן:
  // response.done מקדים את סוף הניגון בטלפון ב-~2 שניות. ממתינים ל-mark של ה-response (נשלח אחרי
  // הצ'אנק האחרון) שיחזור מ-Twilio, ורק אז finishOpeningPhase. גיבוי: EMPLOYER_OPENING_MARK_FALLBACK_MS.
  function awaitOpeningPlaybackEnd(reason, responseId) {
    if (!responseId || !marksSent.has(responseId) || marksEchoed.has(responseId)) {
      finishOpeningPhase(reason, responseId)
      return
    }
    openingEndResponseId = responseId
    console.log(`🔖 [employer][${leadId || "-"}] הפתיחה נוצרה (${reason}) - ממתין שהאודיו ינוגן במלואו לפני שחרור ה-VAD`)
    clearTimeout(openingEndFallbackTimer)
    openingEndFallbackTimer = setTimeout(() => {
      openingEndFallbackTimer = null
      if (openingEndResponseId !== responseId) return
      console.log(`🔖 [employer][${leadId || "-"}] mark הפתיחה לא חזר תוך ${EMPLOYER_OPENING_MARK_FALLBACK_MS}ms - משחרר בכל זאת`)
      finishOpeningPhase(`${reason}, ללא mark`, responseId)
    }, EMPLOYER_OPENING_MARK_FALLBACK_MS)
  }

  // response.done של שלב א' (ברכה בלבד): דורכים את שלב ב' - ה-speech_stopped הראשון של הצד השני יוצר מיד
  // את "מצוין, תודה! התקשרתי לבדוק..." (בלי להמתין לתמלול). אם הצד השני שותק - ספירת שקט קצרה מסוף
  // הניגון בטלפון (mark - נצפה שמגיע ~3.3 שניות אחרי response.done; גיבוי EMPLOYER_OPENING_MARK_FALLBACK_MS
  // אם ה-mark לא חוזר) ואז שלב ב' בלי "מצוין, תודה!".
  function armPhaseB(responseId) {
    phaseADone = true
    console.log(`🅰️ [employer][${leadId || "-"}] שלב א' הסתיים - ממתין לאמירה הראשונה של הצד השני`)
    if (responseId && marksSent.has(responseId) && !marksEchoed.has(responseId)) {
      phaseAResponseId = responseId
      phaseAMarkFallbackTimer = setTimeout(() => {
        phaseAMarkFallbackTimer = null
        if (phaseAResponseId !== responseId) return
        phaseAResponseId = null
        console.log(`🔖 [employer][${leadId || "-"}] mark שלב א' לא חזר תוך ${EMPLOYER_OPENING_MARK_FALLBACK_MS}ms - מתחיל ספירת שקט בכל זאת`)
        startPhaseBSilenceFallback()
      }, EMPLOYER_OPENING_MARK_FALLBACK_MS)
      return
    }
    startPhaseBSilenceFallback()
  }

  function startPhaseBSilenceFallback() {
    if (phaseBSent || phaseBSpeechActive || callEnded || closingSent) return
    if (phaseBFallbackTimer) clearTimeout(phaseBFallbackTimer)
    phaseBFallbackTimer = setTimeout(() => {
      phaseBFallbackTimer = null
      if (phaseBSpeechActive) return
      sendPhaseB(EMPLOYER_PHASE_B_SILENT_INSTRUCTIONS, `שקט ${EMPLOYER_PHASE_B_SILENCE_FALLBACK_MS}ms אחרי שלב א'`)
    }, EMPLOYER_PHASE_B_SILENCE_FALLBACK_MS)
  }

  // יוצר את response שלב ב' בדיוק פעם אחת. אם יש response פעיל (לא אמור לקרות - שלב א' כבר הסתיים) -
  // ממתינים ל-response.done שלו ושולחים אז (ראה flushQueuedPhaseB).
  function sendPhaseB(instructions, trigger) {
    if (phaseBSent || callEnded || closingSent) return
    phaseBSent = true
    clearPhaseBTimers()
    if (responseActive) {
      console.log(`🅱️ [employer][${leadId || "-"}] שלב ב' (${trigger}) - response פעיל, ממתין ל-response.done`)
      phaseBQueued = instructions
      return
    }
    console.log(`🅱️ [employer][${leadId || "-"}] שולח שלב ב' (${trigger})`)
    sendToOpenAI({ type: "response.create", response: { instructions } })
  }

  function flushQueuedPhaseB() {
    if (!phaseBQueued || callEnded || closingSent) return
    const instructions = phaseBQueued
    phaseBQueued = null
    console.log(`🅱️ [employer][${leadId || "-"}] שולח שלב ב' (מהתור)`)
    sendToOpenAI({ type: "response.create", response: { instructions } })
  }

  // response.done בשלב הפתיחה. שלב א' → דריכת שלב ב'. שלב ב' (או השאלה הנוספת) → הפתיחה *עדיין לא* מסתיימת
  // כאן: response.done מקדים את סוף הניגון בטלפון ב-~2 שניות. ממתינים ל-mark של ה-response (נשלח אחרי
  // הצ'אנק האחרון) שיחזור מ-Twilio, ורק אז finishOpeningPhase. גיבוי: EMPLOYER_OPENING_MARK_FALLBACK_MS.
  // רשת ביטחון אחרונה: אם אחרי שלב ב' תמלול הבוט עדיין בלי שאלת הגיוס - כופים אותה פעם אחת נוספת.
  function handleOpeningResponseDone(response) {
    const status = response?.status || "done"
    const hadFunctionCall = Array.isArray(response?.output) && response.output.some((o) => o?.type === "function_call")
    if (closingSent || hadFunctionCall) {
      awaitOpeningPlaybackEnd(status, response?.id)
      return
    }
    if (!phaseADone) {
      armPhaseB(response?.id)
      return
    }
    if (!phaseBSent) {
      // response בפתיחה שאינו שלב א' ולא שלב ב' (לא צפוי) - מתעלמים, ממשיכים להמתין לטריגר של שלב ב'
      console.log(`⚠️ [employer][${leadId || "-"}] response.done בפתיחה לפני שלב ב' (${status}) - ממשיך להמתין`)
      return
    }
    if (EMPLOYER_OPENING_QUESTION_RE.test(openingTranscript)) {
      awaitOpeningPlaybackEnd(status, response?.id)
      return
    }
    if (openingContinuations >= EMPLOYER_OPENING_MAX_CONTINUATIONS) {
      awaitOpeningPlaybackEnd(`${status}, ללא שאלה אחרי ${openingContinuations} המשכים`, response?.id)
      return
    }
    openingContinuations += 1
    console.log(
      `⏩ [employer][${leadId || "-"}] שלב ב' הסתיים בלי שאלת הגיוס - כופה שאלה נוספת (${openingContinuations}/${EMPLOYER_OPENING_MAX_CONTINUATIONS})`
    )
    sendToOpenAI({
      type: "response.create",
      response: { instructions: EMPLOYER_OPENING_CONTINUATION_INSTRUCTIONS },
    })
  }

  // שעון שקט (מצב מעסיק, אחרי הפתיחה): בלי speech_started תוך 9 שניות מסוף ניגון שאלת הבוט - שואלים שוב
  // פעם אחת; אם גם אחרי השאלה החוזרת אין דיבור 9 שניות - סוגרים במסלול "לא" ומנתקים בנימוס.
  function armSilenceWatchdog() {
    clearSilenceWatchdog()
    if (callEnded || closingSent || mode !== "employer") return
    silenceWatchdogTimer = setTimeout(onSilenceWatchdog, EMPLOYER_SILENCE_WATCHDOG_MS)
  }

  function onSilenceWatchdog() {
    silenceWatchdogTimer = null
    if (callEnded || closingSent || userSpokeAfterOpening) return
    if (!reaskSent) {
      reaskSent = true
      awaitingReaskDone = true
      console.log(`⏰ [employer][${leadId || "-"}] שקט ${EMPLOYER_SILENCE_WATCHDOG_MS / 1000} שניות אחרי הפתיחה - שואל שוב`)
      sendToOpenAI({
        type: "response.create",
        response: { instructions: EMPLOYER_REASK_INSTRUCTIONS },
      })
      return
    }
    console.log(`⏰ [employer][${leadId || "-"}] אין תשובה גם אחרי השאלה החוזרת - מסיים בנימוס ומנתק`)
    lastCallOutcome = { interested: "no", notes: EMPLOYER_NO_ANSWER_NOTE }
    if (leadId) {
      updateClientLead(leadId, {
        status: "contacted",
        callStatus: "completed",
        notesAppend: `${EMPLOYER_NO_ANSWER_NOTE} - הצד השני לא דיבר אחרי הפתיחה והשאלה החוזרת`,
      }).catch(() => {})
    }
    sendForcedClosing("no")
  }

  // משפט הסיום הכפוי (נאמר ע"י השרת, לא ע"י המודל) + ניתוק אחרי שהאודיו שלו מסתיים.
  // נקודת סיום אחת לכל המסלולים: קריאת log_employer_call_outcome ושעון השקט. closingSent מבטיח פעם אחת.
  function sendForcedClosing(interested) {
    if (closingSent) return false
    closingSent = true
    clearSilenceWatchdog()
    const closingText = interested === "no" ? EMPLOYER_CLOSING_NO : EMPLOYER_CLOSING_YES
    awaitingFinalGoodbye = true
    // רשת ביטחון קשיחה (secondary/backup, בנוסף למסלול הרגיל דרך response.done למטה):
    // ה-response הכפוי הזה יכול להיקטע ע"י VAD אם הצד השני מדבר שוב (למשל "הלו" חוזר),
    // ואז response.done לא בהכרח מגיע בצורה "נקייה", וה-Realtime API עשוי גם לייצר
    // תגובה חדשה לא-מתוסרטת לדיבור חדש - מה שגרם בעבר לבוט "להמשיך לקשקש" במקום לנתק.
    // לכן, ללא תלות במה שקורה אחר כך (ניגון נקי/קטיעה/המשך דיבור), מנתקים בכל מקרה
    // תוך 60 שניות מרגע שליחת הסיום - גיבוי בלתי מותנה למסלול הרגיל.
    setTimeout(() => {
      if (callSid) endCallOnce()
    }, 60000)
    sendToOpenAI({
      type: "response.create",
      response: {
        instructions: `אמור עכשיו, מילה במילה, בלי שום שינוי ובלי להוסיף דבר לפני או אחרי: "${closingText}"`,
      },
    })
    return true
  }

  // רשת ביטחון: אם מסיבה כלשהי ה-"start" event מ-Twilio לא הגיע תוך זמן סביר,
  // מאתחלים בכל זאת (במצב מועמד, ברירת המחדל) כדי שהשיחה לא תישאר שקטה.
  const startFallbackTimer = setTimeout(() => {
    if (!twilioStarted) {
      console.warn("⚠️  Twilio 'start' event לא התקבל בזמן - מאתחל עם ברירת מחדל")
      twilioStarted = true
      maybeInitializeSession()
    }
  }, 4000)

  openaiWs.on("open", () => {
    openaiReady = true
    maybeInitializeSession()
  })

  // OpenAI → Twilio (+ ביצוע כלים)
  openaiWs.on("message", async (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }

    if (msg.type === "response.output_audio.delta" && msg.delta && streamSid) {
      if (replyLatencyFirstAudioSince && msg.response_id === replyLatencyResponseId) {
        console.log(
          `⚡ [employer][${leadId || "-"}] first audio: ${Date.now() - replyLatencyFirstAudioSince}ms (since speech_stopped)`
        )
        replyLatencyFirstAudioSince = 0
        replyLatencyResponseId = null
      }
      twilioWs.send(
        JSON.stringify({
          event: "media",
          streamSid,
          media: { payload: msg.delta },
        })
      )
    }

    // חלון שלב ב' (מצב מעסיק, בין response.done של שלב א' ליצירת שלב ב'): ה-VAD עדיין ב-create_response:false,
    // אבל speech_started/speech_stopped/committed ממשיכים להגיע. ה-speech_stopped הראשון → שלב ב' מיד (בלי תמלול).
    // committed הוא גיבוי (מגיע מיד אחרי speech_stopped) למקרה ש-speech_stopped לא הגיע.
    if (mode === "employer" && openingInProgress && !phaseBSent) {
      if (msg.type === "input_audio_buffer.speech_started" && phaseADone) {
        phaseBSpeechActive = true
        if (phaseBFallbackTimer) clearTimeout(phaseBFallbackTimer)
        phaseBFallbackTimer = null
        console.log(`🎤 [employer][${leadId || "-"}] הצד השני התחיל לדבר אחרי שלב א'`)
      }
      if (msg.type === "input_audio_buffer.speech_stopped" || msg.type === "input_audio_buffer.committed") {
        if (msg.item_id) preTriggerItemIds.add(msg.item_id)
        if (msg.type === "input_audio_buffer.speech_stopped") phaseBSpeechActive = false
        if (phaseADone) {
          phaseBTriggeredAt = Date.now()
          lastSpeechStoppedAt = phaseBTriggeredAt
          console.log(`🗣️ [employer][${leadId || "-"}] ${msg.type === "input_audio_buffer.speech_stopped" ? "speech_stopped" : "committed"} אחרי שלב א' - מפעיל שלב ב'`)
          sendPhaseB(EMPLOYER_PHASE_B_INSTRUCTIONS, msg.type === "input_audio_buffer.speech_stopped" ? "speech_stopped" : "committed")
        }
      }
    }

    // כשהמתקשר מתחיל לדבר - השרת של OpenAI כבר מבטל אוטומטית כל תשובה פעילה בעצמו
    // (ראה תיעוד: "the server will automatically cancel any in-progress model response").
    // לכן לא שולחים response.cancel ידני - זה רק גורם לשגיאת race condition (response_cancel_not_active).
    // כאן רק מנקים את בופר האודיו הממתין ב-Twilio כדי שלא ישמע חפיפה/שאריות.
    // בשלב הפתיחה (מצב מעסיק) לא מנקים - הבוט ממשיך לדבר ו"הלו"/"שלום" של הצד השני לא קוטעים אותו.
    if (msg.type === "input_audio_buffer.speech_started" && streamSid && !openingInProgress) {
      twilioWs.send(JSON.stringify({ event: "clear", streamSid }))
      // מצב מעסיק: הצד השני מדבר אחרי הפתיחה - שעון השקט (וגם דריכתו הממתינה לסוף ניגון) לא רלוונטיים
      // יותר; תור דיבור חדש → מאפסים את מעקב התגובה של רשת הביטחון (התזמון עצמו יקרה ב-committed / תמלול)
      if (mode === "employer") {
        console.log(`🎤 [employer][${leadId || "-"}] הלקוח התחיל לדבר`)
        userSpokeAfterOpening = true
        clearSilenceWatchdog()
        if (openingDone) {
          turnHadResponse = false
          clearForcedReplyTimer()
        }
      }
    }

    // סוף תור הדיבור של הצד השני - נקודת הייחוס למדידת זמן התגובה של הבוט (⚡)
    if (msg.type === "input_audio_buffer.speech_stopped" && mode === "employer" && openingDone) {
      lastSpeechStoppedAt = Date.now()
    }

    // מצב מעסיק: הבופר של תור הדיבור נסגר (VAD) - אם המודל לא יצר תגובה תוך 2.5 שניות, כופים אחת
    // (גיבוי למקרה שהתמלול איטי/לא מגיע)
    if (msg.type === "input_audio_buffer.committed" && mode === "employer" && openingDone) {
      scheduleForcedReply(EMPLOYER_FORCED_REPLY_AFTER_COMMIT_MS, "committed")
    }

    // מעקב אחרי response פעיל - למניעת conversation_already_has_active_response ולביטול רשת הביטחון
    if (msg.type === "response.created") {
      responseActive = true
      turnHadResponse = true
      clearForcedReplyTimer()
      if (mode === "employer" && (openingDone || phaseBTriggeredAt) && lastSpeechStoppedAt) {
        const label = openingDone ? "reply latency" : "phase B latency"
        console.log(`⚡ [employer][${leadId || "-"}] ${label}: ${Date.now() - lastSpeechStoppedAt}ms (since speech_stopped)`)
        replyLatencyFirstAudioSince = lastSpeechStoppedAt
        replyLatencyResponseId = msg.response?.id || null
        lastSpeechStoppedAt = 0
      }
    }
    if (msg.type === "response.done") {
      responseActive = false
    }

    // הצ'אנק האחרון של האודיו של ה-response נשלח ל-Twilio - מסמנים mark כדי לדעת מתי הניגון באמת נגמר בטלפון
    if (
      (msg.type === "response.output_audio.done" || msg.type === "response.audio.done") &&
      mode === "employer" &&
      msg.response_id
    ) {
      sendPlaybackMark(msg.response_id)
    }

    // אימות הגדרת ה-VAD בפועל אחרי כל session.update (מצב מעסיק) - בפרט אחרי שחזור ה-VAD בסוף הפתיחה
    if (msg.type === "session.updated" && mode === "employer") {
      const td = msg.session?.audio?.input?.turn_detection
      console.log(`🎛️ [employer][${leadId || "-"}] session.updated turn_detection: ${JSON.stringify(td ?? null)}`)
    }

    // ברכת הפתיחה של מצב מעסיק הסתיימה - אם שאלת הגיוס נשאלה משחררים את ה-VAD הרגיל ומחכים
    // לתשובה; אם לא (המודל עצר אחרי "מה שלומך?") - כופים המשך מיידי של הפתיחה
    const wasOpeningResponse = msg.type === "response.done" && openingInProgress
    if (wasOpeningResponse) {
      handleOpeningResponseDone(msg.response)
    }
    if (msg.type === "response.done") flushQueuedPhaseB()

    // השאלה החוזרת של שעון השקט הסתיימה - מתחילים לספור שוב מסוף הניגון (רק אם הושלמה ולא נקטעה ע"י דיבור)
    if (msg.type === "response.done" && awaitingReaskDone) {
      awaitingReaskDone = false
      if (!userSpokeAfterOpening && msg.response?.status !== "cancelled") {
        armSilenceWatchdogAfterPlayback(msg.response?.id, "שאלה חוזרת")
      }
    } else if (
      msg.type === "response.done" &&
      !wasOpeningResponse &&
      mode === "employer" &&
      openingDone &&
      !closingSent &&
      !awaitingFinalGoodbye &&
      msg.response?.status === "completed" &&
      !(Array.isArray(msg.response?.output) && msg.response.output.some((o) => o?.type === "function_call")) &&
      EMPLOYER_YESNO_QUESTION_RE.test(lastBotTranscript)
    ) {
      // הבוט ענה לצד השני וסיים שוב בשאלת הכן/לא (למשל "בסדר, תודה! אז - אתם מחפשים עובדים היום?") -
      // עדיין ממתינים לתשובה, לכן שעון השקט נדרך מחדש - אבל רק כשהניגון של השאלה באמת הסתיים (mark).
      // אם הצד השני יתחיל לענות תוך כדי הניגון, speech_started יבטל את הדריכה הממתינה - אין ירי כפול.
      // אחרי שאלת הפרטים / קריאה לכלי / סיום - לא.
      userSpokeAfterOpening = false
      armSilenceWatchdogAfterPlayback(msg.response?.id, "שאלת כן/לא")
    }

    // לוג של מה שהבוט עצמו אמר בקול - עוזר לאבחן מה קרה בפועל בשיחה
    if (msg.type === "response.output_audio_transcript.done" || msg.type === "response.audio_transcript.done") {
      if (mode === "employer") console.log(`🤖 [employer][${leadId || "-"}] אביגדור: ${msg.transcript}`)
      else console.log(`🗣️  bot said: "${msg.transcript}"`)
      if (openingInProgress) openingTranscript += ` ${msg.transcript || ""}`
      lastBotTranscript = msg.transcript || ""
      transcriptLog.push({ who: "אביגדור", text: msg.transcript })
    }

    // לוג של מה שהמערכת "שמעה" - עוזר לאבחן טעויות זיהוי דיבור
    if (msg.type === "conversation.item.input_audio_transcription.completed") {
      if (mode === "employer") {
        // הד של פרומפט התמלול / טקסט קבוע / תמלול ריק (שקט) - לא נאמר באמת, לא נרשם בתמלול שנשמר ב-CRM
        const echoReason = echoedTranscriptReason(msg.transcript)
        if (echoReason) {
          console.log(`🔇 [employer][${leadId || "-"}] תמלול מסונן (${echoReason}): "${String(msg.transcript || "").slice(0, 80)}"`)
          return
        }
        console.log(`🗣️ [employer][${leadId || "-"}] לקוח: ${msg.transcript}`)
        // גיבוי ל-speech_started: תמלול אמיתי של הלקוח אחרי הפתיחה = יש תשובה, שעון השקט מתבטל
        if (openingInProgress) {
          if (preTriggerItemIds.has(msg.item_id) || !phaseBSent) {
            // נאמר לפני/בזמן הפעלת שלב ב' ("הלו", "בסדר") - שלב ב' כבר עונה על זה ("מצוין, תודה!"), לא נענה שוב בנפרד
            console.log(`💬 [employer][${leadId || "-"}] אמירה לפני שלב ב' - נענית ע"י שלב ב' עצמו`)
          } else {
            // נאמר תוך כדי שלב ב' (כולל החלון שבין response.done לסוף הניגון) - נענה מיד כשהפתיחה נשמעה במלואה
            openingInterjection += ` ${msg.transcript || ""}`
          }
        } else {
          userSpokeAfterOpening = true
          clearSilenceWatchdog()
          // רשת ביטחון: אם המודל לא יצר תגובה לתור הזה תוך 900ms - כופים אחת
          scheduleForcedReply(EMPLOYER_FORCED_REPLY_AFTER_TRANSCRIPT_MS, "transcript")
        }
      } else console.log(`🎙️  heard: "${msg.transcript}"`)
      transcriptLog.push({ who: mode === "employer" ? "לקוח" : "מועמד", text: msg.transcript })
    }

    // קריאת פונקציה שהמודל ביקש
    if (msg.type === "response.function_call_arguments.done") {
      let args = {}
      try {
        args = JSON.parse(msg.arguments || "{}")
      } catch {
        args = {}
      }
      console.log(`🔧 tool: ${msg.name}`, args)
      const result = await handleToolCall(msg.name, args, {
        channel: "voice",
        callerNumber,
        leadId,
        companyName,
      })
      sendToOpenAI({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: msg.call_id,
          output: JSON.stringify(result),
        },
      })

      // log_employer_call_outcome - לא סומכים על המודל שכבר אמר משפט סיום לפני קריאת הכלי
      // (לפעמים הוא קורא לכלי ישר בלי לדבר קודם). במקום זה, השרת עצמו כופה כאן את משפט
      // הסיום המדויק (לפי תוצאת interested), ורק אחרי שהאודיו של התגובה הזו מסתיים
      // בפועל (response.done) - מנתקים את השיחה. כך מובטח שתמיד נשמע סיום, בלי "מת" פתאומי.
      if (msg.name === "log_employer_call_outcome") {
        lastCallOutcome = args
        if (closingSent) {
          // המודל קרא לכלי פעם נוספת (או ששעון השקט כבר סגר) - משפט הסיום כבר נשלח; response.create
          // נוסף רק יגרור conversation_already_has_active_response וסיום כפול.
          console.log(`🔁 [employer][${leadId || "-"}] log_employer_call_outcome נקרא שוב - הסיום כבר נשלח, מדלג`)
          return
        }
        sendForcedClosing(args.interested)
      } else {
        sendToOpenAI({ type: "response.create" })
      }
    }

    // התגובה הכפויה שמכילה את משפט הסיום הסופי סיימה להתנגן בפועל - עכשיו, ורק עכשיו, מנתקים.
    // הערה: "response.done" מסמן שהמודל סיים *לייצר* את האודיו, לא בהכרח שטוויליו כבר *ניגן*
    // את כולו בפועל בטלפון - יש פיגור בצנרת השידור. השהייה של 600ms התבררה כקצרה מדי וגרמה
    // לניתוק באמצע המשפט האחרון - הוגדל משמעותית לשוליים בטוחים.
    // התגובה הכפויה שמכילה את משפט הסיום הסופי סיימה להיווצר - מנתקים כשהניגון באמת הסתיים בטלפון:
    // ה-mark של ה-response הזה חוזר מ-Twilio → ניתוק אחרי שנייה (ראה handlePlaybackMark). ה-6 שניות
    // כאן נשארות כגיבוי בלבד למקרה שה-mark לא חוזר (בעבר 600ms אחרי response.done קטע את המשפט האחרון).
    if (msg.type === "response.done" && awaitingFinalGoodbye) {
      awaitingFinalGoodbye = false
      if (msg.response?.id && marksSent.has(msg.response.id) && !marksEchoed.has(msg.response.id)) {
        goodbyeResponseId = msg.response.id
      }
      setTimeout(() => endCallOnce(), 6000)
    }

    if (msg.type === "error") {
      console.error("[openai] error:", msg.error)
    }
  })

  openaiWs.on("close", () => console.log("🤖 OpenAI connection closed"))
  openaiWs.on("error", (e) => console.error("[openai] ws error:", e.message))

  // Twilio → OpenAI
  twilioWs.on("message", (raw) => {
    let data
    try {
      data = JSON.parse(raw.toString())
    } catch {
      return
    }

    switch (data.event) {
      case "start": {
        streamSid = data.start.streamSid
        callSid = data.start.callSid || null
        const params = data.start.customParameters || {}
        callerNumber = params.callerNumber || null
        mode = params.mode === "employer" ? "employer" : "candidate"
        leadId = params.leadId || null
        companyName = params.companyName || null
        console.log(
          `▶️  stream started: ${streamSid} mode: ${mode} caller: ${callerNumber} leadId: ${leadId || "-"}`
        )
        clearTimeout(startFallbackTimer)
        twilioStarted = true
        maybeInitializeSession()

        // מסמן מיד שהליד "נוצר קשר" - עוד לפני שהשיחה הסתיימה - כדי שהניסיון יירשם
        // גם אם השיחה מתנתקת בטרם עת ולפני שהמודל הספיק לקרוא ל-log_employer_call_outcome.
        if (mode === "employer" && leadId) {
          updateClientLead(leadId, { status: "contacted" }).catch(() => {})
        }
        break
      }
      case "media":
        sendToOpenAI({
          type: "input_audio_buffer.append",
          audio: data.media.payload,
        })
        break
      case "mark":
        // Twilio הגיע ל-mark בניגון (או ניקה אותו ב-clear) - סוף אודיו הבוט בפועל
        if (mode === "employer") handlePlaybackMark(data.mark?.name)
        break
      case "stop":
        console.log("⏹️  stream stopped")
        break
    }
  })

  twilioWs.on("close", () => {
    console.log("📞 Twilio disconnected")
    clearTimeout(startFallbackTimer)
    clearTimeout(openingFallbackTimer)
    clearTimeout(openingEndFallbackTimer)
    clearSilenceWatchdog()
    clearForcedReplyTimer()
    clearPhaseBTimers()
    if (openaiWs.readyState === WebSocket.OPEN) openaiWs.close()

    // שליחת סיכום שיחה למגייס/לצוות המכירות אחרי סיום השיחה (לא חוסם את סגירת ה-WS)
    const wasVoicemail = Boolean(callSid) && voicemailCallSids.delete(callSid)
    if (wasVoicemail) {
      console.log(`📼 [employer][${leadId || "-"}] שיחה הסתיימה כתא קולי (AMD) - בלי סיכום/וואטסאפ`)
      return
    }
    if (transcriptLog.length > 0) {
      const isEmployer = mode === "employer"
      const transcriptText = transcriptLog.map((t) => `${t.who}: ${t.text}`).join("\n")

      // מצב מעסיק: התמלול המלא נשמר גם על הליד ב-CRM (הערות), כדי שאפשר יהיה לראות מה נאמר בשיחה.
      if (isEmployer && leadId) {
        const transcriptNote = `תמלול שיחה:\n${transcriptText}`.slice(0, EMPLOYER_TRANSCRIPT_NOTE_MAX_CHARS)
        updateClientLead(leadId, { notesAppend: transcriptNote }).catch(() => {})
      }

      summarizeConversation(transcriptText)
        .then((summary) => {
          if (!summary) return
          const resolvedCompanyName = lastCallOutcome?.company_name || companyName
          const title = isEmployer
            ? `💼 סיכום שיחת מכירות יוצאת למעסיק${resolvedCompanyName ? ` (${resolvedCompanyName})` : ""}${callerNumber ? ` - ${callerNumber}` : ""}`
            : `📞 סיכום שיחת טלפון${callerNumber ? ` מ-${callerNumber}` : ""}`

          // כותרת פרטים מובנית (מי חויג, איזו חברה, תוצאה) - מופיעה תמיד בראש המייל,
          // ולא תלויה במה שהסיכום החופשי של ה-AI בחר להדגיש.
          const detailsBlock = isEmployer
            ? [
                `📞 טלפון שחויג: ${callerNumber || "לא ידוע"}`,
                `🏢 חברה: ${resolvedCompanyName || "לא ידוע"}`,
                lastCallOutcome?.contact_name ? `👤 איש קשר: ${lastCallOutcome.contact_name}` : "",
                lastCallOutcome?.contact_email ? `✉️ מייל שנמסר: ${lastCallOutcome.contact_email}` : "",
                lastCallOutcome?.open_positions_count ? `💼 משרות פתוחות: ${lastCallOutcome.open_positions_count}` : "",
                lastCallOutcome?.recruiting_field ? `🧩 תחום גיוס: ${lastCallOutcome.recruiting_field}` : "",
                lastCallOutcome?.interested ? `🎯 עניין: ${lastCallOutcome.interested}` : "",
              ]
                .filter(Boolean)
                .join("\n")
            : null

          const emailBody = detailsBlock ? `${detailsBlock}\n\n${summary}` : summary

          return Promise.all([
            sendWhatsAppMessage(OWNER_WHATSAPP_TO, `${title}:\n\n${summary}`),
            isEmployer && lastCallOutcome?.interested === "yes"
              ? sendSummaryEmail(callerNumber || "לא ידוע", emailBody, title, transcriptText).catch((err) =>
                  console.error(`📧 שגיאה בשליחת מייל: ${err.message}`)
                )
              : null,
          ])
        })
        .catch((err) => console.error("[voice summary] error:", err))
    }
  })
})

server.listen(PORT, () => {
  console.log(`🚀 Voice bot listening on port ${PORT}`)
})
