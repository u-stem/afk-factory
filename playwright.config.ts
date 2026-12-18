/**
 * Playwright の設定。`bun run e2e` で動かす。決まりと限界は docs/development/e2e.md にある。
 */

import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  // `bun test` が `*.spec.ts` を拾うので、`*.e2e.ts` にする。
  testMatch: "**/*.e2e.ts",
  globalSetup: "./e2e/global-setup.ts",
  // サーバーは、ワーカーごとに1つ起こす。ワーカーを1つにして、サーバーを1つにする。
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env["CI"]),
  // 揺れに早く気づくため、やり直さない。必須にするときに見直す。
  retries: 0,
  reporter: process.env["CI"]
    ? [["list"], ["html", { open: "never" }]]
    : "list",
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
