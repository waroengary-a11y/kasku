CREATE TABLE "PosTransaction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    "transactionNo" TEXT NOT NULL,
    "invoiceId" TEXT,
    "cashierId" TEXT,
    "cashierName" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "transDate" DATETIME NOT NULL,
    "subtotal" DECIMAL NOT NULL DEFAULT 0,
    "discountTotal" DECIMAL NOT NULL DEFAULT 0,
    "commissionAmount" DECIMAL NOT NULL DEFAULT 0,
    "fixedFeeAmount" DECIMAL NOT NULL DEFAULT 0,
    "deliverySubsidy" DECIMAL NOT NULL DEFAULT 0,
    "grandTotal" DECIMAL NOT NULL DEFAULT 0,
    "paymentMethod" TEXT NOT NULL,
    "cashAccountId" TEXT,
    "cashAccountName" TEXT,
    "itemsJson" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PosTransaction_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PosTransaction_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PosTransaction_companyId_transactionNo_key" ON "PosTransaction"("companyId", "transactionNo");
CREATE INDEX "PosTransaction_companyId_transDate_createdAt_idx" ON "PosTransaction"("companyId", "transDate", "createdAt");
CREATE INDEX "PosTransaction_companyId_channelId_transDate_idx" ON "PosTransaction"("companyId", "channelId", "transDate");
CREATE INDEX "PosTransaction_invoiceId_idx" ON "PosTransaction"("invoiceId");
