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

function expectedPairUsd(problem: Problem): number {
  return (
    2 * (EXPECTED_REVIEW_USD + problem.defects.length * EXPECTED_JUDGE_USD)
  );
}

// 見込みの額で順に進めたときに、上限のために始まらない組の数。止めた後の組は、どれも始まらない。
function pairsLeftOut(pairs: readonly Problem[], limitUsd: number): number {
  let spentUsd = 0;
  for (const [index, problem] of pairs.entries()) {
    if (!fitsLimit(spentUsd, problem, limitUsd)) return pairs.length - index;
    spentUsd += expectedPairUsd(problem);
  }
  return 0;
}

/**
 * 起動の数と費用の見込みを、人が読む文にする。
 *
 * 見込みどおりに進むと、金額の上限のために流れない回があるときは、その数も書く。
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
  const pairs = Array.from({ length: rounds }, () => problems).flat();
  const reviews = pairs.length * 2;
  const judgements =
    pairs.reduce((total, one) => total + one.defects.length, 0) * 2;
  const expected = pairs.reduce(
    (total, one) => total + expectedPairUsd(one),
    0,
  );
  const leftOut = pairsLeftOut(pairs, limitUsd) * 2;
  return [
    `Reviews: ${reviews} (${reviews * REVIEW_LAUNCHES.min} to ${reviews * REVIEW_LAUNCHES.max} launches)`,
    `Judgements: up to ${judgements} launches`,
    `Expected cost: about $${expected.toFixed(2)}`,
    `Limit: $${limitUsd.toFixed(2)}`,
    ...(leftOut === 0
      ? []
      : [
          `At the expected cost, ${leftOut} of ${reviews} reviews will not run because of the limit.`,
        ]),
  ].join("\n");
}
