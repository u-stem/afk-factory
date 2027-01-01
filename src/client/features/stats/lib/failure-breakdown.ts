import { shareBar } from "@/client/features/stats/lib/share-bar";
import { durationText } from "@/client/features/stats/lib/stat-format";
import { NO_STOPPED_RUNS_TEXT } from "@/client/features/stats/lib/stat-labels";
import type { BoxedRow } from "@/client/features/stats/lib/stats-view";
import type { Metrics } from "@/shared/api-types";
import { JST_TIME_ZONE } from "@/shared/calendar-day";
import { formatDate } from "@/shared/date-format";
import {
  FAILURE_COUNTS,
  failureEmptyText,
  type FailureRow,
  INTERNAL_ERROR_OTHERS_ID,
  internalErrorKindText,
  internalErrorRows,
  stopReasonRows,
} from "@/shared/metrics-text";
import { workItemRef } from "@/shared/work-item-ref";

/** 止まった実行を持つタスクの1行。 */
type StoppedItemView = {
  readonly id: string;
  readonly title: string;
  /** 題の下に添える、番号と、止まった実行の数(2件以上のとき)と、いちばん新しい日。 */
  readonly note: string;
};

/** 止まった理由の1行。押すと、その理由で止まったタスクの並びを開く。 */
export type StopReasonRow = BoxedRow & {
  /** この理由で止まったタスク。空なら、開くものがない。 */
  readonly items: readonly StoppedItemView[];
  /** 並びに入らない実行があることを言う文。なければ undefined。 */
  readonly restText: string | undefined;
};

/** 箱1つの中身。 */
type FailureBox<Row extends BoxedRow = BoxedRow> = {
  readonly rows: readonly Row[];
  /** 行がないときに、行の代わりに出す文。行があれば undefined。 */
  readonly emptyText: string | undefined;
};

type CountScale = { readonly total: number; readonly unit: "件" | "回" };

// 内訳の1行。棒は、内訳の全体の数に対する割合である。
function countRow(
  key: string,
  { id, label, count }: FailureRow,
  { total, unit }: CountScale,
): BoxedRow {
  return {
    id: `${key}.${id}`,
    label,
    value: `${count}${unit}`,
    bar: shareBar(count, total),
    // 上位に入らなかった内部エラーをまとめた行だけを、控えめに出す。
    subdued: id === INTERNAL_ERROR_OTHERS_ID,
  };
}

function countRows(
  key: string,
  rows: readonly FailureRow[],
  scale: CountScale,
): BoxedRow[] {
  return rows.map((row) => countRow(key, row, scale));
}

function boxOf<Row extends BoxedRow>(
  rows: readonly Row[],
  emptyText: string,
): FailureBox<Row> {
  return { rows, emptyText: rows.length === 0 ? emptyText : undefined };
}

// 理由の1行が開く、タスクの並び。ごみ箱のタスクと、サーバーの上限を超えた分は、数だけを最後に言う。
function stoppedItemsOf(
  items: Metrics["stopReasons"]["items"],
  count: number,
  now: Date,
): Pick<StopReasonRow, "items" | "restText"> {
  const rest = count - items.reduce((sum, { runs }) => sum + runs, 0);
  return {
    items: items.map(({ id, number, title, runs, lastStartedAt }) => ({
      id,
      title,
      note: [
        workItemRef(number),
        ...(runs > 1 ? [`${runs}件`] : []),
        formatDate(new Date(lastStartedAt), now, JST_TIME_ZONE),
      ].join(" · "),
    })),
    restText: rest > 0 ? `ほか${rest}件` : undefined,
  };
}

/**
 * 止まった実行を、理由で分けた行を作る。多い順に並べ、0件の理由は出さない。
 *
 * 行は、その理由で止まったタスクを、新しい順に持つ。日付は、期間と同じく日本時間で書く。
 *
 * @param metrics 期間の数字。
 * @param now 今の時刻。日付に年を書くかを決める。
 * @returns 行か、代わりの文。
 */
export function stopReasonBox(
  { stopReasons, stoppedRuns }: Metrics,
  now: Date,
): FailureBox<StopReasonRow> {
  const scale = { total: stoppedRuns.numerator, unit: "件" } as const;
  return boxOf(
    stopReasonRows(stopReasons.counts).map((row) => ({
      ...countRow("stopReason", row, scale),
      ...stoppedItemsOf(
        stopReasons.items.filter(({ reason }) => reason === row.id),
        row.count,
        now,
      ),
    })),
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
  // 種別は、頼んだ入口で分かれている。読む人が次に打つ手で、5つにまとめる。
  const causes = [
    {
      id: "finding",
      label: "レビューの指摘",
      count: byKind.review_finding,
    },
    {
      id: "conflict",
      label: "ほかの変更との衝突",
      count: byKind.conflict + byKind.auto_conflict + byKind.delegated_conflict,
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
    { id: "delegated", label: "MCP からの依頼", count: byKind.delegated },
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
 * @returns 行か、代わりの文。
 */
export function internalErrorBox(metrics: Metrics): FailureBox {
  const { label, of } = FAILURE_COUNTS.internalErrors;
  const rows = internalErrorRows(
    metrics.internalErrorGroups,
    internalErrorKindText,
  );
  return boxOf(
    countRows("internalError", rows, {
      total: rows.reduce((sum, { count }) => sum + count, 0),
      unit: "件",
    }),
    failureEmptyText(label, of(metrics).recording),
  );
}
