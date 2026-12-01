-- מעקב טיפול בלידים + הרצה אוטומטית של מיילים ושיחות (הוספה בלבד, אידמפוטנטי)
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "autoCallEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "emailSentAt" TIMESTAMP(3);
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "followUpAt" TIMESTAMP(3);
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "handled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "handledAt" TIMESTAMP(3);
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "jobType" TEXT;
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "recruitedAt" TIMESTAMP(3);
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "seekingWorkers" BOOLEAN;
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "voiceCallAttemptedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "ClientOutreachSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientOutreachSetting_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "ClientLead_followUpAt_idx" ON "ClientLead"("followUpAt");
CREATE INDEX IF NOT EXISTS "ClientLead_voiceCallAttemptedAt_idx" ON "ClientLead"("voiceCallAttemptedAt");

-- לידים שנוצרו משליחת מייל לפני שנוסף תיעוד המייל: מסמנים שכבר קיבלו מייל, כדי שלא יקבלו שוב
UPDATE "ClientLead"
SET "emailSentAt" = "lastContactedAt"
WHERE "source" = 'email_send' AND "lastContactedAt" IS NOT NULL AND "emailSentAt" IS NULL;
