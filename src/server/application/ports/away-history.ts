import type { AwayStatusChange } from "@/server/domain/away";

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
   * 作業項目を完全に消すと、その項目の行も消えるので、返さない。
   */
  statusChanges(afterId: number, uptoId: number): readonly AwayStatusChange[];

  /**
   * 実行の費用(米ドル)を、実行の ID ごとに返す。
   * `since` 以後に始めた実行と、`runIds` の実行を読む。
   */
  runCosts(since: Date, runIds: readonly string[]): ReadonlyMap<string, number>;

  /** 自動進行を切った変更の時刻(UTC のミリ秒)を、`since` 以後 `until` 以前に絞り、古い順に返す。 */
  autoRunOffAt(since: Date, until: Date): readonly number[];

  /** 自動進行の設定の履歴の、最新の行の ID。行がなければ null。 */
  latestAutoRunChangeId(): number | null;

  /** `since` 以後 `until` 以前に作られて、今も扱いが決まっていない(`open`)改善案の数。 */
  openProposalCount(since: Date, until: Date): number;
}
