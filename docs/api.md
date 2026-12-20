# Munaxa Control — API reference

Base path `/api/v1` for everything except the probes. JSON in and out. Every response carries an
`x-request-id` (the caller's, when it sent a well-formed one, otherwise a new one), and every log
line for that request carries it too.

## Conventions

**Errors** are RFC 7807 problem documents, `application/problem+json`:

```json
{
  "type": "about:blank",
  "title": "CONFLICT",
  "status": 409,
  "code": "INVALID_TRANSITION",
  "detail": "A SUSPENDED subscription cannot RENEW.",
  "issues": ["…"]
}
```

`code` is stable and is what a client branches on; `detail` is for people. A `5xx` never carries a
detail — the cause is in the log under the request id.

| Code                          | Status | Meaning                                                                             |
| ----------------------------- | ------ | ----------------------------------------------------------------------------------- |
| `VALIDATION_FAILED`           | 422    | The body, query or path failed its schema; `issues` lists each failure              |
| `NOT_FOUND`                   | 404    | No such record — or one this caller may not know exists                             |
| `DUPLICATE`                   | 409    | A unique key is taken (a plan code, a tenant already linked, a deployment name)     |
| `RULE_VIOLATED`               | 409    | A database rule refused the change (a check constraint, the plan-version trigger)   |
| `VERSION_CONFLICT`            | 409    | `expectedVersion` is stale: someone else changed the record. Read it again          |
| `INVALID_TRANSITION`          | 409    | The lifecycle (or a plan version's state) does not allow that move from here        |
| `SUBSCRIPTION_EXISTS`         | 409    | The tenant already has a subscription that is not cancelled                         |
| `PLAN_VERSION_NOT_PUBLISHED`  | 409    | Only a published version can be sold or moved to                                    |
| `PLAN_VERSION_FROZEN`         | 409    | Published and retired terms never change; draft a new version                       |
| `CUSTOMER_CLOSED`             | 409    | A closed customer takes no new tenants or subscriptions                             |
| `NO_CHANGE`                   | 409    | The request would change nothing (the same plan version, say)                       |
| `SUBSCRIPTION_NOT_LICENSABLE` | 409    | Licences are for on-premises tenants on a live subscription                         |
| `SUBSCRIPTION_HAS_NO_END`     | 409    | A licence needs an end; give the subscription or the licence one                    |
| `INSTALLATION_NOT_ACTIVE`     | 409    | The installation was replaced, or belongs to another tenant                         |
| `INSTALLATION_TAKEN`          | 409    | That installation reference is registered to another tenant                         |
| `LICENCE_REVOKED`             | 409    | The licence is already revoked                                                      |
| `INVALID_IDEMPOTENCY_KEY`     | 400    | `Idempotency-Key` must be 8–128 URL-safe characters                                 |
| `IDEMPOTENCY_KEY_REUSED`      | 409    | The key was used for a different request                                            |
| `REQUEST_IN_PROGRESS`         | 409    | The first request with this key has not answered yet — retry shortly                |
| `SECRET_NOT_REPLAYED`         | 409    | The request under this key succeeded, but its answer held a secret that is not kept |
| `RATE_LIMITED`                | 429    | Too many requests from this client this minute; see `Retry-After` (ADR-0007)        |
| `TOO_MANY_FAILED_ATTEMPTS`    | 429    | Too many refused credentials from this address this minute (ADR-0007)               |
| `UNAUTHORIZED`                | 401    | No token or credential, or one that does not verify                                 |
| `FORBIDDEN`                   | 403    | Authenticated, but without the permission this route declares                       |

**Idempotency.** Every mutating request may carry `Idempotency-Key`. The key is _claimed before the
request runs_, atomically: a duplicate while the first runs gets `409 REQUEST_IN_PROGRESS`; once the
first has answered, the same key and body replays that answer with `Idempotent-Replay: true`; the
same key with a different body is `409 IDEMPOTENCY_KEY_REUSED`. A request whose action fails
releases its key; one whose action succeeded never does. Keys are scoped per caller and kept for
`IDEMPOTENCY_RETENTION_HOURS` and then deleted by the sweep. The portal sends one with every form.
An answer that holds a secret (issuing a service credential) is never stored: its record keeps only
that the request succeeded and the new credential's `id`, and a retry under the same key is
`409 SECRET_NOT_REPLAYED` with that `id` in `details`. A caller that lost the secret revokes that
credential and issues another.

**Optimistic concurrency.** Customers and subscriptions carry `version`; changes send
`expectedVersion` and get `409 VERSION_CONFLICT` when it is stale. Nothing is ever overwritten
blind.

**Paging.** The customer list takes `limit` (1–200, default 50) and `offset` and answers
`{ "items": [...], "total", "limit", "offset" }`; the subscription and tenant lists take the same
parameters and answer an array, as do the deployment and plan lists (whole, filtered by `product`).
The audit list pages by `before` (an audit id) instead.

**Money.** Prices are integer minor units (`priceMinor: 9900` with `currency: "JOD"` is 99.00 JOD).
They are informational: nothing in this service charges anybody.

## Authentication

Three audiences, and a route belongs to exactly one. A route that declares none is refused.

| Audience  | Credential                                             | Checked                                                                                                                                                                                                |
| --------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public    | none                                                   | `/health/*`, `/api/v1/licensing/public-keys` only                                                                                                                                                      |
| Operators | `Authorization: Bearer <Munaxa Identity access token>` | ES256 signature with Identity's **public** key, `iss`, `aud`, expiry; `tid` must be `OPERATOR_ORGANISATION_ID`; `mfa` when `OPERATOR_REQUIRE_MFA`; then the route's `control:` permission from `perms` |
| Products  | `Authorization: Bearer mxc_<credentialId>_<secret>`    | The credential's SHA-256 against the stored hash, in constant time; not revoked; and the path's `{product}` must be the credential's deployment's product                                              |

Operator permissions (seeded into Identity from `artifacts/control-permissions.json`):

| Permission                                                   | Grants                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `control:customers:read` / `control:customers:write`         | Customers and their tenant links                                         |
| `control:catalogue:read` / `control:catalogue:write`         | Deployments, plans and plan versions                                     |
| `control:credentials:manage`                                 | Issuing and revoking product service credentials                         |
| `control:subscriptions:read` / `control:subscriptions:write` | Subscriptions, lifecycle, plan changes, overrides; dashboard and reports |
| `control:licences:issue`                                     | Installations, licences, activations, revocations, downloads             |
| `control:usage:read`                                         | Reported usage                                                           |
| `control:audit:read`                                         | The audit trail                                                          |

## Public

| Route                               | Answer                                                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live`                  | `200 {"status":"ok"}` while the process runs                                                                                                                           |
| `GET /health/ready`                 | `200` when the database answers, `503` otherwise                                                                                                                       |
| `GET /api/v1/licensing/public-keys` | `{ "keys": [{ "kid", "algorithm", "publicKey", "current" }] }` — the current and previous licence-signing **public** keys, for an installation's `LICENSE_PUBLIC_KEYS` |

## Products

### `GET /products/{product}/tenants/{tenantId}/entitlements`

`{product}` is `school`, `work` or `docs`; `{tenantId}` is the product's own tenant identifier.

- `200` with an `EntitlementSnapshot` (`@munaxa/licensing`, `schemaVersion: 1`): customer,
  tenant, product, deployment, subscription id, plan code and version, `status` (after term dates),
  `trialEndsAt`, `expiresAt`, `graceUntil`, `features` (plan plus overrides, sorted), `limits`
  (`null` = unlimited; a key not listed is 0) and `resolvedAt`. A **cancelled** tenant gets its
  `CANCELLED` snapshot, which the contract maps to export-only — never a 404, because a product
  reads a 404 as "nothing at all" and a customer keeps access to its own records.
- `404` when there is no subscription for this tenant **reachable with this credential**: a tenant
  linked to another deployment, or to another product, reads exactly like one that does not exist.
- `Cache-Control: private, max-age=ENTITLEMENT_CACHE_SECONDS` and a strong `ETag`; send
  `If-None-Match` to get `304`.
- Optional request header `Munaxa-Tenant-Label`: the product's own name for the tenant (Docs sends
  the organisation's slug). Used only when the tenant is linked to **no** customer: the question is
  then recorded as a _tenant sighting_ (deployment, identifier, label, first and last seen) so an
  operator can pick the tenant from a list when linking it. The answer is the same `404` either way,
  and recording is not awaited, so it cannot change or delay it. Control characters are stripped and
  the label is cut to 100 characters; it is shown as text and decides nothing. At most 200 unlinked
  sightings are kept per deployment, so a leaked credential cannot grow the list without bound.

### `POST /products/{product}/usage`

```json
{
  "reports": [
    {
      "tenantId": "…",
      "metric": "users",
      "value": 42,
      "measuredAt": "2026-10-26T14:00:00.000Z",
      "installationId": "optional"
    }
  ]
}
```

1–500 points. Each is a **level** at an instant, idempotent on (tenant, metric, measuredAt).
Answers `200 { "accepted", "duplicates", "rejected" }`. A point for a tenant outside the credential's
deployment is counted as rejected and not stored, without saying whether the tenant exists. Usage
is informational: products enforce their own limits.

### `GET /products/{product}/onboardings` and `POST /products/{product}/onboardings/{id}`

A new school in one action (School walkthrough H-1). The deployment asks, with its own credential,
what it has been asked to make: `200 { "items": [ { "id", "tenant": { "slug", "name" },
"organisation", "administrator": { "email", "firstName", "lastName" } } ] }`, at most 10, oldest
first, **its own deployment's requests only**. It makes them (School: the school and its principal,
the school's Identity organisation, the principal's invitation) and reports each. A request for the
customer's **existing** organisation (it uses Docs or Work) also carries `"approval"`: a compact JWS
signed with the licence key (`typ` `munaxa-organisation-approval`, `aud` `munaxa-identity`, `org`,
`product`, `jti` the request id, 7 days), signed when collected, which the deployment passes to
Identity so it may serve that organisation (Identity ADR-0011):

```json
{ "outcome": "done", "tenantId": "<the product's own tenant id>", "invitation": "invited" }
{ "outcome": "failed", "reason": "ORGANISATION_TAKEN" }
```

`done` links that tenant to the request's customer and deployment (never one already linked to
another customer: `409 TENANT_LINKED_ELSEWHERE`), starts the subscription that was asked for, and
clears the principal's address. Repeating the same `done` is answered the same; a request is listed
until it is reported. `invitation` is one of `invited`, `reinvited`, `exists`, `company-sign-in`,
`disabled`, `recently`, `refused`, `unavailable`; `reason` is an `UPPER_CASE` code, never text.
`404` for another deployment's request or another product.

### `GET /products/{product}/deletions` and `POST /products/{product}/deletions/{id}`

Customer data after cancelling (terms of use section 3; owner decision 20 Dec 2026). A cloud
tenant whose subscription is cancelled, with no new one, is scheduled for deletion 90 days after the
cancellation (never sooner than 30 days from the day it is scheduled). Meanwhile its snapshot is
`CANCELLED` (export-only) and the customer's contact email gets a reminder 30 and 7 days before.

The deployment asks, with its own credential, which of **its own** tenants are due:
`200 { "items": [ { "id", "tenantId", "dueAt", "approval"? } ] }`, at most 20, oldest first. A
tenant is handed out once its date has passed, only once the customer was told (the 7-day reminder
was sent, or an operator recorded telling them another way; a 7-day reminder sent late moves the
date to 7 days after it), only while it is not held and has no live subscription, and from then on
it can never be sold again (`409 TENANT_DATA_DELETED`). It is listed until reported.

`approval`, for a tenant Control set up (New customer), is a compact JWS signed with the licence key
(`typ: munaxa-organisation-deletion`, `org`: its Identity organisation, `product`, `jti`: this
deletion's id, one hour): the deployment passes it to Identity's
`POST /api/auth/oidc/organisations/close`, which removes nothing without it. The deployment deletes
that tenant's data and reports:

```json
{ "outcome": "done", "organisation": "erased | closed | left | gone | none | not-ours" }
{ "outcome": "failed", "reason": "short text, no personal data" }
```

`organisation` (optional) is what Identity did with the sign-in organisation; `left` means it was
kept because another product or Munaxa still uses it.

`done` is final (repeating it is answered the same); `failed` keeps it listed for the next attempt.
`404` for another deployment's tenant or another product. Own-server tenants are never listed.

## Operators

Lists accept the paging parameters above. Every change is audited in the same transaction.

### Customers and tenants

| Route                                | Permission      | Body / query                                                                                                                                                                                                                            |
| ------------------------------------ | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/customers`               | customers:read  | `search`, `status` (`ACTIVE`/`CLOSED`)                                                                                                                                                                                                  |
| `POST /admin/customers`              | customers:write | `name`, `legalName?`, `country?` (ISO alpha-2), `contactEmail?`                                                                                                                                                                         |
| `GET /admin/customers/{id}`          | customers:read  | — with its tenants, each with its deployment, subscriptions and installations                                                                                                                                                           |
| `PATCH /admin/customers/{id}`        | customers:write | `expectedVersion`, any of the create fields, `status?`. Closing never deletes anything                                                                                                                                                  |
| `POST /admin/customers/{id}/tenants` | customers:write | `product`, `tenantRef`, `deploymentType` (`SAAS` needs `deploymentId`; `ON_PREMISES` has none), `displayName` — **or** `sightingId` and an optional `displayName`, which takes the product, identifier and deployment from the sighting |
| `GET /admin/tenant-sightings`        | customers:read  | `product` — tenants a deployment asked about that no customer holds yet, most recently seen first                                                                                                                                       |
| `GET /admin/tenants`                 | customers:read  | `product`, `search`                                                                                                                                                                                                                     |

### A customer and its apps in one step (the guided "New customer")

| Route                             | Permission                              | Body                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /admin/customers/setup`     | customers:write and subscriptions:write | `customer` (as `POST /admin/customers`), `apps[]` (at most one per product): `{ product: docs\|work, sightingId, displayName?, plan? }` links the organisation the product reported; `{ product: school, deploymentId?, tenant, organisation?, existingOrganisation?, administrator, plan? }` asks for a school as `POST /admin/onboardings` does. `plan` is `{ planVersionId, start }` |
| `POST /admin/customers/{id}/apps` | customers:write and subscriptions:write | `apps[]` (one or more), as above, for an existing customer                                                                                                                                                                                                                                                                                                                              |

All of it happens in **one transaction**: a refusal anywhere (a plan without a trial, an organisation another
customer holds) leaves nothing created. Each step makes the same checks and audit entries as its own route.
Docs and Work are linked before the school is asked for, so a school joining the customer's existing
organisation finds the Docs or Work link that allows it. `deploymentId` for School may be left out when there is
exactly one School deployment. A Docs or Work organisation the product reported no name for is named after the
customer. Answers `{ customerId, tenants: [{ product, tenantLinkId, subscriptionId }], onboardings: [{ product, onboardingId }] }`.

### A School tenant for a customer (one action)

| Route                                | Permission                              | Body / query                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /admin/onboardings`            | customers:write and subscriptions:write | `product` (`school`), `deploymentId`, `customerId` **or** `customer` (`name`, `country?`, `contactEmail?`, `legalName?`), `tenant` (`slug`, `name`), `organisation?` (default the slug; `munaxa…` and reserved words refused), `existingOrganisation?` (the customer's existing organisation; needs `customerId` and `organisation`), `administrator` (`email`, `firstName?`, `lastName?`), `plan?` (`planVersionId`, `start` `TRIAL`/`ACTIVE`) |
| `GET /admin/onboardings`             | customers:read                          | `status` (`PENDING`/`DONE`/`FAILED`), `customerId?` — with customer, deployment and plan                                                                                                                                                                                                                                                                                                                                                        |
| `POST /admin/onboardings/{id}/retry` | customers:write                         | — a `FAILED` request back to `PENDING`                                                                                                                                                                                                                                                                                                                                                                                                          |

A school code and an organisation are each asked for once per product (`409 ONBOARDING_EXISTS`). The
customer (when new) and the request are made in one transaction; the tenant link and subscription
are made when the deployment reports the tenant. The console asks for it on the customer's page,
next to linking Docs and Work tenants, and adds the subscription there afterwards like any other
tenant's (there is no separate Schools section). Audit: `control.onboarding.requested`,
`.retried`, `.completed`, `.failed`.

### Catalogue

| Route                                       | Permission         | Body                                                                                                                                                |
| ------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/deployments`                    | catalogue:read     | `product?`                                                                                                                                          |
| `POST /admin/deployments`                   | catalogue:write    | `product`, `name` (lowercase, digits, hyphens)                                                                                                      |
| `POST /admin/deployments/{id}/credentials`  | credentials:manage | `label`. Answers the credential **once**: `{ id, token }`. Only its SHA-256 is stored. For a deployment in `CONTROL_CREDENTIAL_DELIVERY`, see below |
| `POST /admin/credentials/{id}/revoke`       | credentials:manage | — refused from the next request                                                                                                                     |
| `GET /admin/plans`, `GET /admin/plans/{id}` | catalogue:read     | `product?`                                                                                                                                          |
| `POST /admin/plans`                         | catalogue:write    | `product`, `code` (a key), `name`, `description?`                                                                                                   |
| `POST /admin/plans/{id}/versions`           | catalogue:write    | a new **draft**: `features[]`, `limits{}`, `priceMinor?`, `currency?`, `billingPeriod?` (`MONTHLY`/`YEARLY`/null), `trialDays`, `graceDays`         |
| `PUT /admin/plan-versions/{id}`             | catalogue:write    | the same terms; drafts only (`PLAN_VERSION_FROZEN` otherwise)                                                                                       |
| `POST /admin/plan-versions/{id}/publish`    | catalogue:write    | freezes the terms for ever (enforced by a database trigger too)                                                                                     |
| `POST /admin/plan-versions/{id}/retire`     | catalogue:write    | no new sales; existing subscribers keep it                                                                                                          |

### Subscriptions

| Route                                        | Permission          | Body                                                                                                                                                                                                                          |
| -------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/subscriptions`                   | subscriptions:read  | `product`, `status`, `customerId`, `expiringBefore`                                                                                                                                                                           |
| `GET /admin/subscriptions/{id}`              | subscriptions:read  | — with terms, overrides, licences and history                                                                                                                                                                                 |
| `POST /admin/subscriptions`                  | subscriptions:write | `tenantLinkId`, `planVersionId` (published), `start` (`TRIAL`/`ACTIVE`), `startsAt?`, `expiresAt?`, `reason?`                                                                                                                 |
| `POST /admin/subscriptions/{id}/transitions` | subscriptions:write | `event` (`ACTIVATE`, `MARK_PAST_DUE`, `ENTER_GRACE`, `EXPIRE`, `RENEW`, `SUSPEND`, `REACTIVATE`, `CANCEL`), `expectedVersion`, `expiresAt?` (for `RENEW`), `reason?` (kept in the history; the portal asks for one to cancel) |
| `POST /admin/subscriptions/{id}/plan`        | subscriptions:write | `planVersionId`, `expectedVersion`, `reason?` — the term is unchanged                                                                                                                                                         |
| `PUT /admin/subscriptions/{id}/overrides`    | subscriptions:write | `expectedVersion`, `features: {add[], remove[]}`, `limits{}`, `reason`                                                                                                                                                        |

The lifecycle is the shared contract's: cancellation is terminal; suspension is reversible and
`REACTIVATE` returns to the state it interrupted; expiry is renewable. Only the events the current
status allows are accepted (`INVALID_TRANSITION` otherwise).

### Licences and installations (on premises)

| Route                                           | Permission         | Body                                                                                                                                                               |
| ----------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /admin/tenants/{id}/installations`         | subscriptions:read | —                                                                                                                                                                  |
| `POST /admin/tenants/{id}/installations`        | licences:issue     | `installationRef`                                                                                                                                                  |
| `POST /admin/subscriptions/{id}/licences`       | licences:issue     | `installationRef` (or `null` for an unbound licence, at most 30 days), `expiresAt?` — capped at the subscription's end and at `LICENCE_MAX_TERM_DAYS`              |
| `POST /admin/activations`                       | licences:issue     | `code`: an activation request an installation produced (`ACTIVATION`, `RENEWAL` or `SERVER_REPLACEMENT`). Answers the issued licence                               |
| `POST /admin/licences/{id}/revoke`              | licences:issue     | `reason`, `category` (`CONTRACT_ENDED`, `ISSUED_IN_ERROR`, `SUPERSEDED`, `KEY_COMPROMISE`). Final; refused for renewal, and named in the product's revocation list |
| `GET /admin/products/{product}/revocation-list` | licences:issue     | The signed, cumulative revocation list (`mxr1`) for the product, audited. Deliver to offline installations as `LICENSE_REVOCATION_PATH`                            |
| `GET /admin/licences/{id}/download`             | licences:issue     | the armoured `mxl1` licence file                                                                                                                                   |

### Data after cancelling

`GET /admin/deletions?status=&customerId=` (`customers:read`) lists the schedules: `status`
`SCHEDULED`, `STOPPED` (a new subscription came first), `DELETING` (handed to the deployment) or
`DONE`, with `dueAt`, the reminders sent (`reminded30At`, `reminded7At`), why one was not
(`reminderFailure`: no contact email, mail refused) and the deployment's last `failure`.

- `POST /admin/deletions/{id}/hold` `{ reason, expectedVersion }` (`subscriptions:write`): keep the
  data past its date while the law requires it or a legal claim is open. Nothing is handed out
  while held. `POST /admin/deletions/{id}/release` `{ expectedVersion }` ends it.
- `POST /admin/deletions/{id}/delete-now` `{ reason, expectedVersion }` (`subscriptions:write` and
  `customers:write`): the customer asked in writing; the date becomes 48 hours from now and the
  customer is emailed at once. Refused while held. `POST /admin/deletions/{id}/undo-delete-now`
  `{ expectedVersion }` (`subscriptions:write`) puts the old date back while it waits.
- `POST /admin/deletions/{id}/told` `{ how, expectedVersion }` (`subscriptions:write`): no email
  reached the customer and an operator told them another way; nothing is handed out before this or
  the 7-day reminder, and the date becomes at least 7 days from now.

Every step is in the audit trail (`control.data_deletion.*`). Control's own rows (customer, tenant,
subscriptions, this schedule) are never deleted: they are Munaxa's record of what was sold.

### Reports and audit

| Route                                   | Permission         | Query                                                               |
| --------------------------------------- | ------------------ | ------------------------------------------------------------------- |
| `GET /admin/dashboard`                  | subscriptions:read | — counts by status and product, ending soon                         |
| `GET /admin/reports/expiring`           | subscriptions:read | `days` (1–365, default 30)                                          |
| `GET /admin/reports/overdue`            | subscriptions:read | — past due, in grace, expired                                       |
| `GET /admin/tenants/{id}/usage`         | usage:read         | — latest value of each metric beside the plan ceiling               |
| `GET /admin/tenants/{id}/usage/history` | usage:read         | `metric`, `limit` (≤ 500)                                           |
| `GET /admin/audit`                      | audit:read         | `customerId`, `subscriptionId`, `action`, `before`, `limit` (≤ 200) |

### Credential delivery to AWS Secrets Manager

For a deployment named in `CONTROL_CREDENTIAL_DELIVERY` (JSON `[{"deployment","product","secretArn"}]`),
issuing a credential writes it straight into that deployment's dedicated secret
(`<env>/<service>-control-token`) as `{"CONTROL_PLANE_TOKEN": "mxc_..."}`, and the token is never
returned: the answer is `{ id, deploymentId, label, delivered: { secretName, versionId } }`, where
`versionId` is the credential `id`. The write happens last inside the issuing transaction, so AWS
refusing it (`502 CREDENTIAL_DELIVERY_FAILED`) issues nothing. A target configured for another
product is refused (`409 DELIVERY_PRODUCT_MISMATCH`). `GET /admin/deployments` shows each
deployment's `delivery` (`{ secretName }` or `null`). Control's own role may only add versions to
those secrets (`secretsmanager:PutSecretValue`, and `kms:GenerateDataKey` through Secrets Manager
for exactly those secrets); it cannot read them. The product reads the secret's current version at
its next start; revoke the old credential once it has restarted.
