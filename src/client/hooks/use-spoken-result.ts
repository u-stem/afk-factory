import { useState } from "react";

/** 読み上げる文。`key` は、知らせごとに替わる値で、同じ文が続いても知らせ直すために使う。 */
export type SpokenResult = {
  readonly key: number;
  readonly text: string;
};

/**
 * 最後の結果から、読み上げる文を決める。知らせごとに、知らせた描画で1度だけ決める。
 *
 * 結果から引き続けると、後で一覧が替わったときに文が替わり、知らせたことを読み上げ直してしまう。
 * 文は、結果の `key` が替わったときだけ作り直す。
 *
 * @param lastResult 最後の結果。まだなければ undefined。`key` は、結果ごとに増える。
 * @param textOf 結果から、読み上げる文を作る関数。結果を受け取った描画の値(読み直した一覧など)から作ってよい。
 * @returns 読み上げる文。結果がまだなければ undefined。
 */
export function useSpokenResult<Result extends { readonly key: number }>(
  lastResult: Result | undefined,
  textOf: (result: Result) => string,
): SpokenResult | undefined {
  const [spoken, setSpoken] = useState<SpokenResult | undefined>(undefined);
  if (lastResult !== undefined && spoken?.key !== lastResult.key) {
    setSpoken({ key: lastResult.key, text: textOf(lastResult) });
  }
  return spoken;
}
