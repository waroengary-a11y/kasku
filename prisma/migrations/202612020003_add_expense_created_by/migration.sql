-- Catat pembuat biaya (dipakai filter ?mine=true di APK, menu Biaya).
ALTER TABLE "Expense" ADD COLUMN "createdById" TEXT;
CREATE INDEX IF NOT EXISTS "Expense_companyId_createdById_idx" ON "Expense"("companyId", "createdById");
