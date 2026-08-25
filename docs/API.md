# Dolphin API

Base URL (local): `http://localhost:4000`. All `/v1/*` endpoints require a
bearer session token:

```
Authorization: Bearer <token>
```

Tokens are issued by the development seed (`npm run db:seed -w @dolphin/db`
prints one for `demo@dolphin.local`). Every response is JSON.

## Conventions

- **Success**: the resource is returned under a stable key (`campaign`,
  `campaigns`, `contact`, `person`, `message`, `job`, `activities`, …).
  Lists include `{ items, total, limit, offset }` for pagination.
- **Errors** (never stack traces, SQL, or secrets):

```json
{ "error": { "code": "NOT_FOUND", "message": "resource not found", "details": {} } }
```

| Status | Meaning                                                                |
| ------ | ---------------------------------------------------------------------- |
| 200    | read/update ok                                                         |
| 201    | created                                                                |
| 204    | deleted/archived (no body)                                             |
| 400    | invalid request / validation failure (details = zod issues)            |
| 401    | unauthenticated / invalid session                                      |
| 404    | not found — also used for _other users'_ resources (no existence leak) |
| 409    | conflict (duplicate, invalid workflow/lifecycle transition)            |
| 429    | rate limited                                                           |
| 500    | internal error                                                         |
| 502    | upstream provider error (AI generation)                                |
| 503    | dependency unavailable (database not configured/unreachable)           |

- Pagination: `?limit=1..100` (default 25) + `?offset=` (default 0).

## Health

| Method | Path         | Description                                |
| ------ | ------------ | ------------------------------------------ |
| GET    | `/health`    | Liveness — process is up                   |
| GET    | `/health/db` | Readiness — verifies database connectivity |

## Me (account, profile, preferences)

| Method | Path                 | Description                                                                                                                                                                       |
| ------ | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v1/me`             | Account + profile + preferences                                                                                                                                                   |
| PATCH  | `/v1/me`             | Update name `{ "name": "..." }`                                                                                                                                                   |
| GET    | `/v1/me/profile`     | Professional profile                                                                                                                                                              |
| PATCH  | `/v1/me/profile`     | `{ headline, currentCompany, currentTitle, location, avatarUrl, bio, yearsOfExperience, skills[], networkingGoals }` (partial)                                                    |
| GET    | `/v1/me/preferences` | Preferences blob                                                                                                                                                                  |
| PATCH  | `/v1/me/preferences` | `{ "preferences": { targetRoles[], targetCompanies[], targetTechnologies[], targetLocations[], tone, maxMessageLength, ... } }` — known keys validated, unknown keys pass through |
| PATCH  | `/v1/me/onboarding`  | `{ step, completed? }`                                                                                                                                                            |

`userId`, ownership, and timestamps are never client-modifiable.

## Campaigns

| Method | Path                | Description                                                                               |
| ------ | ------------------- | ----------------------------------------------------------------------------------------- |
| POST   | `/v1/campaigns`     | Create (status `draft`) — `{ name, description?, filters? }`                              |
| GET    | `/v1/campaigns`     | List own — `?status=&search=&createdFrom=&createdTo=&limit=&offset=` (DB-level filtering) |
| GET    | `/v1/campaigns/:id` | Get own                                                                                   |
| PATCH  | `/v1/campaigns/:id` | Update fields `{ name?, description?, filters? }` and/or transition `{ status }`          |
| DELETE | `/v1/campaigns/:id` | Archive (status → `archived`, terminal), 204                                              |

`filters` (all optional arrays): `companies, titles, technologies, locations,
seniorities (enum), industries, keywords`. Unknown keys rejected.

**Lifecycle** (enforced; invalid moves → 409):
`draft → active|archived`, `active → paused|completed|archived`,
`paused → active|completed|archived`, `completed → archived`.
Activating (`→ active`) enqueues a `campaign.process` job.

## People (discovered profiles)

| Method | Path             | Description                                                                    |
| ------ | ---------------- | ------------------------------------------------------------------------------ |
| GET    | `/v1/people`     | List — `?search=&company=&title=&location=&source=&technology=&limit=&offset=` |
| GET    | `/v1/people/:id` | Get                                                                            |

People are normalized external/public profiles — readable by any
authenticated user.

## Campaign ↔ People (workflow)

| Method | Path                                         | Description                                                                                                 |
| ------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| GET    | `/v1/campaigns/:campaignId/people`           | List with `{ contact, person, matchSummary }` — `?status=&limit=&offset=`                                   |
| POST   | `/v1/campaigns/:campaignId/people`           | Add `{ personId, relevanceScore?, matchExplanation?, notes? }` → status `discovered` (409 if already added) |
| PATCH  | `/v1/campaigns/:campaignId/people/:personId` | Transition `{ to, reason? }` OR update `{ notes?, relevanceScore?, matchExplanation? }`                     |
| DELETE | `/v1/campaigns/:campaignId/people/:personId` | Remove from campaign (204)                                                                                  |
| GET    | `/v1/contacts/:id`                           | Contact detail + immutable event history + match summary                                                    |

**Workflow** (single status column; transitions validated; invalid → 409):

```
discovered → reviewed → selected → contacted → connection_requested → connected → replied → follow_up_required → completed
```

`matchSummary` is derived from stored person fields + campaign filters only
(never fabricated), e.g. `{ matched: ["companies","technologies"], reasons: ["Samsung Research India","Python"] }`.

## Messages

| Method | Path                    | Description                                                                           |
| ------ | ----------------------- | ------------------------------------------------------------------------------------- |
| GET    | `/v1/messages`          | List own — `?contactId=&status=&limit=&offset=`                                       |
| GET    | `/v1/messages/:id`      | Get own                                                                               |
| POST   | `/v1/messages`          | Manual draft — `{ contactId, channel, subject?, body }`                               |
| PATCH  | `/v1/messages/:id`      | `{ status: "ready" \| "discarded", body? }`                                           |
| DELETE | `/v1/messages/:id`      | Hard delete (audited), 204                                                            |
| POST   | `/v1/messages/generate` | AI draft (stub provider by default) — `{ contactId, channel? }` (rate-limited 10/min) |

Statuses: `draft → ready → sent* | discarded | failed`.
**Generation always persists a `draft` — it can never mark a message `sent`**
(`sent` is reserved for a permitted external action). AI provenance
(`provider`, `model`, `promptVersion`, `usage`) is stored on the message.

## Integrations

| Method | Path                                 | Description                                              |
| ------ | ------------------------------------ | -------------------------------------------------------- |
| GET    | `/v1/integrations/providers`         | Registered sources + capabilities                        |
| GET    | `/v1/integrations`                   | My connections (metadata only — never credentials)       |
| GET    | `/v1/integrations/:provider`         | State: `available \| connected \| disconnected \| error` |
| POST   | `/v1/integrations/:provider/connect` | `{ credentials, scopes? }` — encrypted at rest           |
| DELETE | `/v1/integrations/:provider`         | Revoke — wipes stored credentials, 204                   |

Compliant sources only (official APIs / user-authorized integrations).

## Jobs

| Method | Path           | Description                               |
| ------ | -------------- | ----------------------------------------- |
| GET    | `/v1/jobs`     | My jobs — `?status=&type=&limit=&offset=` |
| GET    | `/v1/jobs/:id` | My job status                             |

Read-only (no execution controls); payloads never exposed. Job types are
validated against an allowlist at the shared schema level.

## Activities (append-only audit timeline)

| Method | Path                           | Description                                       |
| ------ | ------------------------------ | ------------------------------------------------- |
| GET    | `/v1/activities`               | My activity — `?action=&from=&to=&limit=&offset=` |
| GET    | `/v1/campaigns/:id/activities` | Activity for one of my campaigns                  |
| GET    | `/v1/people/:id/activities`    | Activity for a person (my actions + my campaigns) |

No write endpoints — history can never be rewritten. Actions follow
`entity.verb` (`campaign.created`, `contact.transitioned`, `message.generated`, …).

## Analytics

| Method | Path                          | Description                                                                                                                                         |
| ------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v1/analytics/overview`      | `{ campaigns: {draft,active,paused,completed,archived}, peopleDiscovered, contactsByStatus, messagesByStatus, responseRate, activityLast30Days[] }` |
| GET    | `/v1/analytics/campaigns/:id` | `{ campaignId, peopleDiscovered, contactsByStatus, messagesByStatus, responseRate, activityByType[] }`                                              |

Metrics are derived from canonical workflow/audit data (no secondary
counters). `responseRate` = replied / contacted (null when nothing contacted).

## Rate limiting

Global: `RATE_LIMIT_RPM` (default 100) per user/IP, fixed window. AI
generation: 10/min per user.
