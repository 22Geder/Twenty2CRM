-- תוצאת חיוג מפורשת לליד (answered / no_answer / busy / failed) - הוספה בלבד, אידמפוטנטי
ALTER TABLE "ClientLead" ADD COLUMN IF NOT EXISTS "voiceCallResult" TEXT;
