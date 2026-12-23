/**
 * 録画のコマンド(`tools/recording/main.ts`)が、文書の例の台本で、白くないコマから始まる録画を残すことと、
 * 台本が失敗しても、途中で止められても、ブラウザと見本を片づけて 0 以外で終わることを確かめる。
 * ページが見本の外を開かないことも確かめる。
 *
 * 本物の Chromium と ffmpeg が要るので、`bun test` ではなく、ここに置く。
 * 見本は、コマンドが自分で起こす。共有のサーバーは使わない。
 */

import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test as base } from "@e2e/fixtures";

import { RECORDING_LIMITS } from "@/server/domain/recording";

const REPO_ROOT = join(import.meta.dir, "..", "..");

const test = base.extend<{ folder: string }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
  folder: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), "afk-rec-"));
    await use(folder);
    await rm(folder, { recursive: true, force: true });
  },
});

// 最初のコマと比べるコマの時刻。文書の例の台本が、最初に止まっている間(`LOOK_MS`)に収める。
const LATER_SECONDS = 0.8;

test.describe.configure({ timeout: 90_000 });

// コマンドを流す。一時フォルダを `folder` の中に向け、終わった後に残ったものも返す。
// `stopAt` を渡すと、台本がそのファイルを書いたときに、SIGTERM で止める。
async function runCommand(folder: string, script: string, stopAt?: string) {
  const temporary = join(folder, "tmp");
  await mkdir(temporary);
  const scriptPath = join(folder, "recording-script.ts");
  const video = join(folder, "recording.webm");
  await Bun.write(scriptPath, script);
  const child = Bun.spawn(
    [process.execPath, "--no-install", "tools/recording/main.ts"],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        TMPDIR: temporary,
        AFK_RECORDING_SCRIPT: scriptPath,
        AFK_RECORDING_OUTPUT: video,
      },
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  const reading = new Response(child.stderr).text();
  if (stopAt !== undefined) {
    try {
      await expect
        .poll(() => Bun.file(stopAt).exists(), { timeout: 60_000 })
        .toBe(true);
    } finally {
      child.kill("SIGTERM");
    }
  }
  const [errors, exitCode] = await Promise.all([reading, child.exited]);
  // 見本の一時フォルダは見本が、ブラウザのプロファイルはブラウザが、終わった後に消える。
  const left = (await readdir(temporary)).filter((name) =>
    /^(afk-|playwright)/.test(name),
  );
  return { errors, exitCode, left, video };
}

// 文書の、台本の例を読む。
async function exampleScript(): Promise<string> {
  const text = await Bun.file(
    join(REPO_ROOT, "docs/development/preview.md"),
  ).text();
  const example = /^```ts\n([\s\S]*?)^```$/m.exec(text)?.[1];
  if (example === undefined) throw new Error("No example script in preview.md");
  return example;
}

test("the example script of the document is recorded from a painted screen", async ({
  folder,
  page,
}) => {
  const result = await runCommand(folder, await exampleScript());
  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);

  const bytes = Buffer.from(await Bun.file(result.video).arrayBuffer());
  expect(bytes.byteLength).toBeLessThan(RECORDING_LIMITS.maxBytes);
  await page.setContent(
    `<video muted src="data:video/webm;base64,${bytes.toString("base64")}"></video>`,
  );
  const video = page.locator("video");
  await expect
    .poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState))
    .toBeGreaterThanOrEqual(2);
  const { dark, changed } = await video.evaluate(
    async (node: HTMLVideoElement, laterSeconds) => {
      const canvas = document.createElement("canvas");
      canvas.width = node.videoWidth;
      canvas.height = node.videoHeight;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context === null) throw new Error("No 2d context");
      // サイドバーの右の、画面の本文の、点ごとの明るさ(0 から 255)を読む。
      const left = Math.round(canvas.width / 4);
      const read = () => {
        context.drawImage(node, 0, 0);
        const { data } = context.getImageData(
          left,
          0,
          canvas.width - left,
          canvas.height,
        );
        return Array.from({ length: data.length / 4 }, (_, index) => {
          const [red = 0, green = 0, blue = 0] = data.subarray(index * 4);
          return (red + green + blue) / 3;
        });
      };
      const first = read();
      await new Promise((resolve) => {
        node.addEventListener("seeked", resolve, { once: true });
        node.currentTime = laterSeconds;
      });
      const later = read();
      const share = (matches: (value: number, index: number) => boolean) =>
        first.filter(matches).length / first.length;
      return {
        dark: share((value) => value < 128),
        changed: share(
          (value, index) => Math.abs(value - (later[index] ?? 0)) > 48,
        ),
      };
    },
    LATER_SECONDS,
  );
  // 文字などの濃い点がある。白い画面のままなら、2つのコマは変わらない。
  expect(dark).toBeGreaterThan(0.005);
  // 描き終えてから録り始めていれば、台本が止まっている間に、絵は変わらない。
  expect(changed).toBeLessThan(0.005);
});

test("a script that leaves the preview opens nothing outside, and the preview is stopped", async ({
  folder,
}) => {
  let requests = 0;
  const outside = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => {
      requests += 1;
      return new Response("outside");
    },
  });
  try {
    const result = await runCommand(
      folder,
      `export default ({ page }) => page.goto("${outside.url.href}");`,
    );

    expect([requests, result.exitCode, result.left]).toEqual([0, 1, []]);
    expect(result.errors).toContain("ERR_FAILED");
  } finally {
    await outside.stop(true);
  }
});

test("a command stopped while it records closes the browser and stops the preview", async ({
  folder,
}) => {
  const started = join(folder, "started");
  const result = await runCommand(
    folder,
    `export default async ({ page }) => {
      await Bun.write(${JSON.stringify(started)}, "started");
      await page.waitForTimeout(600_000);
    };`,
    started,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([1, []]);
  expect(result.errors).toContain("Stopped by SIGTERM.");
});
