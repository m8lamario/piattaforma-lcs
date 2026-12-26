import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://localhost:3000",
    ...devices["Desktop Chrome"],
  },
  projects: [
    {
      name: "app",
      testIgnore: "lcs-pass.spec.ts",
    },
    {
      name: "lcs-pass",
      testMatch: "lcs-pass.spec.ts",
      use: {
        baseURL: "http://localhost:3015",
        ...devices["Desktop Chrome"],
      },
    },
  ],
  webServer: [
    {
      command: "npm run start",
      url: "http://localhost:3000",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        ...process.env,
        PAYMENT_DRIVER: "stub",
        AUTH_URL: "http://localhost:3000",
        LCS_PASS_SYNC_ENABLED: "",
        LCS_PASS_S2S_READ_ENABLED: "",
      },
    },
    {
      command: "npx tsx e2e/lcs-pass-stack.ts",
      url: "http://localhost:3015",
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: {
        ...process.env,
        PAYMENT_DRIVER: "stub",
      },
    },
  ],
});
