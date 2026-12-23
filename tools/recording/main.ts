/**
 * 見本の画面で台本の操作を流し、録画を残す道具。`.afk-factory/config.json` の `recording` のコマンドである。
 *
 * 環境変数の `AFK_RECORDING_SCRIPT`(台本)と `AFK_RECORDING_OUTPUT`(録画を書くファイル)を読む。どちらも絶対パスである。
 * 台本の形と使い方は docs/development/preview.md の「操作を録画する」にある。
 */

import { record } from "./record";
import { loadScript } from "./script";
import { createStopSignal, unlessStopped } from "./stop-signal";

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set.`);
  }
  return value;
}

async function main(): Promise<number> {
  const signal = createStopSignal(process);
  try {
    const output = required("AFK_RECORDING_OUTPUT");
    // 台本の最上位の `await` が終わらなくても、止められるようにする。
    const script = await unlessStopped(
      signal,
      loadScript(required("AFK_RECORDING_SCRIPT")),
    );
    await record({ script, output, signal });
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
