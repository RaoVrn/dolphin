# 🐬 Dolphin

> AI-powered relationship intelligence that turns your professional network into opportunities.

Dolphin is a production-grade SaaS application built as a TypeScript monorepo.

## Architecture

| Piece             | Technology                                   | Location       |
| ----------------- | -------------------------------------------- | -------------- |
| Frontend          | Next.js 16 (App Router), React 19, Tailwind 4 | `apps/web`     |
| Backend / API     | Hono on Node.js (ESM)                        | `apps/api`     |
| Database          | PostgreSQL + Drizzle ORM                     | `packages/db`  |
| Build orchestration | Turborepo + npm workspaces                 | root           |
| Code quality      | TypeScript (strict), ESLint 9, Prettier      | all packages   |

Planned growth areas (not yet implemented): authentication, AI features,
third-party integrations, background jobs, and analytics. Reserved environment
variables for these are documented in [`.env.example`](.env.example).

### Request flow

```
Browser → apps/web (Next.js, :3000) → apps/api (Hono, :4000) → PostgreSQL
```

The web app talks to the API over HTTP (`NEXT_PUBLIC_API_URL`); only the API
accesses the database (via `@dolphin/db`).

## Prerequisites

- **Node.js ≥ 22** (see `.nvmrc`)
- **npm ≥ 10** (ships with Node)
- **PostgreSQL** running locally (only needed for DB work)

## Local setup

```bash
# 1. Install dependencies (installs all workspaces)
npm install

# 2. Configure environment
cp .env.example .env
# For the web app specifically (Next.js only reads env files in its own dir):
cp .env.example apps/web/.env.local

# 3. Start all apps in dev mode
npm run dev
```

- Web → http://localhost:3000
- API → http://localhost:4000 (`GET /health` returns service status)

### Database

```bash
# Generate SQL migrations from the Drizzle schema
npm run db:generate -w @dolphin/db

# Apply migrations to the database in DATABASE_URL
npm run db:migrate -w @dolphin/db

# Open Drizzle Studio (DB browser)
npm run db:studio -w @dolphin/db
```

## Environment variables

All variables are documented in [`.env.example`](.env.example). Key ones:

| Variable              | Used by      | Description                              |
| --------------------- | ------------ | ---------------------------------------- |
| `NODE_ENV`            | api          | `development` \| `test` \| `production`  |
| `PORT`                | api          | API listen port (default `4000`)         |
| `DATABASE_URL`        | api, db      | PostgreSQL connection string             |
| `NEXT_PUBLIC_API_URL` | web          | Public base URL of the API               |

Secrets live only in `.env` / `.env.local`, which are gitignored. The API
validates its environment at boot with Zod (`apps/api/src/env.ts`).

## Development commands

Run from the repo root unless noted:

| Command              | Description                                  |
| -------------------- | -------------------------------------------- |
| `npm run dev`        | Start all apps in dev mode (Turborepo)       |
| `npm run build`      | Build all apps/packages                      |
| `npm run lint`       | ESLint across all workspaces                 |
| `npm run typecheck`  | `tsc --noEmit` across all workspaces         |
| `npm run format`     | Prettier: write fixes                        |
| `npm run format:check` | Prettier: check only                       |
| `npm run clean`      | Remove build outputs and `node_modules`      |

To run a command for one workspace: `npm run <script> -w @dolphin/<name>`
(e.g. `npm run dev -w @dolphin/api`).

## Project structure

```
dolphin/
├── apps/
│   ├── web/                  # Next.js frontend (App Router, Tailwind)
│   │   └── src/app/          # Routes, layouts, global styles
│   └── api/                  # Hono API server
│       └── src/
│           ├── index.ts      # Entry: server + routes
│           └── env.ts        # Zod-validated environment
├── packages/
│   └── db/                   # Database layer
│       ├── src/
│       │   ├── index.ts      # createDb() factory (Drizzle + postgres.js)
│       │   └── schema.ts     # Schema (foundation `users` table)
│       ├── drizzle/          # Generated SQL migrations
│       └── drizzle.config.ts
├── .env.example              # Documented env vars (copy to .env)
├── tsconfig.base.json        # Shared strict TS config
├── turbo.json                # Turborepo task pipeline
└── package.json              # npm workspaces + root scripts
```

## Conventions

- **TypeScript strict** everywhere; shared settings in `tsconfig.base.json`.
- **ESM only** — all packages are `"type": "module"`.
- **Formatting**: Prettier (run `npm run format`); **Linting**: ESLint flat
  configs per workspace.
- Database changes go through Drizzle migrations — never hand-edit the DB.
