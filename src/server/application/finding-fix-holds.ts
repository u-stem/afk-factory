/**
 * 並んでいるレビューの指摘だけの依頼の、レビューを頼んだラベルの確かめの結果。
 *
 * - `present`: 確かめたとき、PR が開いていて、ラベルが利用者の付けたものとして付いていた
 * - `gone`: PR が閉じられたか、ラベルが外されたか、ラベルを付けたのが利用者でなかった
 */
type FindingLabelState = "present" | "gone";

/**
 * 指摘だけの依頼を始めてよいかを決める、ラベルの確かめの結果を、メモリに持つ。
 *
 * 確かめるのは、指摘を渡す段(`createHandOffReviewFindings`)で、PR のレビューの見張りの回ごとに、GitHub から PR を読む。
 * 着手の確かめ(`start-next-work-item.ts`)は、確かめていない依頼(`undefined`)と、`gone` の依頼を始めない。
 * サーバーを起こし直すと消える。次の回の確かめを終えるまで、指摘だけの依頼は始まらない。
 * 読むのは、ファクトリーの状態と作業項目の詳細(画面に、始まらない理由を出すため)である。
 */
export type FindingFixHolds = {
  /** 依頼のラベルの確かめの結果を返す。まだ確かめていなければ undefined。 */
  readonly labelOf: (requestId: string) => FindingLabelState | undefined;
  /** 依頼のラベルの確かめの結果を書く。 */
  readonly record: (requestId: string, state: FindingLabelState) => void;
  /** 並んでいる依頼のうち、`requestIds` に含まれない依頼の結果を忘れる。始めたか、取り下げた依頼を残さないため。 */
  readonly retain: (requestIds: ReadonlySet<string>) => void;
};

/**
 * `FindingFixHolds` を作る。
 *
 * @returns 空の確かめの記憶。
 */
export function createFindingFixHolds(): FindingFixHolds {
  const states = new Map<string, FindingLabelState>();
  return {
    labelOf: (requestId) => states.get(requestId),
    record: (requestId, state) => {
      states.set(requestId, state);
    },
    retain: (requestIds) => {
      for (const requestId of states.keys()) {
        if (!requestIds.has(requestId)) states.delete(requestId);
      }
    },
  };
}
