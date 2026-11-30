-- One organisation per customer, whichever products it uses (Identity ADR-0011, owner decision
-- 30 Nov 2026).
--
-- When an operator adds School to a customer that already has a Munaxa organisation (it uses Docs
-- or Work), the School tenant joins that organisation instead of getting its own. Identity lets the
-- School deployment serve an existing organisation only with an approval this service signs, for
-- that organisation and that product; the deployment collects it with the request it polls.
--
-- Additive: existing requests keep making a new organisation.
ALTER TABLE "tenant_onboarding"
  ADD COLUMN "existing_organisation" BOOLEAN NOT NULL DEFAULT false;
