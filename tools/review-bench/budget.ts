// 使った金額の数え方と、金額の上限の判断。

import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";

import type { Problem } from "./problems";

/** 1件の判定の起動の上限。 */
export const JUDGE_LIMITS = { capUsd: 0.3, capMs: 3 * 60_000 } as const;

// 見込みに使う、仮の値。レビューは、2026-12-23 に手で比べた14回の $16.47 から出した。判定は、測っていない。
const EXPECTED_REVIEW_USD = 1.18;
const EXPECTED_JUDGE_USD = 0.1;

// 1回のレビューの起動の数。読む起動と報告の起動に、頼み直しが1回まで加わる。
const REVIEW_LAUNCHES = { min: 2, max: 3 } as const;

/** 1つのセッションが使った金額。 */
export type SessionCost = {
  readonly costUsd: number;
  /** 金額の分からない起動があり、その分を上限で数えたか。 */
  readonly estimated: boolean;
};

/** まだ起動していないセッションの金額。 */
export const NO_COST: SessionCost = { costUsd: 0, estimated: false };

/**
 * セッションの金額に、終わった起動を1つ足す。
 *
 * 続けた起動が知らせる金額は、前の起動の分を含む累計なので、足さずに置き換える。
 * 知らせなかった起動は、渡した上限をすべて使ったものとして足す。少なく数えて、金額の上限を超えないため。
 *
 * @param before 前の起動までの金額。
 * @param totalCostUsd 起動が知らせた、セッションの累計。知らせなければ null。
 * @param capUsd その起動に渡した上限。
 */
export function addLaunch(
  before: SessionCost,
  totalCostUsd: number | null,
  capUsd: number,
): SessionCost {
  return totalCostUsd === null
    ? { costUsd: before.costUsd + capUsd, estimated: true }
    : { costUsd: totalCostUsd, estimated: before.estimated };
}

/**
 * 1つの問題を、A と B で1回ずつ流すときの、金額の上限の合計。
 *
 * @param problem 流す問題。
 * @returns 米ドル。
 */
function pairCapUsd(problem: Problem): number {
  return (
    2 *
    (PRE_PR_REVIEW_LIMITS.capUsd + problem.defects.length * JUDGE_LIMITS.capUsd)
  );
}

/**
 * 次の組を始めてよいか。組が上限まで使っても、全体の上限を超えないときだけ、始める。
 *
 * @param spentUsd いままでに使った金額。
 * @param problem 次に流す問題。
 * @param limitUsd 全体の上限。
 */
export function fitsLimit(
  spentUsd: number,
  problem: Problem,
  limitUsd: number,
): boolean {
  return spentUsd + pairCapUsd(problem) <= limitUsd;
}

/**
 * 起動の数と費用の見込みを、人が読む文にする。
 *
 * @param problems 流す問題。
 * @param rounds 問題ごとの回数。
 * @param limitUsd 金額の上限。
 */
export function estimateText(
  problems: readonly Problem[],
  rounds: number,
  limitUsd: number,
): string {
  const reviews = problems.length * rounds * 2;
  const judgements =
    problems.reduce((total, one) => total + one.defects.length, 0) * rounds * 2;
  const expected =
    reviews * EXPECTED_REVIEW_USD + judgements * EXPECTED_JUDGE_USD;
  return [
    `Reviews: ${reviews} (${reviews * REVIEW_LAUNCHES.min} to ${reviews * REVIEW_LAUNCHES.max} launches)`,
    `Judgements: up to ${judgements} launches`,
    `Expected cost: about $${expected.toFixed(2)}`,
    `Limit: $${limitUsd.toFixed(2)}`,
    ...(expected > limitUsd
      ? ["The expected cost is above the limit. Some rounds will not run."]
      : []),
  ].join("\n");
}
