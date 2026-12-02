-- טייס אוטומטי לפרסום בפייסבוק: הוספה בלבד, ללא מחיקה.
ALTER TABLE "FacebookModuleSettings" ADD COLUMN "autopilotEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "FacebookModuleSettings" ADD COLUMN "autopilotRepublishAfterDays" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "FacebookModuleSettings" ADD COLUMN "autopilotLastRunAt" TIMESTAMP(3);
