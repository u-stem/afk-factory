// ワーカーが書き出した計測データ（fragment.ts）を読んで、1つに合わせる。

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { type CoverageMapData, createCoverageMap } from "istanbul-lib-coverage";
import { z } from "zod";

import type { Fragment } from "./fragment";

function isCoverageData(value: unknown): value is CoverageMapData {
  return typeof value === "object" && value !== null;
}

const fragmentSchema = z.object({
  instrumentedFiles: z.number(),
  data: z.custom<CoverageMapData>(isCoverageData).nullable(),
});

/**
 * フォルダの中の計測データを、すべて読む。
 *
 * @param dir 書き出し先のフォルダ。
 * @returns 読んだ計測データ。書きかけのファイル（`.tmp`）は読まない。
 */
export function readFragments(dir: string): Fragment[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) =>
      fragmentSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8"))),
    );
}

/**
 * 複数のグローバルの計測データを、1つに合わせる。
 *
 * @param fragments 合わせる計測データ。
 * @returns 合わせたデータと、埋め込んだファイルの数の合計。
 *     計測用のコードが1度も動かなかったときは、データが null になる。
 */
export function mergeFragments(fragments: Fragment[]): Fragment {
  const coverageMap = createCoverageMap({});
  let instrumentedFiles = 0;
  let hasData = false;
  for (const fragment of fragments) {
    instrumentedFiles += fragment.instrumentedFiles;
    if (fragment.data === null) continue;
    hasData = true;
    coverageMap.merge(fragment.data);
  }
  return { instrumentedFiles, data: hasData ? coverageMap.toJSON() : null };
}
