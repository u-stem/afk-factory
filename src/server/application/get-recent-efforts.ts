import type { RunLaunchRepository } from "@/server/application/ports/run-launch-repository";

/** 1つのモデルの、effort を頼まなかった起動で最近使われた effort。 */
type RecentEffort = {
  /** モデルの完全な名前。 */
  readonly model: string;
  readonly effort: string;
};

export type GetRecentEfforts = () => readonly RecentEffort[];

// さかのぼる起動の数の上限。
const RECENT_LAUNCHES = 200;

// 返すモデルの数の上限。設定の欄の下の1文に並べて読める数にする。
const RECENT_MODELS = 3;

/**
 * effort を頼まなかった最近の起動で、実際に使われた effort を、モデルごとに返すユースケースを作る。
 *
 * モデルごとに分けるのは、Claude Code の既定の effort が、モデルによって違いうるため。
 * モデルか effort の分からない記録は、推測せずに外す。
 * 記録は送り手が書いたもので、偽れる。見せるためだけに使い、判断の元にしない。
 *
 * @param deps 起動の記録の保存先。
 * @returns モデルごとの最新の値を返す関数。最近使った順で、`RECENT_MODELS` 件まで。1つの起動の中で同じモデルに複数の値があれば、費用の高い方を使う。
 */
export function createGetRecentEfforts(deps: {
  readonly runLaunches: Pick<
    RunLaunchRepository,
    "listRecentTotalsWithoutEffort"
  >;
}): GetRecentEfforts {
  return () => {
    const efforts = new Map<string, string>();
    // 起動は新しい順、集計は費用の高い順(`callTotalsOf`)に並ぶので、モデルごとに、最初に出た値を取る。
    const totals = deps.runLaunches
      .listRecentTotalsWithoutEffort(RECENT_LAUNCHES)
      .flat();
    for (const { model, effort } of totals) {
      if (model === null || effort === null || efforts.has(model)) continue;
      efforts.set(model, effort);
    }
    return [...efforts]
      .slice(0, RECENT_MODELS)
      .map(([model, effort]) => ({ model, effort }));
  };
}
