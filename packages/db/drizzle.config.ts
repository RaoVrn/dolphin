import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './drizzle',
  dbCredentials: {
    // Loaded automatically from .env by drizzle-kit.
    url: process.env.DATABASE_URL ?? '',
  },
})
