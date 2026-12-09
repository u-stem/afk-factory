/**
 * PR の先頭が、ファクトリーが最後に push したコミットと違うために、受け取りを止めている項目を、メモリに持つ。
 *
 * 受け取りの見張りが、GitHub を読むたびに付け外しし、項目の詳細が読む。
 * サーバーを起こし直すと消える。次の回に読み直すので、持ち越さなくてよい。
 */
export type CommentIntakeHolds = {
  /** 項目の受け取りを、先頭が違うために止めているか。 */
  isHeld(workItemId: string): boolean;
  /** 項目の印を付けるか、外す。 */
  set(workItemId: string, held: boolean): void;
  /** `workItemIds` にない項目の印を、すべて外す。受け取りの対象でなくなった項目の印を残さないため。 */
  retain(workItemIds: ReadonlySet<string>): void;
};

/** 受け取りを止めている項目を、メモリに持つ置き場を作る。 */
export function createCommentIntakeHolds(): CommentIntakeHolds {
  const held = new Set<string>();
  return {
    isHeld: (workItemId) => held.has(workItemId),
    set(workItemId, isHeld) {
      if (isHeld) held.add(workItemId);
      else held.delete(workItemId);
    },
    retain(workItemIds) {
      for (const workItemId of held) {
        if (!workItemIds.has(workItemId)) held.delete(workItemId);
      }
    },
  };
}
