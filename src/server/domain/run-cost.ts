import type { AgentApiCall } from "@/server/domain/agent-telemetry";

/**
 * 1回の起動の、同じモデルと同じ effort の呼び出しを足したもの。
 *
 * 読むための内訳で、実行の費用と予算と判断の元ではない。数と名前は、送り手が書いたもので、欠けることも、偽ることもある。
 */
export type CallTotal = {
  /** モデルの名前。知らされなかった呼び出しと、組の上限を超えてまとめた分は null。 */
  readonly model: string | null;
  /** 実際に使われた effort。知らされなかった呼び出しと、組の上限を超えてまとめた分は null。 */
  readonly effort: string | null;
  /** 依頼の記録(`request`)の数。 */
  readonly requests: number;
  /** 失敗の記録(`error`)の数。 */
  readonly failures: number;
  /** 依頼の費用の合計(100万分の1米ドル)。費用を持つ依頼がないか、合計が安全な整数を超えたら null で、0 と区別する。 */
  readonly costMicros: number | null;
};

/**
 * 1回の起動の集計が持つ、組の数の上限。
 *
 * 名前は送り手が書くので、作り話の名前で行を膨らませないための歯止めである。
 */
export const CALL_TOTALS_MAX = 16;

type Group = Pick<CallTotal, "model" | "effort"> & {
  readonly calls: readonly AgentApiCall[];
};

/**
 * 1回の起動の呼び出しの記録を、モデルと effort の組ごとに足す。
 *
 * 組が上限(`CALL_TOTALS_MAX`)を超えたら、費用の高い組を残し、残りを、モデルも effort も null の1つにまとめる。数と費用の合計は変わらない。
 * まとめた分も、上限の数に入れる。
 *
 * @param calls 1つの起動の記録。
 * @returns 費用の高い順の集計。費用の分からない組は後ろで、同じ費用なら、先に呼んだ組が先。記録がなければ空。
 */
export function callTotalsOf(
  calls: readonly AgentApiCall[],
): readonly CallTotal[] {
  const groups = groupsOf(calls).sort((a, b) => costRank(b) - costRank(a));
  if (groups.length <= CALL_TOTALS_MAX) return groups.map(totalOf);
  // 名前のない組は、まとめた分と見分けられないので、いつも一緒にまとめる。
  const kept = groups
    .filter(({ model, effort }) => model !== null || effort !== null)
    .slice(0, CALL_TOTALS_MAX - 1);
  const rest = groups.filter((group) => !kept.includes(group));
  return [
    ...kept,
    { model: null, effort: null, calls: rest.flatMap((group) => group.calls) },
  ]
    .sort((a, b) => costRank(b) - costRank(a))
    .map(totalOf);
}

function groupsOf(calls: readonly AgentApiCall[]): Group[] {
  const groups = new Map<string, Group & { calls: AgentApiCall[] }>();
  for (const call of calls) {
    const { model, effort } = call;
    const key = JSON.stringify([model, effort]);
    const found = groups.get(key);
    if (found === undefined) groups.set(key, { model, effort, calls: [call] });
    else found.calls.push(call);
  }
  return [...groups.values()];
}

// 並べるための費用。分からない組は、費用が 0 の組より後ろに置く。
function costRank(group: Group): number {
  return totalOf(group).costMicros ?? -1;
}

function totalOf({ model, effort, calls }: Group): CallTotal {
  const requests = calls.filter((call) => call.kind === "request");
  const costs = requests.flatMap(({ costUsdMicros }) =>
    costUsdMicros === null ? [] : [costUsdMicros],
  );
  const cost = costs.reduce((sum, micros) => sum + micros, 0);
  return {
    model,
    effort,
    requests: requests.length,
    failures: calls.length - requests.length,
    costMicros: costs.length > 0 && Number.isSafeInteger(cost) ? cost : null,
  };
}
