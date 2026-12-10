/**
 * GitHub を読んで決めた、PR が取り込み先のブランチと衝突している項目を、メモリに持つ。
 *
 * PR の取り込みが、GitHub を読むたびに付け外しし、確認待ちの項目の画面が読む。
 * 事実は GitHub にあり、確かめるたびと起動のときに読み直すので、履歴を持たない。
 * サーバーを起こし直すと消える。次の回に読み直すので、持ち越さなくてよい。
 */
export type PullRequestConflicts = {
  /** 項目の PR が、衝突していると印を付けているか。 */
  has(workItemId: string): boolean;
  /** 項目に、衝突している印を付けるか、`false` で外す。 */
  set(workItemId: string, conflicting: boolean): void;
  /** `workItemIds` にない項目の印を、すべて外す。確認待ちでなくなった項目の印を残さないため。 */
  retain(workItemIds: ReadonlySet<string>): void;
};

/** PR が衝突している項目を、メモリに持つ置き場を作る。 */
export function createPullRequestConflicts(): PullRequestConflicts {
  const conflicting = new Set<string>();
  return {
    has: (workItemId) => conflicting.has(workItemId),
    set(workItemId, value) {
      if (value) conflicting.add(workItemId);
      else conflicting.delete(workItemId);
    },
    retain(workItemIds) {
      for (const workItemId of conflicting) {
        if (!workItemIds.has(workItemId)) conflicting.delete(workItemId);
      }
    },
  };
}
