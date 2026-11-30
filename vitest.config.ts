import { defineConfig } from "vitest/config"

// Unit tests are offline and free. Live API tests (tests/live) only run with RUN_LIVE=1.
export default defineConfig({
  test: {
    include: process.env.RUN_LIVE ? ["tests/live/**/*.test.ts"] : ["tests/unit/**/*.test.ts"],
    environment: "node",
    testTimeout: process.env.RUN_LIVE ? 60_000 : 5_000
  }
})
