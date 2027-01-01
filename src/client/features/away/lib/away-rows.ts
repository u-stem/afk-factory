import type {
  AwayItemRow,
  AwayNotice,
  WorkItemKind,
  WorkItemStatus,
} from "@/shared/api-types";
import { INPUT_NEEDED_TITLE } from "@/shared/attention-text";
import { cautionLine } from "@/shared/caution-text";
import type { ChangeSummaryView } from "@/shared/change-summary-text";
import { formatMinutes } from "@/shared/duration";
import { postMergeTitle } from "@/shared/post-merge-text";
import {
  FAILURE_LABELS,
  INVESTIGATION_REPORTED_TEXT,
  pauseText,
  REVIEW_REPORTED_TEXT,
} from "@/shared/run-labels";
import { scheduledCheckCountsText } from "@/shared/scheduled-check-text";
import { shownStatusOf } from "@/shared/shown-status";

/** タスクの詳細のどのタブを開くか。 */
export type AwayItemTab = "description" | "runs" | "result";

/** 画面の行にする、タスク1件。サーバーの行から、画面が使う形に直したもの。 */
export type AwayRowData = {
  readonly key: string;
  /** 行の頭に出す状態(`shownStatusOf`)。 */
  readonly status: WorkItemStatus;
  readonly title: string;
  readonly number: number;
  /** プロダクトの名前。プロダクトが未定か消えていれば null。 */
  readonly product: string | null;
  readonly link: { readonly id: string; readonly tab: AwayItemTab };
  readonly pullRequest: {
    readonly number: number;
    readonly url: string;
  } | null;
  readonly size: ChangeSummaryView | null;
  /** 注意が必要な変更の1行。変更の要約がないか、当たる変更がなければ undefined。 */
  readonly caution: string | undefined;
  /** PR の本文に、記録と合わない主張があるか。 */
  readonly contradicted: boolean;
  /** タイトルの下に添える、状態の文。 */
  readonly note: string | undefined;
  /** 起きた時刻(ISO 8601)。記録から分からなければ null。 */
  readonly at: string | null;
};

/** 画面の「お知らせ」の行。 */
export type AwayNoticeData = {
  readonly key: AwayNotice["kind"];
  readonly kind: AwayNotice["kind"];
  readonly title: string;
  readonly note: string | undefined;
  /** 行を押したときの行き先。 */
  readonly target: "none" | "settings" | "tasks" | "scheduled-checks";
};

// 状態ごとの、結果を読めないタスクが開くタブ。
// 人の番になる状態と、マージの後の CI を待つ状態は、進まない理由や PR の操作がある「状況」のタブを開く。
// ほかは、タスクの中身がある「説明」のタブを開く。
const STATUS_TABS = {
  in_review: "runs",
  awaiting_input: "runs",
  failed: "runs",
  paused: "runs",
  merge_checking: "runs",
  awaiting_children: "runs",
  todo: "description",
  running: "description",
  reported: "description",
  on_hold: "description",
  done: "description",
  canceled: "description",
} as const satisfies Record<WorkItemStatus, AwayItemTab>;

/**
 * 行が開く、タスクの詳細のタブを決める。
 *
 * 結果を読める調査とレビュー(確認待ちと完了)は、結果のタブを開く。戻ってきた人の番が、結果を読むことであるため。
 * ほかのレビューは、説明を持たないので、「状況」のタブを開く。
 * サブタスクに分けた親は、終わった後も、サブタスクが並ぶ「状況」のタブを開く。
 * ほかは、状態で決める(`STATUS_TABS`)。監査も説明を持たないが、行は追加元を持たないので、説明のタブの URL を開き、そこから「状況」のタブへ移る。
 * 一覧の行(`detailEntryOf`)と同じ考え方だが、要約は、一覧の行の材料(失敗した実行、着手できない理由)を持たないので、状態と、分けた親かで決める。
 *
 * @param row タスクの種別と状態と、サブタスクに分けた親か。
 */
export function awayTabOf(row: {
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
  readonly splitParent: boolean;
}): AwayItemTab {
  const leavesResult = row.kind === "investigation" || row.kind === "review";
  if (leavesResult && (row.status === "reported" || row.status === "done")) {
    return "result";
  }
  return row.kind === "review" || row.splitParent
    ? "runs"
    : STATUS_TABS[row.status];
}

// タイトルの下に添える、状態の文。一覧の行と通知が使う文と同じものを使い、同じ文を2か所に書かない。
// 要約の行は、失敗した実行の段階と、止まった理由の細部を持たないので、種類の文だけを出す。
function noteOf(row: AwayItemRow, now: number): string | undefined {
  switch (row.status) {
    case "failed":
      return row.failureKind === null
        ? undefined
        : FAILURE_LABELS[row.failureKind];
    case "awaiting_input":
      return INPUT_NEEDED_TITLE;
    case "paused":
      return row.pauseReason === null
        ? undefined
        : pauseText(
            {
              pauseReason: row.pauseReason,
              resumesAt: null,
              resumeRequested: false,
              stopResume: "none",
            },
            now,
          );
    case "reported":
      return row.kind === "review"
        ? REVIEW_REPORTED_TEXT
        : INVESTIGATION_REPORTED_TEXT;
    case "merge_checking":
      return row.postMergeProblem === null
        ? undefined
        : postMergeTitle(row.postMergeProblem);
    case "awaiting_children":
    case "todo":
    case "running":
    case "in_review":
    case "on_hold":
    case "done":
    case "canceled":
      return undefined;
  }
}

/**
 * サーバーの要約の1行を、画面の行にする。
 *
 * @param row サーバーの要約の1行。
 * @param now 今の時刻(エポックからのミリ秒)。一時停止の文の書き方に使う。
 */
export function awayRowOf(row: AwayItemRow, now: number): AwayRowData {
  return {
    key: row.workItemId,
    status: shownStatusOf(row.status, row),
    title: row.title,
    number: row.number,
    product: row.productName,
    link: { id: row.workItemId, tab: awayTabOf(row) },
    pullRequest: row.pullRequest,
    size: row.changeSummary,
    caution:
      row.changeSummary === null
        ? undefined
        : cautionLine(row.changeSummary.flags),
    contradicted: row.contradicted,
    note: noteOf(row, now),
    at: row.at,
  };
}

/**
 * サーバーの「お知らせ」の1件を、画面の行にする。
 *
 * @param notice サーバーのお知らせ。
 */
export function awayNoticeOf(notice: AwayNotice): AwayNoticeData {
  switch (notice.kind) {
    case "limit":
      return {
        key: "limit",
        kind: "limit",
        title: `利用の上限で、${formatMinutes(notice.limitedMs)}止まっていました`,
        note: undefined,
        target: "none",
      };
    case "update":
      return {
        key: "update",
        kind: "update",
        title: "ファクトリーを更新しました",
        note: `${notice.from} → ${notice.to}`,
        target: "settings",
      };
    case "defect":
      return {
        key: "defect",
        kind: "defect",
        title: `監査が見つけた不具合から、タスクを${notice.count}件追加しました`,
        note: undefined,
        target: "tasks",
      };
    case "proposal":
      return {
        key: "proposal",
        kind: "proposal",
        title: `監査の提案から、タスクを${notice.count}件追加しました`,
        note: undefined,
        target: "tasks",
      };
    case "scheduled_checks": {
      const total = notice.counts.reduce((sum, { count }) => sum + count, 0);
      return {
        key: "scheduled_checks",
        kind: "scheduled_checks",
        title: `点検が${total}件終わりました`,
        note: scheduledCheckCountsText(notice.counts),
        target: "scheduled-checks",
      };
    }
  }
}
