-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PENDING_APPROVAL', 'COMPLETED', 'REJECTED');

-- CreateEnum
CREATE TYPE "GateRuleType" AS ENUM ('max_spend', 'sku_whitelist', 'single_txn_limit');

-- CreateEnum
CREATE TYPE "GateActionOnFail" AS ENUM ('reject', 'flag_for_review');

-- CreateEnum
CREATE TYPE "AuditActor" AS ENUM ('buyer_agent', 'gate_engine', 'razorpay', 'admin');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('autonomous', 'manual_approval');

-- CreateTable
CREATE TABLE "CatalogItem" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priceInPaise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "category" TEXT NOT NULL,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "stock" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GateRule" (
    "id" TEXT NOT NULL,
    "type" "GateRuleType" NOT NULL,
    "threshold" JSONB NOT NULL,
    "actionOnFail" "GateActionOnFail" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GateRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "catalogItemId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "razorpayOrderId" TEXT,
    "razorpayPaymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentChallengeRecord" (
    "id" TEXT NOT NULL,
    "orderRef" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentChallengeRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLogEntry" (
    "id" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor" "AuditActor" NOT NULL,
    "decision" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "linkedOrderId" TEXT,

    CONSTRAINT "AuditLogEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuyerRunLog" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "budgetStart" INTEGER NOT NULL,
    "budgetRemaining" INTEGER NOT NULL,
    "briefSnapshot" JSONB NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "BuyerRunLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchantSettings" (
    "id" TEXT NOT NULL,
    "paymentMode" "PaymentMode" NOT NULL DEFAULT 'autonomous',
    "maxSpendPerTxn" INTEGER NOT NULL DEFAULT 500000,
    "maxSpendPerRun" INTEGER NOT NULL DEFAULT 2000000,
    "maxTxnPerRun" INTEGER NOT NULL DEFAULT 5,
    "killSwitchActive" BOOLEAN NOT NULL DEFAULT false,
    "consecutiveRejectionLimit" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MerchantSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentChallengeRecord_orderRef_key" ON "PaymentChallengeRecord"("orderRef");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerRunLog_runId_key" ON "BuyerRunLog"("runId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "CatalogItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLogEntry" ADD CONSTRAINT "AuditLogEntry_linkedOrderId_fkey" FOREIGN KEY ("linkedOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
