// `bun test --parallel` のワーカーが、自分の計測データを書き出す形。
// 書き出したものを1つに合わせて判定するのは run.ts（merge.ts と report.ts）である。
// ワーカーはファイルごとに読み込まれるので、ここは重い import を持たない。

import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CoverageMapData } from "istanbul-lib-coverage";

/** run.ts が、ワーカーの書き出し先のフォルダを渡すための環境変数の名前。 */
export const FRAGMENT_DIR_ENV = "COVERAGE_FRAGMENT_DIR";

/** 1つのグローバル（ワーカー、またはファイル）が集めた計測データ。 */
export type Fragment = {
  /** 計測用のコードを埋め込んだファイルの数。データが無いことの検出に使う。 */
  instrumentedFiles: number;
  /** istanbul の計測データ。計測用のコードが1度も動かなければ null。 */
  data: CoverageMapData | null;
};

/**
 * `globalThis.__coverage__` などの値が、istanbul の計測データの形かを調べる。
 * 中身までは調べない。計測用のコードが書いたものだけを渡す前提である。
 *
 * @param value 調べる値。
 */
export function isCoverageData(value: unknown): value is CoverageMapData {
  return typeof value === "object" && value !== null;
}

/**
 * 計測データを、フォルダの中のファイルに書き出す。
 *
 * @param dir 書き出し先のフォルダ。存在している必要がある。
 * @param id 書き出すグローバルを区別する名前。同じ名前で書くと上書きする。
 * @param fragment 書き出す計測データ。
 */
export function writeFragment(dir: string, id: string, fragment: Fragment) {
  const path = join(dir, `${id}.json`);
  // 合わせる側が書きかけのファイルを読まないよう、書き終えてから置く。
  const temporaryPath = `${path}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(fragment));
  renameSync(temporaryPath, path);
}
