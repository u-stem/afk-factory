/**
 * PR 前のレビューの指示文かモデルの違う2通りを、過去に見落とした欠陥で比べる道具。`bun run review:bench` で動かす。
 *
 * 本物の Claude を起こし、費用がかかる。CI と `bun run check` では流さない。
 * 使い方と、結果の読み方は docs/development/review-bench.md にある。
 */

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { resolveFactoryDirs } from "@/server/infrastructure/data-dir";
import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";

import { type CompareArgs, parseBenchArgs } from "./args";
import { PROBLEMS } from "./problems";
import { readResult } from "./result";
import { runBench } from "./run";
import { tallyText } from "./tally";

const ROOT = resolve(import.meta.dir, "../..");

// 一時フォルダを消してから終わるシグナルと、その終了コード(シェルの慣例の 128 + シグナルの番号)。
const SIGNAL_EXIT_CODES = [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const;

// シグナルで終わるときは `finally` が動かないので、ここで子を止めて、一時フォルダを消す。
// 子は別のプロセスグループで動くので、シグナルは届かない。
function removeOnSignals(folder: string, registry: ProcessRegistry): void {
  for (const [signal, exitCode] of SIGNAL_EXIT_CODES) {
    process.on(signal, () => {
      registry.stopAll();
      rmSync(folder, { recursive: true, force: true });
      process.exit(exitCode);
    });
  }
}

async function compare(args: CompareArgs): Promise<void> {
  // エージェントは、リンクをたどった場所を知らせるので、先にたどっておく。
  const folder = mkdtempSync(join(realpathSync(tmpdir()), "afk-review-bench-"));
  const registry = createProcessRegistry();
  removeOnSignals(folder, registry);
  try {
    await runBench({
      args,
      problems: PROBLEMS,
      root: ROOT,
      workingTree: ROOT,
      folder,
      resultsDir: join(ROOT, "review-bench"),
      command: "claude",
      // ファクトリーのデータのうち、使うのはログインだけである。
      loginDir: resolveFactoryDirs(process.env, ROOT, homedir()).login,
      registry,
      log: (text) => console.log(text),
    });
  } finally {
    // 片方の失敗で終わるときに、もう片方のエージェントを残さない。
    registry.stopAll();
    rmSync(folder, { recursive: true, force: true });
  }
}

try {
  const args = parseBenchArgs(Bun.argv.slice(2));
  if (args.kind === "tally") {
    console.log(tallyText(await readResult(args.file)));
  } else {
    await compare(args);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
