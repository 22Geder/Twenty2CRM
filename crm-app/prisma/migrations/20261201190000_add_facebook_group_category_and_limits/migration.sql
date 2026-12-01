-- תחום עיסוק מזוהה אוטומטית משם הקבוצה (SALES/DRIVERS/LOGISTICS/.../GENERAL) - מחושב מחדש בכל סנכרון (facebook-group-category.ts).
ALTER TABLE "FacebookGroup" ADD COLUMN "category" TEXT;
CREATE INDEX "FacebookGroup_category_idx" ON "FacebookGroup"("category");

-- תקרת פרסום יומית חדשה לפי דרישת הלקוח: 120 ביום (הייתה 45). ערך ברירת מחדל + עדכון השורה הקיימת אם עדיין בברירת המחדל הישנה.
ALTER TABLE "FacebookModuleSettings" ALTER COLUMN "dailyPublishLimit" SET DEFAULT 120;
UPDATE "FacebookModuleSettings" SET "dailyPublishLimit" = 120 WHERE "dailyPublishLimit" = 45;
