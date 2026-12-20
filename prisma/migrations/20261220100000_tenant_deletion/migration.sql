-- Customer data after cancelling (owner decision 20 Dec 2026; terms of use section 3; report
-- 2026-12-20-data-after-cancelling in munaxa-platform).
--
-- When a cloud app's subscription is cancelled and no new one follows, the customer has 90 days in
-- which it can only sign in to export. Then the app's deployment deletes that customer's data. This
-- table is the schedule: one row per cloud tenant, made when its subscription is cancelled.
--
--   SCHEDULED  waiting for `due_at`; reminder emails 30 and 7 days before it.
--   STOPPED    a new subscription came before `due_at`: nothing is deleted. A later cancellation
--              schedules it again, with a new date.
--   DELETING   handed to the deployment (`products/:product/deletions`); the tenant can no longer
--              be sold a subscription.
--   DONE       the deployment reported the tenant's data deleted.
--
-- Nothing is handed out until the customer was told: the 7-day reminder was sent (`reminded_7_at`),
-- or an operator recorded telling them another way (`told_at`; review M-3). A delete-now waits 48
-- hours and can be undone in that time (`previous_due_at`; review M-4). `organisation_result` is
-- what Identity did with the customer's sign-in organisation, as the deployment reported it.
--
-- `hold` keeps a tenant's data past `due_at` while the law requires it or a legal claim is open;
-- nothing is handed out while it is set. Own-server tenants never get a row: their data is theirs.
--
-- Additive only. Like every commercial record here, rows are never deleted (infra/sql/grants.sql).
CREATE TABLE "tenant_deletion" (
  "id"               UUID         NOT NULL,
  "tenant_link_id"   UUID         NOT NULL,
  "customer_id"      UUID         NOT NULL,
  "product"          TEXT         NOT NULL,
  "deployment_id"    UUID         NOT NULL,
  "tenant_ref"       TEXT         NOT NULL,
  "cancelled_at"     TIMESTAMPTZ(6) NOT NULL,
  "due_at"           TIMESTAMPTZ(6) NOT NULL,
  "status"           TEXT         NOT NULL DEFAULT 'SCHEDULED',
  "hold"             BOOLEAN      NOT NULL DEFAULT false,
  "hold_reason"      TEXT,
  "reminded_30_at"   TIMESTAMPTZ(6),
  "reminded_7_at"    TIMESTAMPTZ(6),
  "reminder_failure" TEXT,
  "early_reason"     TEXT,
  "previous_due_at"  TIMESTAMPTZ(6),
  "told_at"          TIMESTAMPTZ(6),
  "told_by"          TEXT,
  "told_how"         TEXT,
  "organisation_result" TEXT,
  "handed_at"        TIMESTAMPTZ(6),
  "completed_at"     TIMESTAMPTZ(6),
  "failure"          TEXT,
  "attempts"         INTEGER      NOT NULL DEFAULT 0,
  "version"          INTEGER      NOT NULL DEFAULT 1,
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by"       TEXT         NOT NULL,
  "updated_at"       TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "tenant_deletion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ck_tenant_deletion_status"
    CHECK ("status" IN ('SCHEDULED', 'STOPPED', 'DELETING', 'DONE')),
  CONSTRAINT "ck_tenant_deletion_hold_reason"
    CHECK (NOT "hold" OR "hold_reason" IS NOT NULL),
  CONSTRAINT "ck_tenant_deletion_told"
    CHECK (("told_at" IS NULL) = ("told_by" IS NULL) AND ("told_at" IS NULL) = ("told_how" IS NULL)),
  CONSTRAINT "ck_tenant_deletion_organisation"
    CHECK ("organisation_result" IS NULL
           OR "organisation_result" IN ('erased', 'closed', 'left', 'gone', 'none', 'not-ours')),
  CONSTRAINT "ck_tenant_deletion_completed"
    CHECK (("status" = 'DONE') = ("completed_at" IS NOT NULL)),
  CONSTRAINT "fk_tenant_deletion_tenant"
    FOREIGN KEY ("tenant_link_id") REFERENCES "tenant_link" ("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_tenant_deletion_customer"
    FOREIGN KEY ("customer_id") REFERENCES "customer" ("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_tenant_deletion_deployment"
    FOREIGN KEY ("deployment_id") REFERENCES "product_deployment" ("id") ON DELETE RESTRICT
);

-- One schedule per tenant: a cancellation after a STOPPED one reuses the row.
CREATE UNIQUE INDEX "uq_tenant_deletion_tenant" ON "tenant_deletion" ("tenant_link_id");
CREATE INDEX "ix_tenant_deletion_due" ON "tenant_deletion" ("deployment_id", "status", "due_at");
CREATE INDEX "ix_tenant_deletion_customer" ON "tenant_deletion" ("customer_id");
