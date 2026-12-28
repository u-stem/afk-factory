import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import {
  type IssueChanges,
  latestChangeAt,
} from "@/server/domain/issue-change";
import {
  ISSUE_CHANGES_IGNORED_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";

/** 利用者にまだ知らせている、元の Issue の変化。時刻と数だけで、本文もコメントの文も持たない。 */
export type PendingIssueChanges = {
  readonly bodyEditedAt: Date | null;
  readonly newComments: number;
  /** 編集とコメントのうち、いちばん新しい時刻。確認済みにするときに、利用者が見た時刻として送る。 */
  readonly latestAt: Date;
};

/**
 * 元の Issue の変化を、知らせるものとして数えるかを決める。
 *
 * 詳細の知らせ(`issue.changes`)、一覧の行の印、人の出番(`issue_changed`)が、この1つの決めを使う。
 * 終わったタスク(完了と中止)と、マージ後の CI 待ちのタスクは、知らせない。時刻のない変化も、見せられないので知らせない。
 *
 * @param status タスクの状態。
 * @param changes 保存先が持つ変化(`IssueIntakeStore.findChanges`)。なければ null。
 * @returns 知らせる変化。知らせないときは null。
 */
export function pendingIssueChanges(
  status: WorkItemStatus,
  changes: IssueChanges | null,
): PendingIssueChanges | null {
  if (ISSUE_CHANGES_IGNORED_STATUSES.some((ignored) => ignored === status)) {
    return null;
  }
  const latestAt = changes === null ? null : latestChangeAt(changes);
  return changes === null || latestAt === null
    ? null
    : {
        bodyEditedAt: changes.bodyEditedAt,
        newComments: changes.newComments,
        latestAt,
      };
}

/**
 * 知らせる変化を持つタスクを、まとめて返す。1回の読みで済ませ、タスクごとには読まない。
 *
 * 知らせるかは、1件の読み(`pendingIssueChanges`)と同じ決めで選ぶ。
 *
 * @param issues 変化をまとめて読む保存先。
 * @param statusOf タスクの状態を引く関数。タスクがなければ undefined を返す。
 * @returns タスクの ID と、知らせる変化と、見張りの起点(`since`)。保存先が返した順(タスクの通し番号の順)。
 */
export function listPendingChangeItems(
  issues: Pick<IssueIntakeStore, "listChanges">,
  statusOf: (workItemId: string) => WorkItemStatus | undefined,
): readonly {
  readonly workItemId: string;
  readonly changes: PendingIssueChanges;
  /** 見張りの起点。人の出番の `key` が使う。 */
  readonly since: Date;
}[] {
  return [...issues.listChanges()].flatMap(([workItemId, recorded]) => {
    const status = statusOf(workItemId);
    const changes =
      status === undefined ? null : pendingIssueChanges(status, recorded);
    return changes === null
      ? []
      : [{ workItemId, changes, since: recorded.since }];
  });
}
