import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // API tests run against their own isolated database (dolphin_test_api)
    // and never share state with other suites.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://localhost:5432/dolphin_test_api',
      // Keep the in-process rate limiter from tripping during the suite.
      RATE_LIMIT_RPM: '100000',
      LOG_LEVEL: 'error',
      AI_PROVIDER: 'stub',
    },
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
    include: ['tests/**/*.test.ts'],
  },
})
