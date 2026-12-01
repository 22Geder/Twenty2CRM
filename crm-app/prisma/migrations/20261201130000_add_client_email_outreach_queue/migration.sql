-- תור שליחת מייל מתוזמנת לקמפיין גיוס לקוחות - שולח הודעה כל כמה דקות בתוך שעות
-- עבודה מוגדרות עם מחזורי עבודה/הפסקה (ראה client-email-outreach-queue.ts)
CREATE TABLE "ClientEmailOutreachQueueItem" (
    "id" TEXT NOT NULL,
    "targetName" TEXT,
    "targetEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "errorReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientEmailOutreachQueueItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientEmailOutreachQueueItem_status_scheduledAt_idx" ON "ClientEmailOutreachQueueItem"("status", "scheduledAt");
