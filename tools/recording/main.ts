/**
 * 見本の画面で台本を流し、録画か画像を残す道具。`.afktory/config.json` の `recording` のコマンドである。
 *
 * 環境変数の `AFK_RECORDING_SCRIPT`(台本)と、次のどちらかを読む。どれも絶対パスである。
 *
 * - `AFK_SCREENSHOTS_DIR`: 画像を書くフォルダ。あれば、録画はせずに、台本の `screens` を撮る
 * - `AFK_RECORDING_OUTPUT`: 録画を書くファイル
 *
 * 台本の形と使い方は docs/development/preview.md の「操作を録画する」と「画面を2つの幅で撮る」にある。
 */

import { record } from "./record";
import { captureScreens } from "./screenshots";
import { loadScreens, loadScript } from "./script";
import { createStopSignal, unlessStopped } from "./stop-signal";

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set.`);
  }
  return value;
}

// 台本を読む待ちは、`unlessStopped` で包む。台本の最上位の `await` が終わらなくても、止められるようにするため。
async function runRecording(signal: AbortSignal): Promise<void> {
  const output = required("AFK_RECORDING_OUTPUT");
  const script = await unlessStopped(
    signal,
    loadScript(required("AFK_RECORDING_SCRIPT")),
  );
  await record({ script, output, signal });
  const mib = (Bun.file(output).size / 1024 / 1024).toFixed(1);
  console.log(`Recorded ${output} (${mib} MiB)`);
}

async function runScreenshots(signal: AbortSignal): Promise<void> {
  const folder = required("AFK_SCREENSHOTS_DIR");
  const screens = await unlessStopped(
    signal,
    loadScreens(required("AFK_RECORDING_SCRIPT")),
  );
  await captureScreens({ screens, folder, signal });
  console.log(`Captured ${screens.length} screens in ${folder}`);
}

async function main(): Promise<number> {
  const signal = createStopSignal(process);
  try {
    await (process.env["AFK_SCREENSHOTS_DIR"] === undefined
      ? runRecording(signal)
      : runScreenshots(signal));
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return 1;
  }
}

// 台本が残したタイマーなどを待たずに終わる。
process.exit(await main());
