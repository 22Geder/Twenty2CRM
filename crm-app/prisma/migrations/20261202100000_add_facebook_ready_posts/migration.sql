-- לוח פרסום לפי מעסיק/משרה: פוסטים שנוצרים אוטומטית ממשרות פעילות (additive only)
ALTER TABLE "FacebookPost" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "FacebookPost" ADD COLUMN "positionId" TEXT;
ALTER TABLE "FacebookPost" ADD COLUMN "targetCity" TEXT;
ALTER TABLE "FacebookPost" ADD COLUMN "suggestedGroupIds" TEXT;
CREATE INDEX "FacebookPost_positionId_idx" ON "FacebookPost"("positionId");
