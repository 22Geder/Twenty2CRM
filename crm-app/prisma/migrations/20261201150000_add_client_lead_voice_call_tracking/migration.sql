-- מעקב שיחות בוט קולי יזומות ל-ClientLead (מעסיקים) - מסך מעקב "מי אמר כן וחזרנו אליו",
-- מוצג לאדמינים בלבד ב-CRM. כל השדות nullable/עם ברירת מחדל - תוספת בלבד, לא משפיע על נתונים קיימים.
ALTER TABLE "ClientLead" ADD COLUMN "voiceCallInterested" BOOLEAN;
ALTER TABLE "ClientLead" ADD COLUMN "voiceCallAt" TIMESTAMP(3);
ALTER TABLE "ClientLead" ADD COLUMN "voiceCallFollowedUp" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClientLead" ADD COLUMN "voiceCallFollowedUpAt" TIMESTAMP(3);

CREATE INDEX "ClientLead_voiceCallInterested_idx" ON "ClientLead"("voiceCallInterested");
