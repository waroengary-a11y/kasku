-- Idempotency key untuk transaksi offline dari APK kasir.
-- HP mengirim clientMutationId unik per transaksi; kiriman ulang
-- dengan ID yang sama ditolak server (tidak membuat transaksi dobel).
ALTER TABLE "PosTransaction" ADD COLUMN "clientMutationId" TEXT;

CREATE UNIQUE INDEX "PosTransaction_companyId_clientMutationId_key" ON "PosTransaction"("companyId", "clientMutationId") WHERE "clientMutationId" IS NOT NULL;
