// ワーカーが書き出した計測データ（fragment.ts）を読んで、1つに合わせる。

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { type CoverageMapData, createCoverageMap } from "istanbul-lib-coverage";
import { z } from "zod";

import { type Fragment, isCoverageData } from "./fragment";

/** 書き出したファイルの名前（拡張子なし）と、その中身。 */
export type NamedFragment = { name: string; fragment: Fragment };

type Merged = Fragment & {
  /** 計測データの失敗の理由。1つも無ければ空。 */
  errors: string[];
};

const fragmentSchema = z.object({
  instrumentedFiles: z.number(),
  data: z.custom<CoverageMapData>(isCoverageData).nullable(),
});

const EXTENSION = ".json";

/**
 * フォルダの中の計測データを、すべて読む。
 *
 * @param dir 書き出し先のフォルダ。
 * @returns 読んだ計測データ。書きかけのファイル（`.tmp`）は読まない。
 */
export function readFragments(dir: string): NamedFragment[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith(EXTENSION))
    .map((file) => ({
      name: file.slice(0, -EXTENSION.length),
      fragment: fragmentSchema.parse(
        JSON.parse(readFileSync(join(dir, file), "utf8")),
      ),
    }));
}

/**
 * 複数のグローバルの計測データを、1つに合わせる。
 *
 * 次の2つは、失敗にする。
 * - 計測データが1つも無い。テストのファイルが1つでも走れば、必ず1つは書かれるため。
 * - 計測用のコードを埋め込んだのに、データが無い。1つの断片ごとに調べる。
 *   `src/` を1つも読まなかった断片（埋め込んだ数が0）は、データが無くても正常である。
 *
 * @param fragments 合わせる計測データ。
 * @returns 合わせたデータと、埋め込んだファイルの数の合計と、失敗の理由。
 *     計測用のコードが1度も動かなかったときは、データが null になる。
 */
export function mergeFragments(fragments: NamedFragment[]): Merged {
  const errors: string[] = [];
  if (fragments.length === 0) {
    errors.push(
      "No coverage data was written: the tests ended without running the coverage preload",
    );
  }

  const coverageMap = createCoverageMap({});
  let instrumentedFiles = 0;
  let hasData = false;
  for (const { name, fragment } of fragments) {
    instrumentedFiles += fragment.instrumentedFiles;
    if (fragment.data === null) {
      if (fragment.instrumentedFiles > 0) {
        errors.push(
          `Coverage data is missing in ${name}: ${fragment.instrumentedFiles} files were instrumented but none recorded`,
        );
      }
      continue;
    }
    hasData = true;
    coverageMap.merge(fragment.data);
  }
  return {
    instrumentedFiles,
    data: hasData ? coverageMap.toJSON() : null,
    errors,
  };
}
