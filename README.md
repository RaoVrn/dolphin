# 🐬 Dolphin

> AI-powered networking assistant: define a target audience, discover the right
> professionals through compliant integrations, and manage personalized
> outreach — with a full audit trail.

Dolphin is a production-grade SaaS application built as a TypeScript monorepo.
The detailed design lives in **[ARCHITECTURE.md](ARCHITECTURE.md)**.

**API reference: [docs/API.md](docs/API.md)** — every endpoint, parameter,
response shape, status code, and the workflow/lifecycle state machines.

## Architecture

| Piece                | Technology                                        | Location                        |
| -------------------- | ------------------------------------------------- | ------------------------------- |
| Frontend             | Next.js 16 (App Router), React 19, Tailwind 4     | `apps/web`                      |
| Backend / API        | Hono on Node.js (ESM)                             | `apps/api`                      |
| Background jobs      | Postgres-backed queue + worker (SKIP LOCKED)      | `apps/worker` + `packages/jobs` |
| Database             | PostgreSQL + Drizzle ORM                          | `packages/db`                   |
| AI personalization   | Provider abstraction + registry (stub shipped)    | `packages/ai`                   |
| Integrations         | Data-source abstraction + registry (stub shipped) | `packages/integrations`         |
| Shared types/schemas | Zod-validated domain contracts                    | `packages/shared`               |
| Build orchestration  | Turborepo + npm workspaces                        | root                            |
| Code quality         | TypeScript (strict), ESLint 9, Prettier           | all packages                    |

### Request flow

```
Browser → apps/web (Next.js, :3000) → apps/api (Hono, :4000) → PostgreSQL
                                          ↓ enqueue jobs
                                    apps/worker → integrations + AI providers
```

The web app talks to the API over HTTP (`NEXT_PUBLIC_API_URL`); only the API
and worker access the database.

## Prerequisites

- **Node.js ≥ 22** (see `.nvmrc`)
- **npm ≥ 10** (ships with Node)
- **PostgreSQL** running locally (needed for anything beyond `/health`)

## Local setup

### 1. Copy `.env.example` to `.env`

```bash
cp .env.example .env
# Web app env (Next.js only reads env files inside apps/web):
cp apps/web/.env.example apps/web/.env.local
```

### 2. Configure required environment variables

Only one variable is **required** to start the stack:

| Variable       | Required by | Format                                                    |
| -------------- | ----------- | --------------------------------------------------------- |
| `DATABASE_URL` | worker      | `postgresql://<user>:<password>@<host>:<port>/<database>` |

Example (adjust user/password to your local PostgreSQL — local Homebrew
installs typically use your macOS username and no password):

```
DATABASE_URL=postgresql://varunprakash@localhost:5432/dolphin
```

Everything else is optional and has a sensible development default
(`stub` providers, `LOG_LEVEL=info`, `PORT=4000`, …). `ENCRYPTION_KEY` is
only needed when you connect integrations: `openssl rand -base64 32`.

> The worker starts only when `DATABASE_URL` is set and valid — validation
> is strict by design. If you see
> `dolphin/worker: invalid environment — DATABASE_URL: …` at boot, the
> `.env` file is missing or incomplete.

### 3. Provision the database, then start

The database must exist and be reachable — Dolphin never creates it for you:

```bash
# Requires a running PostgreSQL instance
createdb dolphin            # or: psql -c "create database dolphin"

# Apply migrations
npm run db:migrate -w @dolphin/db

# Seed development/demo data (fictional people, demo campaigns, session token)
npm run db:seed -w @dolphin/db        # --force to wipe and re-seed

# Start everything in dev mode (web + API + worker)
npm run dev
```

The seed prints a bearer token for the demo user (`demo@dolphin.local`) —
use it to try the API, e.g.
`curl -H "Authorization: Bearer <token>" http://localhost:4000/v1/me`.

Without a provisioned database the web and API still start, and the worker
runs but logs `database unreachable` (and retries).

## Local database

```
Install PostgreSQL
  → brew install postgresql@17        (or your platform's package)
Start PostgreSQL
  → brew services start postgresql@17
Create the database
  → createdb dolphin
Configure .env
  → cp .env.example .env  (set DATABASE_URL — see above)
Run migrations
  → npm run db:migrate -w @dolphin/db
Seed development data
  → npm run db:seed -w @dolphin/db
Start Dolphin
  → npm run dev
```

- **Schema changes**: edit `packages/db/src/schema/*.ts`, then
  `npm run db:generate -w @dolphin/db -- --name <name>` and
  `npm run db:migrate -w @dolphin/db`. Never hand-edit the database.
- **Browse the database**: `npm run db:studio -w @dolphin/db`
  (Drizzle Studio) or `npm run db:push -w @dolphin/db` (dev-only push).
- **Tests** (isolated `dolphin_test` database, created automatically):
  `npm run test` — they never touch the development database.

## Environment variables

All variables are documented in [`.env.example`](.env.example). Key ones:

| Variable              | Used by         | Required         | Description                                                       |
| --------------------- | --------------- | ---------------- | ----------------------------------------------------------------- |
| `NODE_ENV`            | api, worker     | no               | `development` \| `test` \| `production`                           |
| `PORT`                | api             | no               | API listen port (default `4000`)                                  |
| `DATABASE_URL`        | worker, api, db | **yes** (worker) | PostgreSQL connection string                                      |
| `DATABASE_URL_TEST`   | db tests        | no               | Isolated test database (default: `dolphin_test` on the same host) |
| `NEXT_PUBLIC_API_URL` | web             | no               | Public base URL of the API                                        |
| `ENCRYPTION_KEY`      | api             | no               | AES-256-GCM key for integration credentials                       |
| `AI_PROVIDER`         | api, worker     | no               | Registered AI provider (`stub` by default)                        |
| `PEOPLE_SOURCE`       | worker          | no               | Registered data source (`stub` by default)                        |
| `LOG_LEVEL`           | api, worker     | no               | `debug` \| `info` \| `warn` \| `error`                            |

All env vars are read from the **root `.env`** (single source of truth, also
loaded by drizzle-kit); the only exception is `apps/web/.env.local`, because
Next.js only reads env files in its own directory. Both files are gitignored
(`.env`, `.env.local`, `.env.*`), only the `.env.example` files are committed.

Secrets live only in `.env` / `.env.local`, which are gitignored. API and
worker validate their environment with Zod at boot.

## Development commands

Run from the repo root unless noted:

| Command                              | Description                                               |
| ------------------------------------ | --------------------------------------------------------- |
| `npm run dev`                        | Start web + API + worker (Turborepo)                      |
| `npm run build`                      | Build all apps                                            |
| `npm run lint`                       | ESLint across all workspaces                              |
| `npm run typecheck`                  | `tsc --noEmit` across all workspaces                      |
| `npm run format` / `format:check`    | Prettier write / check                                    |
| `npm run clean`                      | Remove build outputs and `node_modules`                   |
| `npm run test`                       | Run all tests (db: 38, api: 44 — isolated test databases) |
| `npm run db:seed -w @dolphin/db`     | Seed demo data (`-- --force` to reset)                    |
| `npm run db:generate -w @dolphin/db` | Generate migration from schema                            |
| `npm run db:migrate -w @dolphin/db`  | Apply migrations                                          |
| `npm run db:studio -w @dolphin/db`   | Drizzle Studio (DB browser)                               |

To run a command for one workspace: `npm run <script> -w @dolphin/<name>`.

## Project structure

```
dolphin/
├── apps/
│   ├── web/                  # Next.js frontend (UI not built yet)
│   ├── api/                  # Hono API — /v1 domain modules, auth, rate limiting
│   │   ├── src/modules/      # users, campaigns, people, contacts, messages,
│   │   │                     #   integrations, jobs, audit
│   │   ├── src/middleware/   # requireAuth, rate limit, request context
│   │   └── src/lib/          # db, queue, crypto (AES-GCM), audit, errors
│   └── worker/               # Background job consumer + handlers
├── packages/
│   ├── db/                   # Drizzle schema (13 tables), migrations, client,
│   │   ├── src/seed.ts       #   dev/demo seed (fictional data only)
│   │   ├── drizzle/          #   SQL migrations (0000_initial.sql)
│   │   └── tests/            #   38 DB tests against isolated dolphin_test
│   ├── shared/               # Types, zod schemas, workflow state machine,
│   │                         #   logger, errors, audit actions
│   ├── ai/                   # AiProvider interface, registry, stub provider
│   ├── integrations/         # PeopleDataSource interface, registry, stub
│   └── jobs/                 # Postgres queue + worker (idempotent, retries)
├── ARCHITECTURE.md           # Full technical design
├── .env.example              # Documented env vars (copy to .env)
├── tsconfig.base.json        # Shared strict TS config
├── turbo.json                # Turborepo task pipeline
└── package.json              # npm workspaces + root scripts
```

## Conventions

- **TypeScript strict** everywhere; shared settings in `tsconfig.base.json`.
- **ESM only** — all packages are `"type": "module"`.
- **Formatting**: Prettier; **Linting**: ESLint 9 flat configs per workspace.
- **Database changes** go through Drizzle migrations — never hand-edit the DB.
- **Domain contracts** (types + validation) live in `packages/shared`; apps
  and packages import them, never re-declare.
- **Compliance**: integrations use only official APIs / user-authorized
  connections — no scraping, stealth automation, or anti-bot evasion.
- **Secrets** never reach the frontend; credentials are encrypted at rest.
