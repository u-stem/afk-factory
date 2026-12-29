import type { ShareBar } from "@/client/features/stats/lib/share-bar";
import { ratioBar, ratioParts } from "@/client/features/stats/lib/stat-format";

/** 見比べる表の列。 */
export type CompareColumn = {
  readonly id: string;
  readonly label: string;
};

/** 見比べる表の値1つ。 */
export type CompareCell = {
  /** 値の列の `id`。 */
  readonly id: string;
  readonly text: string;
  /** 割合の裏づけの数(`18 / 109`)。値の横に、小さく添える。数だけの値は持たない。 */
  readonly counts?: string | undefined;
  /** 値の下に引く棒。百分率の値だけが持つ(`ratioBar`)。 */
  readonly bar?: ShareBar | undefined;
};

/** 見比べる表の行。`cells` は、列と同じ順の値である。 */
export type CompareRow = {
  readonly id: string;
  readonly label: string;
  readonly cells: readonly CompareCell[];
};

/** 区分(行)ごとの割合を、棒の長さで見比べる表。部品は `CompareTableView` である。 */
export type CompareTable = {
  readonly title: string;
  /** 行の名前の列の名前。画面には出さず、読み上げだけが読む。 */
  readonly rowHeader: string;
  readonly columns: readonly CompareColumn[];
  readonly rows: readonly CompareRow[];
};

/**
 * 数だけの値を作る。
 *
 * @param id 列の `id`。
 * @param count 数。
 * @returns 表の値。
 */
export function countCell(id: string, count: number): CompareCell {
  return { id, text: String(count) };
}

/**
 * 割合の値を作る。割合、裏づけの数、棒を持つ。分母が小さければ、数だけにする(`ratioParts`、`ratioBar`)。
 *
 * @param id 列の `id`。
 * @param ratio 割合の分子と分母。
 * @returns 表の値。
 */
export function ratioCell(
  id: string,
  ratio: { readonly numerator: number; readonly denominator: number },
): CompareCell {
  return {
    id,
    ...ratioParts(ratio),
    bar: ratioBar(ratio),
  };
}
