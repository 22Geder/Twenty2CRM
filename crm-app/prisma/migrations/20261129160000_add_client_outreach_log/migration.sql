-- לוג פניות גיוס לקוחות חדשים (חברות משאבי אנוש) - וואטסאפ ומייל
CREATE TABLE "ClientOutreachLog" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "targetName" TEXT,
    "targetValue" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorReason" TEXT,
    "messageSnapshot" TEXT,
    "testMode" BOOLEAN NOT NULL DEFAULT false,
    "sentByUserId" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientOutreachLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientOutreachLog_channel_idx" ON "ClientOutreachLog"("channel");
CREATE INDEX "ClientOutreachLog_sentAt_idx" ON "ClientOutreachLog"("sentAt");
