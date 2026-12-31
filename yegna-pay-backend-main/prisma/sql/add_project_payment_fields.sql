-- Run once on Neon/production after deploying schema changes:
ALTER TABLE "Projects" ADD COLUMN IF NOT EXISTS "receiver_account_number" TEXT;
ALTER TABLE "Projects" ADD COLUMN IF NOT EXISTS "amount_tolerance_plus" INTEGER;
ALTER TABLE "Projects" ADD COLUMN IF NOT EXISTS "amount_tolerance_minus" INTEGER;