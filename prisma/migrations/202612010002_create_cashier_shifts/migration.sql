CREATE TABLE "CashierShift" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "cashierName" TEXT NOT NULL,
    "cashAccountId" TEXT NOT NULL,
    "cashAccountName" TEXT NOT NULL,
    "registerLockKey" TEXT,
    "openingCash" DECIMAL NOT NULL DEFAULT 0,
    "expectedCash" DECIMAL,
    "closingCash" DECIMAL,
    "cashDifference" DECIMAL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME,
    "closedById" TEXT,
    "closedByName" TEXT,
    "checkoutLeaseId" TEXT,
    "checkoutLeaseUntil" DATETIME,
    "closingToken" TEXT,
    "closingLeaseUntil" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashierShift_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CashierShift_registerLockKey_key" ON "CashierShift"("registerLockKey");
CREATE INDEX "CashierShift_companyId_status_openedAt_idx" ON "CashierShift"("companyId", "status", "openedAt");
CREATE INDEX "CashierShift_cashierId_openedAt_idx" ON "CashierShift"("cashierId", "openedAt");

ALTER TABLE "PosTransaction"
ADD COLUMN "shiftId" TEXT REFERENCES "CashierShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "PosTransaction_shiftId_channelId_paymentMethod_idx"
ON "PosTransaction"("shiftId", "channelId", "paymentMethod");
