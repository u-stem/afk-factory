import type { FixRereviewWaitReason } from "@/server/domain/finding-fix-rereview";

/**
 * 修正の後の再レビューを、決めずに待っている理由を、メモリに持つ。
 *
 * 書くのは、再レビューを始める段(`createStartFixRereviews`)で、見張りの回ごとに、判断のたびに書き直す。
 * 読むのは、実行の一覧(状況のタブと `afktory show` に、待っている理由を出すため)である。
 * 判断の記録(`review_handoffs.fix_rereview_outcome`)には、待っている間の理由を残さない。
 * 理由は、次の回で読み直せば分かるので、サーバーを起こし直すと消えてよい。消えている間は、理由を足さずに「待っています」とだけ出る。
 */
export type FixRereviewWaits = {
  /** レビューの実行について、最後に確かめたときの待ちの理由を返す。理由を持つ待ちでなければ undefined。 */
  readonly reasonOf: (reviewRunId: string) => FixRereviewWaitReason | undefined;
  /** 待ちの理由を書く。null は、理由を持つ待ちでなくなったことを書く。 */
  readonly record: (
    reviewRunId: string,
    reason: FixRereviewWaitReason | null,
  ) => void;
  /** `reviewRunIds` に含まれない実行の理由を忘れる。判断が済んだ実行を残さないため。 */
  readonly retain: (reviewRunIds: ReadonlySet<string>) => void;
};

/**
 * `FixRereviewWaits` を作る。
 *
 * @returns 空の記憶。
 */
export function createFixRereviewWaits(): FixRereviewWaits {
  const reasons = new Map<string, FixRereviewWaitReason>();
  return {
    reasonOf: (reviewRunId) => reasons.get(reviewRunId),
    record: (reviewRunId, reason) => {
      if (reason === null) reasons.delete(reviewRunId);
      else reasons.set(reviewRunId, reason);
    },
    retain: (reviewRunIds) => {
      for (const reviewRunId of reasons.keys()) {
        if (!reviewRunIds.has(reviewRunId)) reasons.delete(reviewRunId);
      }
    },
  };
}
