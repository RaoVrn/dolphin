import { defineConfig } from 'drizzle-kit'

// Load the repo-root .env so DATABASE_URL comes from one place regardless
// of where drizzle-kit runs (it does not load .env files itself).
// Optional: without .env, `db:generate` still works (no DB needed).
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url))
} catch {
  // no root .env — fall back to process env
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
})
