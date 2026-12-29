import { shareBar } from "@/client/features/stats/lib/share-bar";
import {
  amountShareText,
  usdText,
} from "@/client/features/stats/lib/stat-format";
import type { BoxedRow } from "@/client/features/stats/lib/stats-view";
import type { Metrics } from "@/shared/api-types";
import {
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  MODEL_CALL_TEXT,
  modelCallCoverageText,
  modelCallEmptyText,
  modelCallOthersLabel,
  SPENDING_KEYS,
  SPENDING_TEXT,
} from "@/shared/metrics-text";

// 全体の一部になる金額の行。割合を添え、棒を引く。
function shareRow(
  id: string,
  label: string,
  usd: number,
  total: number,
): BoxedRow {
  return {
    id,
    label,
    value: usdText(usd),
    note: amountShareText(usd, total),
    bar: shareBar(usd, total),
  };
}

/**
 * 費用の合計を、作業の種類で分けた行を作る。金額の多い順に並べ、使わなかった種類も残す。
 *
 * @param metrics 期間の数字。
 * @returns 行と、行の下に出す文(なければ undefined)。
 */
export function workCosts({ spending, prePrReviews }: Metrics): {
  readonly rows: readonly BoxedRow[];
  readonly note: string | undefined;
} {
  const { byWork, totalUsd } = spending;
  return {
    rows: SPENDING_KEYS.toSorted((a, b) => byWork[b] - byWork[a]).map((key) =>
      shareRow(
        `spending.${key}`,
        SPENDING_TEXT.byWork[key],
        byWork[key],
        totalUsd,
      ),
    ),
    // PR 前のレビューは、PR を出す実行の中で動く。「レビュー」に入ると読むと、レビューの額を実際より小さく見積もるため、伝える。
    note:
      prePrReviews.outcomeCounts.reviewed === 0
        ? undefined
        : `${SPENDING_TEXT.byWork.implementation}には PR 前のレビューを含みます。`,
  };
}

/**
 * 記録が届いた起動の割合が、これに満たなければ、届いた数を伝える。
 *
 * 記録は欠けることがあり、欠けると、モデルの割合が実際とずれる。数件の欠けは割合を動かさないので、伝えない。
 */
const FULL_COVERAGE = 0.95;

/**
 * 費用を、モデルで分けた行を作る。順は、サーバーが返した順(費用の高い順)のままにする。
 *
 * 割合の分母は、並べた費用の合計である。実行の費用とは別の出どころなので、費用の合計とは合わない(`docs/reference/metrics.md` の「モデルごとの呼び出し」)。
 * モデルの名前がない呼び出しと、上限を超えた分をまとめた行は、控えめに出す。
 *
 * @param calls 期間の、モデルごとの呼び出しの数字。
 * @returns 行と、行がないときに代わりに出す文(行があれば undefined)と、行の下に出す文(なければ undefined)。
 */
export function modelCosts({
  launches,
  launchesWithRecords,
  models,
  others,
}: Metrics["modelCalls"]): {
  readonly rows: readonly BoxedRow[];
  readonly emptyText: string | undefined;
  readonly note: string | undefined;
} {
  if (models.length === 0) {
    return {
      rows: [],
      emptyText: modelCallEmptyText(launches),
      note: undefined,
    };
  }
  const costs = [
    ...models.map(({ model, costUsd }) => ({
      // 名前は、送り手が書いた値である。まとめた行の鍵と取り違えないよう、前に語を付ける。
      id: model === null ? "unnamed" : `model.${model}`,
      label: model ?? MODEL_CALL_TEXT.unnamed,
      costUsd,
      subdued: model === null,
    })),
    ...(others === null
      ? []
      : [
          {
            id: "others",
            label: modelCallOthersLabel(others.models),
            costUsd: others.costUsd,
            subdued: true,
          },
        ]),
  ];
  const total = costs.reduce((sum, { costUsd }) => sum + (costUsd ?? 0), 0);
  return {
    rows: costs.map(({ id, label, costUsd, subdued }) => ({
      ...(costUsd === null
        ? { id, label, value: usdText(null) }
        : shareRow(id, label, costUsd, total)),
      subdued,
    })),
    emptyText: undefined,
    note:
      launchesWithRecords < launches * FULL_COVERAGE
        ? modelCallCoverageText(launches, launchesWithRecords)
        : undefined,
  };
}

/**
 * レビュー1回の費用を、PR 前と、PR 後の変更の大きさごとに並べた行を作る。
 *
 * 棒は、いちばん高い費用に対する長さである。全体の一部ではないので、割合は添えず、回数を添える。
 * 大きさの記録がないレビューは、並べない。
 *
 * @param metrics 期間の数字。
 * @returns 行。
 */
export function reviewCostRows({
  prePrReviews,
  byChange,
}: Metrics): readonly BoxedRow[] {
  const { bySize } = byChange.reviews;
  const costs = [
    {
      id: "prePr",
      label: "PR 前",
      count: prePrReviews.outcomeCounts.reviewed,
      costUsd: prePrReviews.costUsdPerReview,
    },
    ...CHANGE_SIZE_KEYS.flatMap((key) =>
      key === "unrecorded"
        ? []
        : [
            {
              id: key,
              label: `PR 後（${CHANGE_SIZE_LABELS[key]}）`,
              count: bySize[key].count,
              costUsd: bySize[key].costUsdPerReview,
            },
          ],
    ),
  ];
  const highest = Math.max(...costs.map(({ costUsd }) => costUsd ?? 0));
  return costs.map(({ id, label, count, costUsd }) => ({
    id: `review.${id}`,
    label,
    value: usdText(costUsd),
    note: `${count}回`,
    bar: costUsd === null ? undefined : shareBar(costUsd, highest),
  }));
}
