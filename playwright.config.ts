/**
 * Playwright の設定。`bun run e2e` で動かす。決まりと限界は docs/development/e2e.md にある。
 */

import { defineConfig, devices } from "@playwright/test";

import type { TestOptions } from "./e2e/fixtures";

export default defineConfig<TestOptions>({
  testDir: "e2e",
  // `bun test` が `*.spec.ts` を拾うので、`*.e2e.ts` にする。
  testMatch: "**/*.e2e.ts",
  globalSetup: "./e2e/global-setup.ts",
  // サーバーと DB は、`globalSetup` が1つ起こし、全ワーカーで共有する。
  // 共有のサーバーを使うテストは、サーバーの状態を変えない(開いて読む、実行のボタンまでは押さない)。そのため、ワーカーを並べても、互いに影響しない。
  // CI のランナーは4コアである。手元の測定では、約460のテストが、1つのとき 2.4 分、4つのとき 1 分前後だった。
  // 状態を変えるテスト(送る、書く)は、自分のサーバーを起こす(`e2e/pipeline/`、`e2e/flows/` など)。共有のサーバーには書かない。
  workers: 4,
  // ファイル単位ではなく、テスト単位で配る。パスごとのテストが1つのファイルに並ぶため。
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  // 必須の check でも、やり直さない。画面の不具合が、揺れとして見つかることがあり、やり直すと隠れるため。
  // 揺れるテストは、CI が、変えたファイルを繰り返して、マージの前に探す。見逃すこともある(docs/development/e2e.md の「変えたテストの繰り返し」)。
  retries: 0,
  reporter: process.env["CI"]
    ? [["list"], ["html", { open: "never" }]]
    : "list",
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    // 広い画面と明るいテーマ。すべてのテストを流す。
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // 試し: 画面のない版の Chrome ではなく、ふだん使うものと同じ Chrome で動かす。
        ...(process.env["HANG_VARIANT"] === "real-chrome"
          ? { channel: "chromium" }
          : {}),
        ...(process.env["HANG_VARIANT"] === "no-best-effort"
          ? { launchOptions: { args: ["--disable-best-effort-tasks"] } }
          : {}),
        ...(process.env["HANG_VARIANT"] === "one-raster"
          ? { launchOptions: { args: ["--num-raster-threads=1"] } }
          : {}),
        ...(process.env["HANG_VARIANT"] === "reduced-motion"
          ? { contextOptions: { reducedMotion: "reduce" as const } }
          : {}),
      },
    },
    // スマホの幅と暗いテーマ。見本のすべての画面を開き、ページが横にはみ出さないことも確かめる。
    // テーマは、OS の設定に従う(`system`)。描画前のスクリプトが、暗い OS の設定から `dark` を当てる。
    {
      name: "narrow-dark",
      testMatch: "**/routes.e2e.ts",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        colorScheme: "dark",
        checkOverflow: true,
      },
    },
  ],
});
