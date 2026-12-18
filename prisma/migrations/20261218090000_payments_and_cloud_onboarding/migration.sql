-- Control redesign (owner, 17 Dec 2026): monthly payments recorded by hand, and Docs and Work made
-- by their deployments the way School is.
--
-- Payments. Control is not connected to a payment portal: an operator records each payment with
-- "Payment received", which moves `paid_until` on by a month. A monthly subscription whose
-- `paid_until` has passed is listed as late; pausing it is the operator's decision (SUSPEND), never
-- automatic. `payment_schedule` is null for subscriptions made before this, and for terms paid
-- outside these two ways.
--
-- Cloud onboarding. Docs and Work now take "new tenant" requests too. When one customer asks for
-- several cloud apps at once they share one organisation (Identity ADR-0011): the first request
-- makes it and the others wait for it (`after_onboarding_id`) before their deployments see them.
--
-- Additive only: every existing row keeps its meaning.
ALTER TABLE "subscription"
  ADD COLUMN "payment_schedule" TEXT,
  ADD COLUMN "paid_until" TIMESTAMPTZ(6),
  ADD CONSTRAINT "ck_subscription_payment_schedule"
    CHECK ("payment_schedule" IS NULL OR "payment_schedule" IN ('MONTHLY', 'UPFRONT')),
  ADD CONSTRAINT "ck_subscription_paid_until"
    CHECK ("payment_schedule" = 'MONTHLY' OR "paid_until" IS NULL);

CREATE INDEX "ix_subscription_paid_until" ON "subscription" ("paid_until")
  WHERE "payment_schedule" = 'MONTHLY';

ALTER TABLE "tenant_onboarding"
  ADD COLUMN "payment_schedule" TEXT,
  ADD COLUMN "after_onboarding_id" UUID,
  ADD COLUMN "contract_months" INTEGER,
  ADD CONSTRAINT "ck_onboarding_contract_months"
    CHECK ("contract_months" IS NULL OR "contract_months" BETWEEN 1 AND 60),
  ADD CONSTRAINT "ck_onboarding_payment_schedule"
    CHECK ("payment_schedule" IS NULL OR "payment_schedule" IN ('MONTHLY', 'UPFRONT')),
  ADD CONSTRAINT "fk_onboarding_after"
    FOREIGN KEY ("after_onboarding_id") REFERENCES "tenant_onboarding" ("id") ON DELETE RESTRICT;
