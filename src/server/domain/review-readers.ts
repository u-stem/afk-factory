import {
  PRE_PR_REVIEW_LIMITS,
  type PrePrReviewFailureReason,
} from "@/server/domain/pre-pr-review";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";

/** 金額(米ドル)と時間(ミリ秒)の組。使った分にも、残りにも、上限にも使う。 */
export type Spend = { readonly costUsd: number; readonly activeMs: number };

const MINUTE_MS = 60_000;

/**
 * PR 前のレビューを、いくつもの読み手で行うときの上限。設定にはしない。
 *
 * - `total`: レビュー全体の上限
 * - `base`: いつもの観点を見る読み手の上限。1人だけのときと同じである。この読み手が終えられないと、レビュー全体が失敗になるので、下げない
 * - `extra`: 足した読み手1人の上限
 * - `coordinator`: まとめ役の上限。足した読み手が使い切らないように、先に取り置く
 * - `coordinatorLeast`: 残りがこれに足りなければ、まとめ役を起こさない。読み手が上限を少し超えて終わり、取り置きに食い込んでも起こせるように、上限より下げる
 * - `least`: 残りがこれに足りなければ、読み手を起こさない
 * - `usual`: 読み手1人の、実績の平均。始める前に、起こせる人数を見積もるのに使う。上限で見積もると、足せる人数が減りすぎるためである
 * - `readers`: 読み手の人数の上限。まとめ役は数えない
 */
export const REVIEW_READER_LIMITS = {
  total: { costUsd: 5, activeMs: 20 * MINUTE_MS },
  base: {
    costUsd: PRE_PR_REVIEW_LIMITS.capUsd,
    activeMs: PRE_PR_REVIEW_LIMITS.capMs,
  },
  extra: { costUsd: 1.5, activeMs: 5 * MINUTE_MS },
  coordinator: { costUsd: 1, activeMs: 3 * MINUTE_MS },
  coordinatorLeast: { costUsd: 0.5, activeMs: 1.5 * MINUTE_MS },
  least: { costUsd: 1, activeMs: 3 * MINUTE_MS },
  // 2026-12-24 までに終えた153件の平均(0.9ドル、1.4分)。
  usual: { costUsd: 0.9, activeMs: 1.4 * MINUTE_MS },
  readers: 4,
} as const;

// いつもの観点を見る読み手が、いつも受け持つ観点。
const BASE_ASPECTS: readonly ReviewAspect[] = ["acceptance", "impact"];

// 足した読み手を諦める順。先にあるものから、いつもの読み手に移す。`design` の読み手は、最後まで残す。
// 起こす順は、この逆である。大きな変更では、後の読み手まで残りが届かないことがあるので、見落とすと害が重い `security` を、`ui` より先に起こす。
const DROP_ORDER = [
  "operation",
  "interface",
  "migration",
  "ui",
  "security",
  "design",
] as const satisfies readonly ReviewAspect[];

// 人数が足りないときに、1人にまとめる組。この順に作る。
const PAIRS: readonly (readonly [ReviewAspect, ReviewAspect])[] = [
  ["migration", "operation"],
  ["interface", "security"],
];

// 組を残す順の値。大きいほど残す。組の中で、いちばん残したい観点で決める。
const rankOf = (group: readonly ReviewAspect[]): number =>
  Math.max(...group.map((aspect) => DROP_ORDER.findIndex((a) => a === aspect)));

// 読む順に並べる。
const inOrder = (aspects: readonly ReviewAspect[]): readonly ReviewAspect[] =>
  REVIEW_ASPECTS.filter((aspect) => aspects.includes(aspect));

// 足した読み手の組を、人数の上限に収まるまで、決まった組にまとめる。
function grouped(
  extras: readonly ReviewAspect[],
  most: number,
): readonly (readonly ReviewAspect[])[] {
  let groups: readonly (readonly ReviewAspect[])[] = extras.map((one) => [one]);
  for (const pair of PAIRS) {
    if (groups.length <= most) break;
    if (!pair.every((aspect) => extras.includes(aspect))) continue;
    groups = [
      ...groups.filter((group) => !group.some((one) => pair.includes(one))),
      inOrder(pair),
    ];
  }
  return groups;
}

/** 残りから、使った分を引く。 */
export function minus(a: Spend, b: Spend): Spend {
  return { costUsd: a.costUsd - b.costUsd, activeMs: a.activeMs - b.activeMs };
}

/** 2つのうち、金額と時間のそれぞれの小さいほう。 */
export function least(a: Spend, b: Spend): Spend {
  return {
    costUsd: Math.min(a.costUsd, b.costUsd),
    activeMs: Math.min(a.activeMs, b.activeMs),
  };
}

/** 金額と時間の、どちらも足りるか。 */
export function covers(left: Spend, needed: Spend): boolean {
  return left.costUsd >= needed.costUsd && left.activeMs >= needed.activeMs;
}

/**
 * 当てはまる観点を、読み手に割り振る。
 *
 * 1人目は、いつもの観点を見る。足した観点は、1人ずつ別の読み手に見せる。
 * 人数の上限を超えるときは、近い観点を1人にまとめ、それでも超える分は、1人目に見せる。
 * 残りの金額か時間で起こせないと見込む分も、1人目に見せる。どちらも、残したい観点を後に移す。
 * 起こせるかは、実績の平均で見積もる。外れて途中で起こせなくなった読み手は、呼ぶ側が扱う。
 *
 * @param aspects 変更に当てはまる観点(`aspectsOf`)。
 * @param left 使ってよい残り。全体の上限と、実行の残りの、小さいほう。
 * @returns 読み手ごとの観点。起こす順で、1人目がいつもの読み手である。
 */
export function planReaders(
  aspects: readonly ReviewAspect[],
  left: Spend,
): readonly (readonly ReviewAspect[])[] {
  const { usual, coordinator, readers } = REVIEW_READER_LIMITS;
  const extras = aspects.filter((aspect) => !BASE_ASPECTS.includes(aspect));
  const spare = minus(minus(left, coordinator), usual);
  const affordable = Math.max(
    0,
    Math.floor(
      Math.min(spare.costUsd / usual.costUsd, spare.activeMs / usual.activeMs) +
        1e-9,
    ),
  );
  const most = Math.min(readers - 1, affordable);
  // 残したい組から起こす。残りは、先に起こした読み手が使うためである。
  const kept = [...grouped(extras, most)]
    .sort((a, b) => rankOf(b) - rankOf(a))
    .slice(0, most);
  const moved = extras.filter((aspect) => !kept.flat().includes(aspect));
  return [inOrder([...BASE_ASPECTS, ...moved]), ...kept];
}

/**
 * 読み手1人の結果。
 *
 * `not_started` は、残りが足りずに起こさなかった読み手である。
 */
export type ReviewReader = {
  /** 起こす順。0 は、いつもの観点を見る読み手である。 */
  readonly index: number;
  readonly aspects: readonly ReviewAspect[];
  readonly costUsd: number;
  readonly activeMs: number;
} & (
  | {
      readonly outcome: "finished";
      readonly reason: null;
      /** まとめる前の報告。 */
      readonly report: ReviewReport;
    }
  | {
      readonly outcome: "failed";
      readonly reason: PrePrReviewFailureReason;
      readonly report: null;
    }
  | {
      readonly outcome: "not_started";
      readonly reason: null;
      readonly report: null;
    }
);

/** まだ終えていない読み手。起こす前か、途中で止まった。 */
export type PlannedReader = Pick<ReviewReader, "index" | "aspects"> & {
  readonly outcome: "planned";
};

/**
 * レビューで見ていない観点。終えられなかったか、起こさなかった読み手の観点である。
 *
 * @param readers 読み手。
 * @returns 観点。読む順に並べる。
 */
export function unreadAspects(
  readers: readonly (PlannedReader | ReviewReader)[],
): readonly ReviewAspect[] {
  return inOrder(
    readers.flatMap(({ outcome, aspects }) =>
      outcome === "finished" ? [] : aspects,
    ),
  );
}
