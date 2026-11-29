-- New school in one action (School walkthrough H-1, 29 Nov 2026).
--
-- An operator asks for a new school once, in the portal: the customer, the school's name and code,
-- its own Munaxa organisation, the principal's address and, optionally, the plan. The School
-- deployment that will serve it picks the request up with its own service credential (it already
-- asks this service for entitlements), creates the school, its Identity organisation and the
-- principal's invitation, and reports back the tenant it made. Only then is the tenant linked and
-- the subscription started, so the tenant identifier is still the product's own, never minted here.
--
-- Nothing new crosses the network: no credential is issued or stored for this, and this service
-- never calls a product. The principal's address is kept only until the school is made.
--
-- Additive. Rows are kept (nothing is deleted).
CREATE TABLE "tenant_onboarding" (
    "id" UUID NOT NULL,
    "product" TEXT NOT NULL,
    "deployment_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    -- The product's code for the tenant (School's school code, its `slug`) and its display name.
    "tenant_slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    -- The customer's own Identity organisation key. Never Munaxa Group's (`munaxa…` is refused).
    "organisation" TEXT NOT NULL,
    -- The first administrator. Cleared when the school is made: the product holds it from then on.
    "admin_email" TEXT,
    "admin_first_name" TEXT,
    "admin_last_name" TEXT,
    -- Optional: the subscription to start once the tenant exists.
    "plan_version_id" UUID,
    "start" TEXT,
    -- `PENDING` (waiting for the deployment), `DONE` or `FAILED` (the reason is a short code).
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failure" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "invitation" TEXT,
    "tenant_link_id" UUID,
    "subscription_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "tenant_onboarding_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tenant_onboarding_status" CHECK ("status" IN ('PENDING', 'DONE', 'FAILED')),
    CONSTRAINT "tenant_onboarding_start" CHECK ("start" IS NULL OR "start" IN ('TRIAL', 'ACTIVE')),
    CONSTRAINT "tenant_onboarding_plan_start" CHECK (("plan_version_id" IS NULL) = ("start" IS NULL)),
    CONSTRAINT "tenant_onboarding_slug" CHECK ("tenant_slug" ~ '^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$'),
    CONSTRAINT "tenant_onboarding_organisation" CHECK (
        "organisation" ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$' AND "organisation" NOT LIKE 'munaxa%'),
    CONSTRAINT "tenant_onboarding_failure_length" CHECK ("failure" IS NULL OR char_length("failure") <= 64),
    CONSTRAINT "tenant_onboarding_invitation_length" CHECK ("invitation" IS NULL OR char_length("invitation") <= 32)
);

-- A school code and an organisation are each asked for once per product.
CREATE UNIQUE INDEX "uq_onboarding_product_slug" ON "tenant_onboarding"("product", "tenant_slug");
CREATE UNIQUE INDEX "uq_onboarding_product_organisation" ON "tenant_onboarding"("product", "organisation");
CREATE INDEX "ix_onboarding_deployment_status" ON "tenant_onboarding"("deployment_id", "status");
CREATE INDEX "ix_onboarding_customer" ON "tenant_onboarding"("customer_id");

ALTER TABLE "tenant_onboarding" ADD CONSTRAINT "tenant_onboarding_deployment_id_fkey"
  FOREIGN KEY ("deployment_id") REFERENCES "product_deployment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_onboarding" ADD CONSTRAINT "tenant_onboarding_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_onboarding" ADD CONSTRAINT "tenant_onboarding_plan_version_id_fkey"
  FOREIGN KEY ("plan_version_id") REFERENCES "plan_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_onboarding" ADD CONSTRAINT "tenant_onboarding_tenant_link_id_fkey"
  FOREIGN KEY ("tenant_link_id") REFERENCES "tenant_link"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
