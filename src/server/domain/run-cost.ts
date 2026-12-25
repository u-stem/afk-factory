import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import type { LaunchLabel } from "@/server/domain/work-log";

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
 * 1回の起動の集計と、内訳の1つの工程が持つ、組の数の上限。
 *
 * 名前は送り手が書くので、作り話の名前で行を膨らませないための歯止めである。
 */
export const CALL_TOTALS_MAX = 16;

type Group = Pick<CallTotal, "model" | "effort"> & {
  readonly totals: readonly CallTotal[];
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
  return mergedTotals(calls.map(totalOfCall));
}

// 1回の呼び出しを、集計の形にする。
function totalOfCall(call: AgentApiCall): CallTotal {
  const { model, effort } = call;
  return call.kind === "request"
    ? {
        model,
        effort,
        requests: 1,
        failures: 0,
        costMicros: call.costUsdMicros,
      }
    : { model, effort, requests: 0, failures: 1, costMicros: null };
}

// 同じ組を足し、費用の高い順に、上限までにまとめる。決まりは `callTotalsOf` にある。
function mergedTotals(totals: readonly CallTotal[]): readonly CallTotal[] {
  const groups = groupsOf(totals).sort((a, b) => costRank(b) - costRank(a));
  if (groups.length <= CALL_TOTALS_MAX) return groups.map(totalOf);
  // 名前のない組は、まとめた分と見分けられないので、いつも一緒にまとめる。
  const kept = groups
    .filter(({ model, effort }) => model !== null || effort !== null)
    .slice(0, CALL_TOTALS_MAX - 1);
  const rest = groups.filter((group) => !kept.includes(group));
  return [
    ...kept,
    {
      model: null,
      effort: null,
      totals: rest.flatMap((group) => group.totals),
    },
  ]
    .sort((a, b) => costRank(b) - costRank(a))
    .map(totalOf);
}

function groupsOf(totals: readonly CallTotal[]): Group[] {
  const groups = new Map<string, Group & { totals: CallTotal[] }>();
  for (const total of totals) {
    const { model, effort } = total;
    const key = JSON.stringify([model, effort]);
    const found = groups.get(key);
    if (found === undefined) {
      groups.set(key, { model, effort, totals: [total] });
    } else found.totals.push(total);
  }
  return [...groups.values()];
}

// 並べるための費用。分からない組は、費用が 0 の組より後ろに置く。
function costRank(group: Group): number {
  return costOf(group.totals) ?? -1;
}

function totalOf({ model, effort, totals }: Group): CallTotal {
  return {
    model,
    effort,
    requests: totals.reduce((sum, { requests }) => sum + requests, 0),
    failures: totals.reduce((sum, { failures }) => sum + failures, 0),
    costMicros: costOf(totals),
  };
}

// 費用の合計(100万分の1米ドル)。費用を持つ集計がないか、合計が安全な整数を超えたら null。
function costOf(totals: readonly CallTotal[]): number | null {
  const costs = totals.flatMap(({ costMicros }) =>
    costMicros === null ? [] : [costMicros],
  );
  const cost = costs.reduce((sum, micros) => sum + micros, 0);
  return costs.length > 0 && Number.isSafeInteger(cost) ? cost : null;
}

/** 内訳の1つの工程の、同じモデルと同じ effort の分。 */
type CostPart = Pick<CallTotal, "model" | "effort"> & {
  /** 費用(米ドル)。記録がなければ null で、0 と区別する。 */
  readonly costUsd: number | null;
};

/** 内訳の1つの工程。同じ名前の起動を、すべての回にわたって足したもの。 */
type CostStep = {
  /** 起動の名前。人に見せる工程名は、画面と CLI が決める。 */
  readonly label: LaunchLabel;
  /** 費用(米ドル)。記録がなければ null で、0 と区別する。 */
  readonly costUsd: number | null;
  /** モデルと effort の組。費用の高い順。記録が1件もなければ空。 */
  readonly parts: readonly CostPart[];
};

/**
 * 実行の費用の、工程ごとの内訳。
 *
 * 読むためのもので、実行の費用(`runs.cost_usd`)と予算と判断の元ではない。
 */
export type CostBreakdown = {
  /** 最初に起動した順の工程。1つ以上。 */
  readonly steps: readonly CostStep[];
  /** 実行の費用のうち、内訳に記録のない分(米ドル)。なければ null。 */
  readonly unrecordedUsd: number | null;
};

const MICROS_PER_USD = 1_000_000;

// 内訳に足りない分として出す下限($0.01)。これより小さい差は、丸めの差とみなす。
const UNRECORDED_MIN_MICROS = 10_000;

/**
 * 起動ごとの集計を、工程(起動の名前)ごとにまとめる。
 *
 * 足りない分は、どの工程にも足さず、`unrecordedUsd` に分ける。集計が実行の費用を超えても、負の値にしない。
 *
 * @param launches 1つの実行の起動の記録。起動した順。
 * @param run `costUsd` は実行の費用(米ドル)。`running` は動いているかで、真なら、集計のない起動を外し、足りない分も出さない。終わっていない分と見分けられないため。
 * @returns 内訳。集計を持つ起動が1つもなければ null。
 */
export function costBreakdownOf(
  launches: readonly {
    readonly label: LaunchLabel;
    readonly callTotals: readonly CallTotal[] | null;
  }[],
  run: { readonly costUsd: number; readonly running: boolean },
): CostBreakdown | null {
  if (launches.every(({ callTotals }) => callTotals === null)) return null;
  const labels = [...new Set(launches.map(({ label }) => label))];
  const steps = labels.flatMap((label) => {
    const totals = launches
      .filter((launch) => launch.label === label)
      .map(({ callTotals }) => callTotals);
    // 終わった実行では、集計のない起動も、金額の記録がない工程として残す。
    return run.running && totals.every((total) => total === null)
      ? []
      : [
          stepOf(
            label,
            totals.flatMap((total) => total ?? []),
          ),
        ];
  });
  // 合計は、安全な整数を超えてもよい。実行の費用を超えたことさえ分かれば足りるため。
  const recorded = launches
    .flatMap(({ callTotals }) => callTotals ?? [])
    .reduce((sum, { costMicros }) => sum + (costMicros ?? 0), 0);
  const missing = Math.round(run.costUsd * MICROS_PER_USD) - recorded;
  return {
    steps,
    unrecordedUsd:
      run.running || missing < UNRECORDED_MIN_MICROS
        ? null
        : missing / MICROS_PER_USD,
  };
}

function stepOf(label: LaunchLabel, totals: readonly CallTotal[]): CostStep {
  return {
    label,
    costUsd: usdOf(costOf(totals)),
    parts: mergedTotals(withoutBareTotals(totals)).map(
      ({ model, effort, costMicros }) => ({
        model,
        effort,
        costUsd: usdOf(costMicros),
      }),
    ),
  };
}

// 費用も effort もない集計は、同じモデルで effort のある集計があれば落とす。失敗の記録だけで、混ざった工程に見せないため。
// 画面と CLI が表示名で足した後の写しが、`src/shared/run-cost-text.ts` にある。揃っていることは、`run-cost-server-parity.small.test.ts` が確かめる。
function withoutBareTotals(totals: readonly CallTotal[]): readonly CallTotal[] {
  const named = new Set(
    totals.flatMap(({ model, effort }) => (effort === null ? [] : [model])),
  );
  return totals.filter(
    ({ model, effort, costMicros }) =>
      costMicros !== null || effort !== null || !named.has(model),
  );
}

function usdOf(micros: number | null): number | null {
  return micros === null ? null : micros / MICROS_PER_USD;
}
