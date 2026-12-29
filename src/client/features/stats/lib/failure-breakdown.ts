import { shareBar } from "@/client/features/stats/lib/share-bar";
import { durationText } from "@/client/features/stats/lib/stat-format";
import { NO_STOPPED_RUNS_TEXT } from "@/client/features/stats/lib/stat-labels";
import type { BoxedRow } from "@/client/features/stats/lib/stats-view";
import type { Metrics } from "@/shared/api-types";
import {
  FAILURE_COUNTS,
  failureEmptyText,
  type FailureRow,
  INTERNAL_ERROR_OTHERS_ID,
  internalErrorRows,
  stopReasonRows,
} from "@/shared/metrics-text";

/** 箱1つの中身。 */
type FailureBox = {
  readonly rows: readonly BoxedRow[];
  /** 行がないときに、行の代わりに出す文。行があれば undefined。 */
  readonly emptyText: string | undefined;
};

// 内訳の行。棒は、内訳の全体の数に対する割合である。
function countRows(
  key: string,
  rows: readonly FailureRow[],
  { total, unit }: { readonly total: number; readonly unit: "件" | "回" },
): BoxedRow[] {
  return rows.map(({ id, label, count }) => ({
    id: `${key}.${id}`,
    label,
    value: `${count}${unit}`,
    bar: shareBar(count, total),
    // 上位に入らなかった内部エラーをまとめた行だけを、控えめに出す。
    subdued: id === INTERNAL_ERROR_OTHERS_ID,
  }));
}

function boxOf(rows: readonly BoxedRow[], emptyText: string): FailureBox {
  return { rows, emptyText: rows.length === 0 ? emptyText : undefined };
}

/**
 * 止まった実行を、理由で分けた行を作る。多い順に並べ、0件の理由は出さない。
 *
 * @param metrics 期間の数字。
 * @returns 行か、代わりの文。
 */
export function stopReasonBox({
  stopReasons,
  stoppedRuns,
}: Metrics): FailureBox {
  return boxOf(
    countRows("stopReason", stopReasonRows(stopReasons.counts), {
      total: stoppedRuns.numerator,
      unit: "件",
    }),
    NO_STOPPED_RUNS_TEXT,
  );
}

/**
 * PR の後に始めた修正を、直した訳で分けた行を作る。多い順に並べ、0回の訳も残す。
 *
 * 数えるのは、指摘やコメントの件数ではなく、修正を始めた回数である。
 * 1回の修正に訳がいくつかあれば、それぞれに数えるので、合計は修正の回数と一致しない(`docs/reference/metrics.md` の「確認待ちからの修正依頼」)。
 *
 * @param metrics 期間の数字。
 * @returns 行か、代わりの文。
 */
export function reworkBox({ sendBacks }: Metrics): FailureBox {
  const { byKind, count: total } = sendBacks.changeRequests;
  // 種別は、頼んだ入口で分かれている。読む人が次に打つ手で、4つにまとめる。
  const causes = [
    {
      id: "finding",
      label: "レビューの指摘",
      count: byKind.review_finding,
    },
    {
      id: "conflict",
      label: "ほかの変更との衝突",
      count: byKind.conflict + byKind.auto_conflict,
    },
    {
      id: "request",
      label: "あなたの依頼",
      count:
        byKind.screen +
        byKind.review_comment +
        byKind.review +
        byKind.issue_comment,
    },
    { id: "ci", label: "CI の失敗", count: byKind.auto_ci },
  ];
  return boxOf(
    total === 0
      ? []
      : countRows(
          "rework",
          causes.toSorted((a, b) => b.count - a.count),
          { total, unit: "回" },
        ),
    "この期間に始めた修正はありません。",
  );
}

/**
 * タスクを登録してからマージするまでに、どこで時間がかかったかの行を作る。
 *
 * 2つは別々の中央値で、足しても全体の中央値にはならない。全体の一部ではないので、棒は引かない。
 *
 * @param metrics 期間の数字。
 * @returns 行。
 */
export function waitingTimeRows(metrics: Metrics): readonly BoxedRow[] {
  return [
    {
      id: "medianMsToPullRequest",
      label: "登録から PR まで",
      value: durationText(metrics.medianMsToPullRequest),
    },
    {
      id: "medianMsInReview",
      label: "PR の確認待ち",
      value: durationText(metrics.medianMsInReview),
    },
  ];
}

/**
 * 内部エラーを、起きた場所と種類で分けた行を作る。順は、サーバーが返した順(多い順)のままにする。
 *
 * @param metrics 期間の数字。
 * @param now 今の時刻。日付に年を書くかを決める。
 * @returns 行か、代わりの文。
 */
export function internalErrorBox(metrics: Metrics, now: Date): FailureBox {
  const { label, of } = FAILURE_COUNTS.internalErrors;
  const rows = internalErrorRows(metrics.internalErrorGroups);
  return boxOf(
    countRows("internalError", rows, {
      total: rows.reduce((sum, { count }) => sum + count, 0),
      unit: "件",
    }),
    failureEmptyText(label, of(metrics), now),
  );
}
