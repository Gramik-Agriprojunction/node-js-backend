-- DropIndex
DROP INDEX "users_employee_id_idx";

-- CreateTable
CREATE TABLE "facebook_ads" (
    "id" SERIAL NOT NULL,
    "ad_id" TEXT NOT NULL,
    "campaign_id" TEXT,
    "campaign_name" TEXT,
    "lead_gen_form_id" TEXT,
    "message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "facebook_ads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facebook_ads_leads" (
    "id" SERIAL NOT NULL,
    "lead_id" TEXT NOT NULL,
    "ad_id" TEXT,
    "ad_name" TEXT,
    "campaign_id" TEXT,
    "campaign_name" TEXT,
    "field_data" JSONB,
    "full_name" TEXT,
    "phone_number" TEXT,
    "created_time" TIMESTAMP(6),
    "agent_id" INTEGER,
    "is_lead_closed" BOOLEAN NOT NULL DEFAULT false,
    "order_id" INTEGER,
    "tagged_id" INTEGER,
    "assigned_date" TIMESTAMP(6),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "facebook_ads_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facebook_tokens" (
    "id" SERIAL NOT NULL,
    "access_token" TEXT NOT NULL,
    "expires_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "facebook_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ivr_campaigns" (
    "id" SERIAL NOT NULL,
    "leadid" TEXT NOT NULL,
    "campaign_name" TEXT NOT NULL,
    "audio_file" TEXT,
    "state" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ivr_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ivr_marketing_calls" (
    "id" SERIAL NOT NULL,
    "phone" TEXT NOT NULL,
    "dtmf" TEXT,
    "leadid" TEXT,
    "agent_id" INTEGER,
    "call_duration" INTEGER,
    "campaign_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ivr_marketing_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "facebook_ads_ad_id_key" ON "facebook_ads"("ad_id");

-- CreateIndex
CREATE INDEX "facebook_ads_campaign_id_idx" ON "facebook_ads"("campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "facebook_ads_leads_lead_id_key" ON "facebook_ads_leads"("lead_id");

-- CreateIndex
CREATE INDEX "facebook_ads_leads_ad_id_idx" ON "facebook_ads_leads"("ad_id");

-- CreateIndex
CREATE INDEX "facebook_ads_leads_campaign_id_idx" ON "facebook_ads_leads"("campaign_id");

-- CreateIndex
CREATE INDEX "facebook_ads_leads_agent_id_idx" ON "facebook_ads_leads"("agent_id");

-- CreateIndex
CREATE INDEX "facebook_ads_leads_phone_number_idx" ON "facebook_ads_leads"("phone_number");

-- CreateIndex
CREATE INDEX "facebook_ads_leads_created_at_idx" ON "facebook_ads_leads"("created_at");

-- CreateIndex
CREATE INDEX "ivr_campaigns_leadid_idx" ON "ivr_campaigns"("leadid");

-- CreateIndex
CREATE INDEX "ivr_campaigns_created_at_idx" ON "ivr_campaigns"("created_at");

-- CreateIndex
CREATE INDEX "ivr_campaigns_campaign_name_idx" ON "ivr_campaigns"("campaign_name");

-- CreateIndex
CREATE INDEX "ivr_marketing_calls_phone_idx" ON "ivr_marketing_calls"("phone");

-- CreateIndex
CREATE INDEX "ivr_marketing_calls_agent_id_idx" ON "ivr_marketing_calls"("agent_id");

-- CreateIndex
CREATE INDEX "ivr_marketing_calls_created_at_idx" ON "ivr_marketing_calls"("created_at");

-- CreateIndex
CREATE INDEX "ivr_marketing_calls_leadid_idx" ON "ivr_marketing_calls"("leadid");

-- AddForeignKey
ALTER TABLE "facebook_ads_leads" ADD CONSTRAINT "facebook_ads_leads_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "facebook_ads_leads" ADD CONSTRAINT "facebook_ads_leads_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ivr_marketing_calls" ADD CONSTRAINT "ivr_marketing_calls_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
