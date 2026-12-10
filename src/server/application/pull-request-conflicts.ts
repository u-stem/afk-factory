/**
 * GitHub を読んで決めた、PR が取り込み先のブランチと衝突している実行を、メモリに持つ。
 *
 * 鍵は、PR を作った実行の ID である(人の出番の `pull_request_conflicting` の `key` と同じ)。
 * 作業項目の ID にしないのは、PR を閉じてやり直すと、同じ項目に別の PR ができるため。
 * 閉じた PR の印が、新しい PR に掛からないようにする。
 * PR の取り込みが、GitHub を読むたびに付け外しし、確認待ちの項目の画面が読む。
 * 事実は GitHub にあり、確かめるたびと起動のときに読み直すので、履歴を持たない。
 * サーバーを起こし直すと消える。次の回に読み直すので、持ち越さなくてよい。
 */
export type PullRequestConflicts = {
  /** PR を作った実行の PR が、衝突していると印を付けているか。 */
  has(originRunId: string): boolean;
  /** PR を作った実行に、衝突している印を付けるか、`false` で外す。 */
  set(originRunId: string, conflicting: boolean): void;
  /** `originRunIds` にない実行の印を、すべて外す。確認待ちでなくなった項目と、PR が替わった項目の印を残さないため。 */
  retain(originRunIds: ReadonlySet<string>): void;
};

/** PR が衝突している実行を、メモリに持つ置き場を作る。 */
export function createPullRequestConflicts(): PullRequestConflicts {
  const conflicting = new Set<string>();
  return {
    has: (originRunId) => conflicting.has(originRunId),
    set(originRunId, value) {
      if (value) conflicting.add(originRunId);
      else conflicting.delete(originRunId);
    },
    retain(originRunIds) {
      for (const originRunId of conflicting) {
        if (!originRunIds.has(originRunId)) conflicting.delete(originRunId);
      }
    },
  };
}
