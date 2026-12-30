import { formatUsd } from "@/shared/duration";

/** 費用(米ドル)を持つ、並びの1件。欄を持たない古いサーバーの応答では undefined で、0 として足す。 */
type Costed = { readonly costUsd?: number | undefined };

// 丸める前の値で足す。1件ずつ丸めてから足すと、件数の分だけずれるため。
const sumOf = (items: readonly Costed[]): number =>
  items.reduce((sum, { costUsd = 0 }) => sum + costUsd, 0);

/**
 * 見出しに添える、その見出しの下に並ぶものの費用の合計。画面と `afktory show` が使う。
 *
 * @param items 見出しの下に並ぶもののすべて。
 * @returns 「合計 $56.43」の形の文。四捨五入して $0.00 になれば undefined。
 */
export function totalCostText(items: readonly Costed[]): string | undefined {
  const total = formatUsd(sumOf(items));
  return total === formatUsd(0) ? undefined : `合計 ${total}`;
}

/**
 * 実行の並びの見出しに添える、費用の合計。
 *
 * どれかの実行の金額と同じなら出さない。実行の行がもう出しているので、同じ金額が2か所に並ぶため。実行が1回だけのタスクが、これに当たる。
 *
 * @param runs タスクの実行のすべて。
 * @returns 「合計 $18.14」の形の文。出さないときは undefined。
 */
export function runsTotalCostText(
  runs: readonly { readonly costUsd: number }[],
): string | undefined {
  const total = formatUsd(sumOf(runs));
  return runs.some(({ costUsd }) => formatUsd(costUsd) === total)
    ? undefined
    : totalCostText(runs);
}
