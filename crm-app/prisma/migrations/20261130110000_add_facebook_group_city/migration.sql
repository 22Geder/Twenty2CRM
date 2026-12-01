-- התאמת משרה-לעיר: תג עיר על קבוצת פייסבוק (מזוהה אוטומטית משם הקבוצה, ניתן לתיקון ידני)
ALTER TABLE "FacebookGroup" ADD COLUMN "city" TEXT;

CREATE INDEX "FacebookGroup_city_idx" ON "FacebookGroup"("city");
