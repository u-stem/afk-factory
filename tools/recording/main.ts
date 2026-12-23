/**
 * 見本の画面で台本の操作を流し、録画を残す道具。`.afk-factory/config.json` の `recording` のコマンドである。
 *
 * 環境変数の `AFK_RECORDING_SCRIPT`(台本)と `AFK_RECORDING_OUTPUT`(録画を書くファイル)を読む。どちらも絶対パスである。
 * 台本の形と使い方は docs/development/preview.md の「操作を録画する」にある。
 */

import { RECORDING_LIMITS } from "@/server/domain/recording";

import { record } from "./record";
import { loadScript } from "./script";

// ファクトリーが止める時間より短くして、自分で片づけて終わる。SIGKILL で止められると、見本の一時フォルダが残る。
const CLEANUP_MS = 20_000;
const TIME_LIMIT_MS = RECORDING_LIMITS.capMs - CLEANUP_MS;

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set.`);
  }
  return value;
}

async function main(): Promise<number> {
  const stop = new AbortController();
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(name, () => stop.abort(new Error(`Stopped by ${name}.`)));
  }
  setTimeout(
    () => stop.abort(new Error(`Not finished in ${TIME_LIMIT_MS / 1000} s.`)),
    TIME_LIMIT_MS,
  );
  try {
    const output = required("AFK_RECORDING_OUTPUT");
    const script = await loadScript(required("AFK_RECORDING_SCRIPT"));
    await record({ script, output, signal: stop.signal });
    const mib = (Bun.file(output).size / 1024 / 1024).toFixed(1);
    console.log(`Recorded ${output} (${mib} MiB)`);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return 1;
  }
}

// 台本が残したタイマーなどを待たずに終わる。
process.exit(await main());
