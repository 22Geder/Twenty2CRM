-- תור חיוג אוטומטי (בוט קולי) ללידים של מעסיקים - מחייג ליד אחד אחרי השני, שיחה אחת
-- בכל רגע, רק א׳-ה׳ 09:00-15:30 שעון ישראל, עד 50 ביום (ראה client-voice-call-queue.ts).
-- טבלה חדשה בלבד - לא משפיע על נתונים קיימים.
CREATE TABLE "ClientVoiceCallQueueItem" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "targetName" TEXT,
    "phone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "callSid" TEXT,
    "errorReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientVoiceCallQueueItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientVoiceCallQueueItem_status_createdAt_idx" ON "ClientVoiceCallQueueItem"("status", "createdAt");

CREATE INDEX "ClientVoiceCallQueueItem_leadId_idx" ON "ClientVoiceCallQueueItem"("leadId");
