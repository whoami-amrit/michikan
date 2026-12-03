ALTER TABLE "User"
ADD COLUMN "dodoCustomerId" TEXT,
ADD COLUMN "dodoSubscriptionId" TEXT,
ADD COLUMN "dodoSubscriptionStatus" TEXT,
ADD COLUMN "cancelAtNextBillingDate" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "User_dodoCustomerId_key" ON "User"("dodoCustomerId");

CREATE UNIQUE INDEX "User_dodoSubscriptionId_key" ON "User"("dodoSubscriptionId");

CREATE TABLE "BillingWebhookEvent" (
    "id" SERIAL NOT NULL,
    "webhookId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BillingWebhookEvent_webhookId_key" ON "BillingWebhookEvent"("webhookId");

ALTER TABLE "public"."BillingWebhookEvent" ENABLE ROW LEVEL SECURITY;
