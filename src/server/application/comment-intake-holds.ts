import type { CommentHold } from "@/server/domain/comment-intake";

/**
 * GitHub を読んで決めた、受け取りを止めている項目と、その理由を、メモリに持つ。
 *
 * 受け取りの見張りが、GitHub を読むたびに付け外しし、項目の詳細が読む。
 * サーバーを起こし直すと消える。次の回に読み直すので、持ち越さなくてよい。
 */
export type CommentIntakeHolds = {
  /** 項目の受け取りを止めている理由。止めていなければ null。 */
  holdOf(workItemId: string): CommentHold | null;
  /** 項目の理由を書くか、null で外す。 */
  set(workItemId: string, hold: CommentHold | null): void;
  /** `workItemIds` にない項目の印を、すべて外す。受け取りの対象でなくなった項目の印を残さないため。 */
  retain(workItemIds: ReadonlySet<string>): void;
};

/** 受け取りを止めている項目を、メモリに持つ置き場を作る。 */
export function createCommentIntakeHolds(): CommentIntakeHolds {
  const held = new Map<string, CommentHold>();
  return {
    holdOf: (workItemId) => held.get(workItemId) ?? null,
    set(workItemId, hold) {
      if (hold === null) held.delete(workItemId);
      else held.set(workItemId, hold);
    },
    retain(workItemIds) {
      for (const workItemId of held.keys()) {
        if (!workItemIds.has(workItemId)) held.delete(workItemId);
      }
    },
  };
}
