import type { Run, WorkItemKind } from "@/shared/api-types";
import { formatUsd } from "@/shared/duration";
import { launchLabelOf } from "@/shared/launch-label";

type Breakdown = NonNullable<Run["costBreakdown"]>;
type Step = Breakdown["steps"][number];
type Part = Step["parts"][number];

/** 費用の内訳の、見出しと列の名前。 */
export const COST_BREAKDOWN_TEXTS = {
  heading: "費用の内訳",
  step: "工程",
  modelAndEffort: "モデルと effort",
  cost: "費用",
} as const;

// 実行の費用のうち、内訳に記録のない分の行の名前。
const UNRECORDED_LABEL = "内訳の記録なし";

// 値の記録がないときに書く語。$0.00 と見分けるため、金額の代わりにも書く。
const NOT_RECORDED = "記録なし";

/** 内訳の1行。 */
export type CostBreakdownRow = {
  /** `step` は工程、`part` は、混ざった工程の中の1つの組、`unrecorded` は、内訳に記録のない分。 */
  readonly kind: "step" | "part" | "unrecorded";
  /** 工程名。`part` の行では、組が入る工程の名前。 */
  readonly step: string;
  /** モデルと effort。混ざった工程の合計の行と、記録が1件もない工程の行と、`unrecorded` の行は null。 */
  readonly modelAndEffort: string | null;
  /** 金額。記録がなければ「記録なし」。 */
  readonly cost: string;
  /** 金額の記録があるか。画面が、「記録なし」を控えめな色にするのに使う。 */
  readonly hasCost: boolean;
};

/**
 * 実行の費用の内訳を、画面の表と `afkctl show` が、同じ工程名と数字で出す行にする。
 *
 * 表示名が同じ起動(レビューの項目の実装と検証など)は、1つの工程に足す。
 * 組が1つの工程は1行にし、混ざった工程は、合計の行の下に、組ごとの行を費用の高い順に続ける。
 *
 * @param breakdown 実行の応答の `costBreakdown`。
 * @param kind 作業項目の種別。工程名を決めるのに使う。
 * @returns 最初に起動した順の行。内訳に記録のない分があれば、最後に置く。
 */
export function costBreakdownRows(
  breakdown: Breakdown,
  kind: WorkItemKind,
): readonly CostBreakdownRow[] {
  const steps = new Map<string, Step[]>();
  for (const step of breakdown.steps) {
    const name = launchLabelOf(step.label, kind);
    steps.set(name, [...(steps.get(name) ?? []), step]);
  }
  return [
    ...[...steps].flatMap(([step, same]) => stepRows(step, same)),
    ...(breakdown.unrecordedUsd === null
      ? []
      : [
          {
            kind: "unrecorded" as const,
            step: UNRECORDED_LABEL,
            modelAndEffort: null,
            ...costFields(breakdown.unrecordedUsd),
          },
        ]),
  ];
}

// 表示名が同じ工程をまとめた行。
function stepRows(step: string, same: readonly Step[]): CostBreakdownRow[] {
  const partRows = mergedParts(same.flatMap(({ parts }) => parts)).map(
    (part) => ({
      kind: "part" as const,
      step,
      modelAndEffort: partText(part),
      ...costFields(part.costUsd),
    }),
  );
  const [only, ...others] = partRows;
  if (only !== undefined && others.length === 0) {
    return [{ ...only, kind: "step" }];
  }
  return [
    {
      kind: "step",
      step,
      modelAndEffort: null,
      ...costFields(sumOf(same.map(({ costUsd }) => costUsd))),
    },
    ...partRows,
  ];
}

// 同じモデルと effort の組を足し、費用の高い順に並べる。
// 組の数は、サーバーが起動の名前ごとに絞っているので、ここでは絞らない。
function mergedParts(parts: readonly Part[]): readonly Part[] {
  const groups = new Map<string, Part>();
  for (const part of withoutBareParts(parts)) {
    const { model, effort, costUsd } = part;
    const key = JSON.stringify([model, effort]);
    const known = groups.get(key)?.costUsd ?? null;
    groups.set(key, { model, effort, costUsd: sumOf([known, costUsd]) });
  }
  return [...groups.values()].sort(
    (a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1),
  );
}

// 費用も effort もない組は、同じモデルで effort のある組があれば落とす。
// サーバーが起動の名前ごとに落とす決まり(`src/server/domain/run-cost.ts` の `withoutBareTotals`)の写しである。`shared` は `server` を読めず、表示名で足した後にも、同じことが要るためである。
function withoutBareParts(parts: readonly Part[]): readonly Part[] {
  const named = new Set(
    parts.flatMap(({ model, effort }) => (effort === null ? [] : [model])),
  );
  return parts.filter(
    ({ model, effort, costUsd }) =>
      costUsd !== null || effort !== null || !named.has(model),
  );
}

// 金額の合計。どれも記録がなければ null で、0 と区別する。
function sumOf(costs: readonly (number | null)[]): number | null {
  return costs.reduce(
    (sum, cost) => (cost === null ? sum : (sum ?? 0) + cost),
    null,
  );
}

function partText({ model, effort }: Part): string {
  return `${model ?? "モデル名なし"} · effort ${effort ?? NOT_RECORDED}`;
}

function costFields(
  costUsd: number | null,
): Pick<CostBreakdownRow, "cost" | "hasCost"> {
  return costUsd === null
    ? { cost: NOT_RECORDED, hasCost: false }
    : { cost: formatUsd(costUsd), hasCost: true };
}
