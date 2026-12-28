/**
 * GitHub を読んで決めた、PR が取り込み先のブランチと衝突している実行を、メモリに持つ。
 *
 * 鍵は、PR を作った実行の ID である(人の出番の `pull_request_conflicting` の `key` と同じ)。
 * タスクの ID にしないのは、PR を閉じてやり直すと、同じタスクに別の PR ができるため。
 * 閉じた PR の印が、新しい PR に掛からないようにする。
 * PR の取り込みが、GitHub を読むたびに付け外しし、確認待ちのタスクの画面が読む。
 * 事実は GitHub にあり、確かめるたびと起動のときに読み直すので、履歴を持たない。
 * サーバーを起こし直すと消える。次の回に読み直すので、持ち越さなくてよい。
 */
export type PullRequestConflicts = {
  /** PR を作った実行の PR が、衝突していると印を付けているか。 */
  has(originRunId: string): boolean;
  /** PR を作った実行に、衝突している印を付けるか、`false` で外す。外すと、レビューを待っている印も外れる。 */
  set(originRunId: string, conflicting: boolean): void;
  /** 衝突している PR の自動の解消が、レビューの指摘の扱いが決まるのだけを待っている印があるか。 */
  awaitsReview(originRunId: string): boolean;
  /**
   * 自動の解消がレビューを待っている印を付けるか、`false` で外す。衝突の印がない実行には付けない。
   *
   * PR の取り込みの回が、並べるかを決めるたびに付け外しする。
   */
  setAwaitsReview(originRunId: string, awaits: boolean): void;
  /** `originRunIds` にない実行の印を、すべて外す。確認待ちでなくなったタスクと、PR が替わったタスクの印を残さないため。 */
  retain(originRunIds: ReadonlySet<string>): void;
};

/** PR が衝突している実行を、メモリに持つ置き場を作る。 */
export function createPullRequestConflicts(): PullRequestConflicts {
  // 衝突している実行と、その自動の解消がレビューを待っているか。
  const conflicting = new Map<string, boolean>();
  return {
    has: (originRunId) => conflicting.has(originRunId),
    set(originRunId, value) {
      if (!value) conflicting.delete(originRunId);
      else if (!conflicting.has(originRunId)) {
        conflicting.set(originRunId, false);
      }
    },
    awaitsReview: (originRunId) => conflicting.get(originRunId) === true,
    setAwaitsReview(originRunId, awaits) {
      if (conflicting.has(originRunId)) conflicting.set(originRunId, awaits);
    },
    retain(originRunIds) {
      for (const originRunId of conflicting.keys()) {
        if (!originRunIds.has(originRunId)) conflicting.delete(originRunId);
      }
    },
  };
}
