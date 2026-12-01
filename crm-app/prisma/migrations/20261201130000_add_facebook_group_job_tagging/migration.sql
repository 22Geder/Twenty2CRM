-- תיוג "קבוצת דרושים" אוטומטי + דגל "עיר הוגדרה ידנית" - כדי שסנכרון הבא יוכל לתקן תיוגי עיר אוטומטיים
-- שגויים (למשל באג קודם שתייג קבוצות ל"עיר" בת אות בודדת) בלי לדרוס תיקון ידני אמיתי של מגייס.
ALTER TABLE "FacebookGroup" ADD COLUMN "cityManuallySet" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "FacebookGroup" ADD COLUMN "isJobRelated" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "FacebookGroup_isJobRelated_idx" ON "FacebookGroup"("isJobRelated");
