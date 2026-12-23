// Cron scheduler for reminders
// This runs automatically when the server starts

import cron from 'node-cron';

let cronJobsInitialized = false;

export async function register() {
  // Only run on server side and in production
  if (process.env.NEXT_RUNTIME === 'nodejs' && !cronJobsInitialized) {
    cronJobsInitialized = true;
    
    // Load runtime env vars from JSON file (written by start-with-retry.js)
    // Dynamic imports avoid Turbopack ECMAScript module errors for Node.js built-ins
    try {
      const { readFileSync, existsSync } = await import('fs');
      const { join } = await import('path');
      const envPath = join(process.cwd(), 'runtime-env.json');
      if (existsSync(envPath)) {
        const config = JSON.parse(readFileSync(envPath, 'utf-8'));
        for (const [key, value] of Object.entries(config)) {
          if (!process.env[key] && typeof value === 'string') {
            process.env[key] = value;
            console.log(`📝 Injected env var: ${key} = ${value.substring(0, 6)}...`);
          }
        }
      }
    } catch (err) {
      console.error('⚠️ Failed to load runtime-env.json:', err);
    }
    
    console.log('🕐 Starting cron scheduler for reminders...');
    
    const port = process.env['PORT'] || '3000';
    const baseUrl = `http://127.0.0.1:${port}`;
    
    // 📅 ראיונות - כל יום ב-7:00 בבוקר (שעון ישראל זה 5:00 UTC)
    cron.schedule('0 5 * * *', async () => {
      console.log('🔔 Running morning interview reminders...');
      try {
        const response = await fetch(`${baseUrl}/api/interview-reminders?type=interviews`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        });
        const result = await response.json();
        console.log('✅ Interview reminders sent:', result.message);
      } catch (error) {
        console.error('❌ Failed to send interview reminders:', error);
      }
    }, {
      timezone: 'Asia/Jerusalem'
    });

    // 📊 סיכום מועמדים מסונכרן - בשעות 09:00, 12:00 ו-15:00 שעון ישראל
    cron.schedule('0 9,12,15 * * *', async () => {
      console.log('📊 Running synchronized candidate status digest (09:00 / 12:00 / 15:00)...');
      try {
        const response = await fetch(`${baseUrl}/api/interview-reminders?type=status-digest`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        });
        const result = await response.json();
        console.log('✅ Synchronized candidate summary completed:', result.statusDigest);
      } catch (error) {
        console.error('❌ Failed to send candidate status digest:', error);
      }
    }, {
      timezone: 'Asia/Jerusalem'
    });

    // ⏰ בדיקה שבועית - כל יום שני ב-9:00 (מועמדים שבתהליך 7+ ימים)
    cron.schedule('0 7 * * 1', async () => {
      console.log('⏰ Running weekly process check...');
      try {
        const response = await fetch(`${baseUrl}/api/interview-reminders?type=weekly-process`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        });
        const result = await response.json();
        console.log('✅ Weekly process check sent:', result.message);
      } catch (error) {
        console.error('❌ Failed to send weekly process check:', error);
      }
    }, {
      timezone: 'Asia/Jerusalem'
    });

    // 📣 תור "גיוס לקוחות חדשים" (וואטסאפ אוטומטי) - כל 5 דקות, שולח יעדים שהגיע זמנם
    cron.schedule('*/5 * * * *', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/whatsapp-web-queue`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {}),
          },
        });
        const result = await response.json();
        if (result.processed) {
          console.log(`📣 WhatsApp outreach queue: ${result.sent} sent, ${result.failed} failed`);
        }
      } catch (error) {
        console.error('❌ Failed to process WhatsApp outreach queue:', error);
      }
    });

    // 📧 תור קמפיין מייל מתוזמן (גיוס לקוחות) - כל דקה, שולח מיילים שהגיע זמנם
    // (שעות עבודה 8:00-19:00, מחזורי עבודה/הפסקה - ראה client-email-outreach-queue.ts)
    cron.schedule('*/1 * * * *', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/email-outreach-queue`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {}),
          },
        });
        const result = await response.json();
        if (result.processed) {
          console.log(`📧 Email outreach queue: ${result.sent} sent, ${result.failed} failed, ${result.skipped} skipped`);
        }
      } catch (error) {
        console.error('❌ Failed to process email outreach queue:', error);
      }
    });

    // 📞 תור חיוג אוטומטי ללידים (גיוס לקוחות) - כל דקה, מחייג לליד הבא אם מותר
    // (א'-ה', 12:00-19:00, רציף עד 420 ביום + ניסיון חוזר אחד לאין מענה - ראה client-lead-calls.ts)
    cron.schedule('*/1 * * * *', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/call-outreach-queue`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {}),
          },
        });
        const result = await response.json();
        if (result.processed) {
          console.log(`📞 Call outreach queue: ${result.called} called, ${result.failed} failed`);
        }
      } catch (error) {
        console.error('❌ Failed to process call outreach queue:', error);
      }
    });

    // 📊 דוח התקדמות גיוס לקוחות למייל - 09:00, 12:00 ו-15:00 שעון ישראל (בימי פעילות א'-ה')
    cron.schedule('0 9,12,15 * * *', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/client-outreach-report`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {}),
          },
        });
        const result = await response.json();
        console.log(`📊 Client outreach report: ${result.status || result.error}`);
      } catch (error) {
        console.error('❌ Failed to send client outreach report:', error);
      }
    }, {
      timezone: 'Asia/Jerusalem'
    });

    // 📬 סריקת תשובות נכנסות מלידים בתיבת office@hr22group.com - כל 5 דקות
    cron.schedule('*/5 * * * *', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/client-outreach-replies`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {}),
          },
        });
        const result = await response.json();
        if (result.updated) {
          console.log(`📬 Client outreach replies: ${result.updated} lead replies processed`);
        }
      } catch (error) {
        console.error('❌ Failed to scan client outreach replies:', error);
      }
    });

    // 📮 דוח פרסום יומי בקבוצות פייסבוק לאבירן - כל ערב ב-21:05 שעון ישראל
    cron.schedule('5 21 * * *', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/facebook-daily-report`, {
          method: 'GET',
          headers: process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {},
        });
        const result = await response.json();
        console.log(`📮 Facebook daily report: ${result.sent ?? 0} sent`);
      } catch (error) {
        console.error('❌ Failed to send Facebook daily report:', error);
      }
    }, {
      timezone: 'Asia/Jerusalem'
    });

    // 🌅 סנכרון בוקר קבוע (משרות ↔ קבוצות פייסבוק) - كل בוקר ב-07:30 שעון ישראל (א'-ה')
    cron.schedule('30 7 * * 0-4', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/facebook-morning-sync`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {}),
          },
        });
        const result = await response.json();
        if (result.syncedCount !== undefined) {
          console.log(`🌅 Facebook morning sync: ${result.syncedCount} groups, ${result.positionsSynced?.readyWithGroups ?? 0} positions ready`);
        } else if (result.error && !result.skipped) {
          console.error(`❌ Facebook morning sync failed: ${result.error}`);
        }
      } catch (error) {
        console.error('❌ Failed to run Facebook morning sync cron:', error);
      }
    }, {
      timezone: 'Asia/Jerusalem'
    });

    // 📘 פרסום אוטומטי בקבוצות פייסבוק - כל 10 דקות, ריצה אחת מטפלת ב-schedule אחד שהגיע זמנו
    // (עד 15 קבוצות לריצה, עד 120 פוסטים ביום, השהיה אנושית בין קבוצות - ראה api/cron/facebook-publish)
    // 📘 פרסום בקבוצות פייסבוק - כל 10 דקות; הקרון עצמו אוכף את הכללים (07:00-21:00, מרווח 45-120 דק', עד 12 ביום)
    cron.schedule('*/10 * * * *', async () => {
      try {
        const response = await fetch(`${baseUrl}/api/cron/facebook-publish`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.CRON_SECRET ? { 'X-Cron-Secret': process.env.CRON_SECRET } : {}),
          },
        });
        const result = await response.json();
        if (result.scheduleId) {
          console.log(`📘 Facebook publish: ${result.successCount} published, ${result.remainingGroups ?? 0} remaining${result.blocked ? ' (BLOCKED - paused)' : ''}`);
        } else if (result.error) {
          console.error(`❌ Facebook publish cron rejected: ${result.error}`);
        }
      } catch (error) {
        console.error('❌ Failed to run Facebook publish cron:', error);
      }
    });

    console.log('✅ Cron jobs scheduled:');
    console.log('   📅 Interview reminders: Every day at 7:00 AM (Israel time)');
    console.log('   🌅 Facebook morning sync (groups + positions): Sun-Thu at 7:30 AM (Israel time)');
    console.log('   📊 Synchronized candidate digest: Every day at 09:00, 12:00, 15:00 (Israel time)');
    console.log('   ⏰ Weekly process check: Every Monday at 9:00 AM (Israel time)');
    console.log('   📣 WhatsApp outreach queue: Every 5 minutes');
    console.log('   📧 Email outreach queue: Every minute (8:00-19:00 work/break schedule)');
    console.log('   📘 Facebook group publish: one post per run, random 45-120 min gaps, max 12/day, 07:00-21:00, no Shabbat/holidays');
  }
}
