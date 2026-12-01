-- תור שליחה מדורגת לערוץ "וואטסאפ אוטומטי" (מספר אישי מחובר דרך QR, לא Twilio)
CREATE TABLE "ClientOutreachQueueItem" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'whatsapp-web',
    "targetName" TEXT,
    "targetPhone" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "errorReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientOutreachQueueItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientOutreachQueueItem_status_scheduledAt_idx" ON "ClientOutreachQueueItem"("status", "scheduledAt");

-- מצב התחברות WhatsApp Web אוטומטי (creds + signal keys), מאוחסן ב-DB כדי לשרוד דיפלוי
CREATE TABLE "WhatsAppWebAuthState" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WhatsAppWebAuthState_pkey" PRIMARY KEY ("key")
);
