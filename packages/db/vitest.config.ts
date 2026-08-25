import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // All test files share one database — never run files in parallel.
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
    include: ['tests/**/*.test.ts'],
  },
})
