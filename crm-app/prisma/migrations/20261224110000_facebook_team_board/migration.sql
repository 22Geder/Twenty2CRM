-- CreateTable
CREATE TABLE "FacebookTeamTask" (
    "id" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "slotAt" TIMESTAMP(3) NOT NULL,
    "workerId" TEXT NOT NULL,
    "groupKey" TEXT NOT NULL,
    "groupName" TEXT NOT NULL,
    "groupUrl" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "positionTitle" TEXT NOT NULL,
    "city" TEXT,
    "content" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "imageTemplate" TEXT,
    "contactType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "publishedAt" TIMESTAMP(3),
    "postUrl" TEXT,
    "comments" INTEGER,
    "inquiries" INTEGER,
    "suitable" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacebookTeamTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FacebookTeamTask_day_workerId_idx" ON "FacebookTeamTask"("day", "workerId");

-- CreateIndex
CREATE INDEX "FacebookTeamTask_slotAt_idx" ON "FacebookTeamTask"("slotAt");

-- פרסום ידני בלבד (אישור הלקוח 24.12.2026): מכבים את הפרסום האוטומטי ומשהים תזמונים ממתינים. לא נמחק כלום.
UPDATE "FacebookModuleSettings" SET "active" = false, "autopilotEnabled" = false;
UPDATE "FacebookSchedule" SET "active" = false, "status" = 'PAUSED', "blockedReason" = 'MANUAL_MODE'
WHERE "active" = true AND "status" IN ('PENDING', 'RUNNING');
