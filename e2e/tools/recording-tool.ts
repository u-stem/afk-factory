/**
 * 録画と撮影のコマンド(`tools/recording/main.ts`)を、子のプロセスで流す。`e2e/tools/` のテストが使う。
 */

import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test as base } from "@e2e/fixtures";

const REPO_ROOT = join(import.meta.dir, "..", "..");

/** テストごとの一時フォルダを渡す `test`。 */
export const test = base.extend<{ folder: string }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
  folder: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), "afk-rec-"));
    await use(folder);
    await rm(folder, { recursive: true, force: true });
  },
});

/**
 * コマンドを流し、終わるのを待つ。
 *
 * @param folder テストの一時フォルダ。コマンドの一時フォルダも、この中に向ける。
 * @param script 台本の中身。
 * @param env 録画か画像の書き先を伝える環境変数。
 * @param stopAt 渡すと、台本がこのファイルを書いたときに、SIGTERM で止める。
 * @returns 標準エラー、終了コード、終わった後に残った一時ファイルの名前。
 */
export async function runTool(
  folder: string,
  script: string,
  env: Record<string, string>,
  stopAt?: string,
) {
  const temporary = join(folder, "tmp");
  await mkdir(temporary);
  const scriptPath = join(folder, "recording-script.ts");
  await Bun.write(scriptPath, script);
  const child = Bun.spawn(
    [process.execPath, "--no-install", "tools/recording/main.ts"],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        TMPDIR: temporary,
        AFK_RECORDING_SCRIPT: scriptPath,
        ...env,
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
  return { errors, exitCode, left };
}

/**
 * docs/development/preview.md の、台本の例を読む。
 *
 * @param containing 読む例に含まれる文字列。
 * @returns 例の台本の中身。
 */
export async function exampleScript(containing: string): Promise<string> {
  const text = await Bun.file(
    join(REPO_ROOT, "docs/development/preview.md"),
  ).text();
  for (const [, example = ""] of text.matchAll(/^```ts\n([\s\S]*?)^```$/gm)) {
    if (example.includes(containing)) return example;
  }
  throw new Error(`No example script with "${containing}" in preview.md`);
}
