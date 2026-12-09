// run.ts が、ワーカーの書き出し先として使うフォルダの作成と後始末。

import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const RUN_DIR_PREFIX = "run-";

/** 中断などで残った書き出し先を、消してよいとみなす古さ。 */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * 古い書き出し先を消す。
 *
 * @param parent 書き出し先を並べるフォルダ。
 * @param now 現在の時刻（ミリ秒）。
 */
export function removeStaleRunDirs(parent: string, now: number) {
  for (const name of readdirSync(parent)) {
    if (!name.startsWith(RUN_DIR_PREFIX)) continue;
    const path = join(parent, name);
    try {
      if (now - statSync(path).mtimeMs > STALE_AFTER_MS) {
        rmSync(path, { recursive: true, force: true });
      }
    } catch {
      // 並行して動く別の実行が、先に消したときは、何もしない。
    }
  }
}

/**
 * 実行ごとの、新しい書き出し先を作る。
 * 前の実行や、並行して動く別の実行のデータが混ざらない。
 *
 * @param parent 書き出し先を並べるフォルダ。なければ作る。
 * @param now 現在の時刻（ミリ秒）。古い書き出し先を消す基準になる。
 * @returns 作ったフォルダの絶対パス。
 */
export function createRunDir(parent: string, now: number): string {
  mkdirSync(parent, { recursive: true });
  removeStaleRunDirs(parent, now);
  return mkdtempSync(join(parent, RUN_DIR_PREFIX));
}
