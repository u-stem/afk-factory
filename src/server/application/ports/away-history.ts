import type { AwayStatusChange } from "@/server/domain/away";
import type { ScheduledCheckOutcome } from "@/server/domain/scheduled-check-round";
import type {
  WorkItemKind,
  WorkItemSource,
  WorkItemStatus,
} from "@/server/domain/work-item";

/** 離席の要約の行に要る、タスクの値。 */
export type AwayItem = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
  /** タスクの生のプロダクトの ID。消したプロダクトの ID も含む。 */
  readonly productId: string | null;
};

/**
 * 離席の要約が読む、記録の読み出し。
 *
 * 状態の履歴は、時刻の列に索引がないので、通し番号の範囲で読む。
 */
export interface AwayHistory {
  /** 状態の履歴の最大の ID。履歴がなければ 0。 */
  maxStatusChangeId(): number;

  /**
   * 状態の履歴のうち、`afterId` より後で `uptoId` までの行を、通し番号の昇順に返す。
   * タスクを完全に消すと、そのタスクの行も消えるので、返さない。
   * 読めない行は、飛ばして記録する。1行のために、全体を返せなくしないため。
   */
  statusChanges(afterId: number, uptoId: number): readonly AwayStatusChange[];

  /**
   * 削除の印のないタスクの状態を、ID ごとに返す。完全に消えたタスクと、削除の印のあるタスクは、キーに入らない。
   * 件数を数えるだけの読みが、タスクを1件ずつ引かずに済むための、1回の問い合わせである。
   */
  liveStatuses(ids: readonly string[]): ReadonlyMap<string, WorkItemStatus>;

  /** 削除の印のないタスクを、ID ごとにまとめて返す。キーの入り方は `liveStatuses` と同じ。状態の読めない行は、飛ばして記録する。 */
  liveItems(ids: readonly string[]): ReadonlyMap<string, AwayItem>;

  /**
   * 実行の費用(米ドル)を、実行の ID ごとに返す。
   * `since` 以後に始めた実行と、`runIds` の実行を読む。
   */
  runCosts(since: Date, runIds: readonly string[]): ReadonlyMap<string, number>;

  /** 自動進行を切った変更の時刻(UTC のミリ秒)を、`since` 以後 `until` 以前に絞り、古い順に返す。 */
  autoRunOffAt(since: Date, until: Date): readonly number[];

  /** 自動進行の設定の履歴の、最新の行の ID。行がなければ null。 */
  latestAutoRunChangeId(): number | null;

  /** `since` 以後 `until` 以前に、監査の記録からファクトリーが足したタスクの数。`source` は、タスクの入口である。削除の印を付けたタスクは含めない。 */
  auditItemCount(
    source: Extract<WorkItemSource, "audit_defect" | "audit_proposal">,
    since: Date,
    until: Date,
  ): number;

  /**
   * `since` 以後 `until` 以前に終えた、点検の結果。1つの予定につき1つで、順は決めない。
   * 古い結果は、離席を終えるときに消えるので、終える前に読む。読めない行は、飛ばして記録する。
   */
  scheduledCheckOutcomes(
    since: Date,
    until: Date,
  ): readonly ScheduledCheckOutcome[];
}
