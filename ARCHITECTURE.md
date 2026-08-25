# Dolphin — Architecture

> Status: **foundation implemented** (this document describes the system as built,
> plus clearly-marked extension points). Product UI and LinkedIn-specific
> features are intentionally not built yet.

Dolphin is a networking/recruiting assistant: a user defines a target audience
(company, title, technology, location, industry, seniority, keywords, …) as a
**campaign**; the system discovers relevant professional profiles through
**compliant integrations**, tracks each contact through an auditable
**networking workflow**, and drafts **AI-personalized outreach** for review.

## 1. System overview

```
┌───────────┐   HTTP    ┌─────────────┐   SQL    ┌────────────┐
│  apps/web │ ────────► │  apps/api   │ ───────► │ PostgreSQL │
│ (Next.js) │  Bearer   │  (Hono)     │          │            │
└───────────┘           └──────┬──────┘          └──────▲─────┘
                               │ enqueue (jobs table)   │
                               ▼                        │ claim (SKIP LOCKED)
                        ┌─────────────┐                 │
                        │ apps/worker │ ────────────────┘
                        │ (job runner)│
                        └──────┬──────┘
                               │ uses
              ┌────────────────┼──────────────────┐
              ▼                ▼                  ▼
      packages/integrations  packages/ai    packages/db + shared
      (people data sources)  (AI providers)
```

### Workspace layout

| Workspace               | Kind    | Responsibility                                                                   |
| ----------------------- | ------- | -------------------------------------------------------------------------------- |
| `apps/web`              | app     | Next.js frontend (UI not built yet)                                              |
| `apps/api`              | app     | HTTP API — auth boundary, domain modules, validation, rate limiting, audit       |
| `apps/worker`           | app     | Background-job consumer (campaign processing, message generation, …)             |
| `packages/db`           | package | Drizzle schema, migrations, `createDb()` client factory                          |
| `packages/shared`       | package | Domain types, zod schemas, workflow state machine, logger, errors, audit actions |
| `packages/ai`           | package | `AiProvider` interface + registry + stub provider                                |
| `packages/integrations` | package | `PeopleDataSource` interface + registry + stub source (compliant sources only)   |
| `packages/jobs`         | package | Postgres-backed queue (`enqueue` with idempotency) + polling worker              |

Dependency direction: `apps/* → packages/*`; packages never depend on apps.
`shared` has zero internal deps; `db` depends on `shared` only for types;
`jobs` depends on `db` + `shared`; `ai`/`integrations` depend on `shared`.

## 2. Data model

Migration: `packages/db/drizzle/0000_initial.sql` (13 tables). The migration
is a single clean baseline that builds a fresh database end to end. Schema
lives in `packages/db/src/schema/*.ts` (one file per domain).

### Users domain

- **`users`** — account: email (unique), nullable `passwordHash` (OAuth-ready
  only — no password storage unless the chosen auth provider needs it),
  `status`, onboarding state (`onboardingStep`, `onboardingCompletedAt`).
- **`user_profiles`** — professional profile: headline, current company/title,
  location, avatarUrl, bio, `yearsOfExperience`, `skills` (JSONB), and
  `networkingGoals`. Simple preferences stay as a JSONB blob on
  `user_preferences` (not over-normalized).
- **`user_preferences`** — free-form JSONB preferences blob (validated at API).
- **`accounts`** — OAuth identities, `(provider, providerAccountId)` unique.
- **`sessions`** — server-side sessions; stores **SHA-256 hash** of the bearer
  token (never the token), with expiry.

### Campaigns domain

- **`campaigns`** — owner, name, description, `status` (`draft | active |
paused | completed | archived`), **`filters` as JSONB** + `filtersVersion`.
  - Filters are validated by `campaignFiltersSchema` (zod, strict): companies,
    titles, technologies, locations, seniorities (enum), industries, keywords.
  - **Why JSONB (deliberate):** criteria are a flexible, sparsely-populated
    collection of list-valued dimensions that change over time. A strict
    relational design (one filter dimension per column or an EAV table) would
    require a migration or join gymnastics for every new dimension. JSONB is
    validated at the API boundary (unknown keys rejected), versioned
    (`filtersVersion`), and queryable with GIN indexes if we ever need to
    search across campaigns by filter value.
  - **Extensibility:** new filter dimensions = schema change in
    `packages/shared/src/campaign.ts`, no DB migration. Bump `filtersVersion`
    on incompatible changes.

### People domain

- **`people`** — normalized profile: `fullName` + `source` required; headline,
  company, title, location, profileUrl, profileImageUrl, `bio`,
  technologies (JSONB), externalId, metadata (JSONB), discoveredAt — all
  nullable. Only fields every source can be expected to provide are required.
  - Dedupe: unique `(source, externalId)`; unique partial index on
    `profileUrl` (WHERE not null). Postgres NULL semantics prevent false
    collisions when a source lacks IDs.
  - `metadata` carries source-specific extras that don't map to the
    normalized shape. No unnecessary personal data is stored.

### Workflow domain

- **`campaign_contacts`** — (campaign, person) pair with workflow `status`,
  `relevanceScore` (0–1), `matchExplanation`, notes, and milestone timestamps
  (`selectedAt`, `contactedAt`, `connectedAt`, `repliedAt`, `completedAt`).
  Unique per pair; the same person can be in many campaigns.
  - **Timestamps vs state:** the workflow is driven by a single `status`
    column (no contradictory boolean flags). Milestone timestamps are
    conveniences for filtering/sorting and are set ONLY by the transition
    write path, in sync with `workflow_events` — the events table remains the
    authoritative history.
- **`workflow_events`** — immutable transition log: contactId, fromStatus
  (null = initial), toStatus, actorUserId (null = system), reason, metadata.
  Append-only — history is never rewritten.
- State machine lives in `packages/shared/src/workflow.ts`:
  `discovered → reviewed → selected → contacted → connection_requested →
connected → replied → follow_up_required → completed` (terminal), with
  defined skip/follow-up edges; `canTransition()` guards every change (API
  returns 409 on illegal transitions). The DB enum prevents invalid states at
  the storage layer; the transition map enforces valid _sequences_.

### AI domain

- **`messages`** — per-contact outreach: channel (`connection_note | email |
inmail | other`), subject/body, status (`draft | approved | rejected | sent
| failed`), `generatedBy` (ai|user), and provenance (`provider`, `model`,
  `promptVersion`, `usage`). Messages are drafts until a human approves them —
  generation never marks them `sent`.
  - Contact-scoped (FK `contactId` → campaign_contacts) rather than carrying
    duplicate campaignId/personId columns — the workflow relationship is the
    natural owner and the link is unambiguous.

### Integrations domain

- **`integrations`** — per-user provider connection: status, scopes, metadata,
  and `encryptedCredentials` (AES-256-GCM blob; wiped on revoke; never
  returned by the API; `disconnectedAt` set on revoke). Unique per
  (user, provider).

### Jobs domain

- **`jobs`** — queue rows: type, payload (JSONB, zod-validated on enqueue AND
  dequeue), status (`queued | running | succeeded | failed | cancelled`),
  priority, attempts/maxAttempts, runAt (for backoff/delay), `startedAt`,
  `completedAt`, `failedAt`, error, and a **unique `idempotencyKey`** —
  enqueue retries are no-ops.

### Audit domain

- **`audit_log`** — append-only: actorUserId (null = system), action
  (`entity.verb`, constants in shared), entityType/entityId, campaignId,
  `personId` (direct person-scoped activity queries), result (success|failure),
  sanitized `data` JSONB, error, ip, userAgent. Historical rows are never
  updated.

### Indexing & integrity decisions

Indexes follow real query patterns (not every column):

| Table               | Index                                                                         | Serves                             |
| ------------------- | ----------------------------------------------------------------------------- | ---------------------------------- |
| `campaigns`         | `(user_id)`                                                                   | my-campaigns listing               |
| `campaigns`         | `(status)`                                                                    | status-filtered lists              |
| `people`            | unique `(source, external_id)`                                                | dedupe by source identity          |
| `people`            | unique partial `profile_url WHERE … IS NOT NULL`                              | dedupe by URL                      |
| `people`            | `(company)`, `(title)`, `(location)`                                          | people-list filters                |
| `campaign_contacts` | unique `(campaign_id, person_id)`                                             | one row per pair                   |
| `campaign_contacts` | `(campaign_id, status)`                                                       | campaign pipeline by status        |
| `campaign_contacts` | `(person_id)`                                                                 | person's campaigns                 |
| `workflow_events`   | `(contact_id)`                                                                | transition history                 |
| `messages`          | `(contact_id)`                                                                | message list per contact           |
| `integrations`      | unique `(user_id, provider)`                                                  | one connection per provider        |
| `jobs`              | `(status, priority, run_at)`                                                  | exact worker claim query           |
| `jobs`              | unique `idempotency_key`                                                      | safe retries / concurrent enqueues |
| `audit_log`         | `(actor_user_id)`, `(entity_type, entity_id)`, `(campaign_id)`, `(person_id)` | audit trails per actor/entity      |

Deliberate non-indexes: `people.title`/`location` are indexed but `technologies`
is not — it is only filtered with `?` containment inside people list queries,
and the table is write-mostly from discovery jobs (an index would be justified
if technology filtering becomes a hot path).

**Delete behavior** (FKs are deliberate, never accidental):

| Delete   | Campaigns | Contacts/events                                                                     | Messages               | Audit log                             | People   |
| -------- | --------- | ----------------------------------------------------------------------------------- | ---------------------- | ------------------------------------- | -------- |
| campaign | —         | cascade (contacts + workflow events)                                                | cascade (via contacts) | **retained** (`campaign_id` → NULL)   | retained |
| user     | cascade   | cascade                                                                             | cascade                | **retained** (`actor_user_id` → NULL) | retained |
| person   | —         | `person_id` FK → NULL on contacts is cascade via campaign; audit `person_id` → NULL | cascade (via contacts) | **retained**                          | —        |

Rationale: the audit trail is a system record — it survives deletions of its
subjects (references nulled, row preserved). `workflow_events` is the
transition log of a contact and lives and dies with it; deleting a campaign
discards its contacts and their events, but every action is still on record
in `audit_log`.

## 3. Database tests

`packages/db/tests/` — 38 tests across 7 files (vitest), run against an
**isolated** `dolphin_test` database that is created automatically and wiped
between tests (the development database is never touched):

- `schema.test.ts` — unique constraints, enums, partial unique index,
  not-null defaults
- `campaigns.test.ts` — JSONB filter round-trip, status lifecycle, cascade,
  per-user scoping
- `people.test.ts` — nullable-only-required fields, dedupe/upsert, jsonb
  containment, multi-campaign membership
- `workflow.test.ts` — initial event, append-only transitions, milestone
  timestamps, no contradictory boolean flags
- `messages.test.ts` — draft-by-default (never auto-sent), provenance,
  cascade + FK integrity
- `audit.test.ts` — retention on campaign/user/person deletion (nulled refs),
  failure rows, system-actor rows
- `jobs.test.ts` — idempotent enqueue, status transitions with
  completedAt/failedAt, SKIP LOCKED claim contract, stale-job recovery

Run: `npm run test -w @dolphin/db` (or `npm run test` at root).

## 3. Major services & abstractions

### API modules (`apps/api/src/modules/*`)

All under `/v1`, all behind `requireAuth`, consistent error shape
(`{ error: { code, message, details? } }`).

| Module       | Surface                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| users        | `GET /me`, `PATCH /me/profile`, `PATCH /me/preferences`, `PATCH /me/onboarding`                                |
| campaigns    | `POST /campaigns`, `GET /campaigns`, `GET/PATCH /campaigns/:id` (activate → enqueues `campaign.process`)       |
| people       | `GET /people` (filters: company/source/technology), `GET /people/:id`                                          |
| contacts     | `GET /campaigns/:id/contacts`, `GET /contacts/:id` (+history), `POST /contacts/:id/transition`                 |
| messages     | `POST /contacts/:id/messages/generate` (202, idempotent), `GET /contacts/:id/messages`, `PATCH /messages/:id`  |
| integrations | `GET/POST /integrations`, `DELETE /integrations/:id` (revoke wipes credentials), `GET /integrations/providers` |
| jobs         | `GET /jobs/:id` (sanitized status)                                                                             |
| audit        | `GET /audit` (caller's own trail)                                                                              |

Ownership rule: resources are fetched scoped by `userId`; other users' IDs
return **404** (existence is not leaked).

### AI personalization (`packages/ai`)

`AiProvider` interface (`generateMessage(input) → {subject?, body, provider,
model, promptVersion}`) + `AiRegistry`. Active provider chosen by
`AI_PROVIDER` env. Ships with `StubAiProvider` (deterministic template) so the
pipeline runs with no external calls; OpenAI/Anthropic providers register in
the registry without touching call sites.

### Integrations (`packages/integrations`)

`PeopleDataSource` interface (`capabilities()`, `searchPeople(filters)`).
**Compliance boundary:** implementations may only use permitted access —
official APIs, user-authorized OAuth, licensed data. No scraping, stealth
automation, or anti-bot evasion. Ships with `StubPeopleDataSource` (returns
nothing); source selected via `PEOPLE_SOURCE` env.

### Background jobs (`packages/jobs` + `apps/worker`)

- `createJobQueue(db).enqueue({ type, payload, idempotencyKey, ... })` —
  payload validated; duplicate key returns the existing job (`created:false`).
- `createWorker(...)` — polls with `SELECT … FOR UPDATE SKIP LOCKED` (safe
  for multiple worker processes), retries with exponential backoff
  (5s → 15min cap), marks `failed` after `maxAttempts`, re-queues stale
  `running` jobs on boot (crash recovery).
- Job types (payload schemas in shared): `campaign.process`,
  `profile.enrich`, `message.generate`, `integration.event`,
  `followup.check`.

## 4. Request flow

```
client
  → secureHeaders → requestContext (requestId, structured logs)
  → CORS (allow-listed origins) → global rate limit
  → requireAuth (Bearer token → sha256 → sessions join users)
  → zod validation (shared schemas; 400 with issues)
  → module handler → ownership check → Drizzle query
  → writeAudit(...)          → standard JSON response
Errors → onError → { error: { code, message } } (AppError status, else 500)
```

Auth note: the auth _provider_ is deliberately undecided. The sessions table

- `requireAuth` are the stable boundary; a provider (Better Auth / Auth.js /
  Clerk) only needs to issue session rows. For local dev,
  `npm run seed -w @dolphin/api` creates a dev user and prints a token.

## 5. Background-job flow

Example — activating a campaign:

```
PATCH /v1/campaigns/:id {status: "active"}
  → audit(campaign.status_changed)
  → queue.enqueue(type=campaign.process, key=campaign.process:<id>:<activatedAtMs>)
      ↓ (jobs table)
worker claims (SKIP LOCKED) → validates payload
  → PeopleDataSource.searchPeople(filters)
  → upsert people (dedupe keys) → insert campaign_contacts (onConflict do
    nothing) + initial workflow_events row per new contact
  → audit(campaign.processed {found, added})
  → success | retry with backoff | failed (after maxAttempts)
```

Message generation: `POST …/messages/generate` → 202 + jobId →
`message.generate` job → `AiProvider.generateMessage` → `messages` row
(status `draft`, provider/model/promptVersion recorded) → human approves via
`PATCH /messages/:id`. Idempotency key `message.generate:<contactId>:<channel>`
prevents duplicate generations from retried requests.

## 6. Security model

- **Secrets**: integration credentials AES-256-GCM encrypted
  (`apps/api/src/lib/crypto.ts`, key = `ENCRYPTION_KEY`); session tokens
  stored as SHA-256 hashes; `.env*` gitignored; logger redacts keys matching
  password/secret/token/credential/… patterns.
- **Server-side keys only**: AI/provider keys live in env on api/worker;
  frontend only ever sees `NEXT_PUBLIC_API_URL`. No credentials in responses
  (integrations are sanitized; `passwordHash` stripped from user payloads).
- **Authorization**: every `/v1` route requires a valid session; ownership
  checks scope campaigns/contacts/messages/integrations to the caller (404 on
  foreign IDs).
- **Rate limiting**: global per-principal fixed window (default 100 rpm),
  stricter (10 rpm) on AI generation. In-memory v1 → Redis behind the same
  middleware contract for multi-instance.
- **Input validation**: every body/query validated with shared zod schemas;
  strict filter schema rejects unknown keys.
- **Duplicate protection**: job idempotency keys; unique constraints on
  (campaign, person), (source, externalId), (user, provider); workflow
  transitions guarded by the state machine (409).
- **Safe logging**: structured JSON logs; no bodies, no secrets; request ids
  for correlation.

## 7. Observability

- **Structured logs** (`packages/shared/logger.ts`): JSON lines with ts,
  level, service, requestId/jobId bindings; one line per request and per job
  run; error stacks on failures.
- **Audit trail**: user-visible via `GET /v1/audit`; full history per contact
  via `GET /v1/contacts/:id` (workflow_events).
- **Job introspection**: `GET /v1/jobs/:id`; failures keep the error on the row.
- **Health**: `/health` (liveness), `/health/ready` (checks DB).
- Extension points: swap logger for pino/OTel; add Sentry in `onError` and the
  worker loop; PostHog behind an analytics interface (env reserved).

## 8. What remains to build (not in this step)

1. **Auth provider** decision + implementation (issues sessions; login/signup).
2. **Real compliant people source** (e.g. official API / OAuth integration)
   registered in `packages/integrations`.
3. **Real AI provider** (OpenAI/Anthropic) registered in `packages/ai`;
   prompt templates + `promptVersion` discipline.
4. **Profile enrichment** and **follow-up scheduling** handler logic.
5. **Web UI** on top of `/v1` (campaign builder, contact pipeline, message
   review/approve).
6. **Jobs userId column** for per-user job scoping; **Redis-backed rate
   limiting** for multi-instance; deployment config.
