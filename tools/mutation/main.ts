/**
 * 変えた `src/server/` の行にミューテーションテストを流し、報告を書く道具。
 *
 * 環境変数の `AFK_MUTATION_BASE`(起点のコミット)と `AFK_MUTATION_REPORT`(報告の場所)を読む。
 * 使い方と決まりは docs/development/testing.md の「ミューテーションテスト」にある。
 */

import { runMutation } from "./run";
import { startStryker } from "./stryker";
import { startTypecheck } from "./typecheck";

// 起動から終わりまでの上限。ファクトリーが止める5分より短くして、自分で片づけて終わる。
const TIME_LIMIT_MS = 4 * 60 * 1000;
// 後片づけと書き出しに残す時間。
const CLEANUP_MS = 15 * 1000;

// シグナルで終わったときの、シェルの慣例の終了コード(128 + シグナルの番号)。
const SIGNAL_EXIT_CODES = [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const;

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set.`);
  }
  return value;
}

async function main(): Promise<number> {
  const stop = new AbortController();
  let exitCode = 1;
  for (const [name, code] of SIGNAL_EXIT_CODES) {
    process.on(name, () => {
      exitCode = code;
      stop.abort();
    });
  }
  try {
    await runMutation({
      // 道具の場所ではなく、流したフォルダの木を調べる。
      root: process.cwd(),
      base: required("AFK_MUTATION_BASE"),
      reportPath: required("AFK_MUTATION_REPORT"),
      // `performance.now()` は、このプロセスの起動から数える。
      timeoutMs: TIME_LIMIT_MS - CLEANUP_MS - performance.now(),
      signal: stop.signal,
      startStryker,
      startTypecheck,
    });
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return exitCode;
  }
}

process.exitCode = await main();
