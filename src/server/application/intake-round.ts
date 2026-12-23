export type IntakeRound = () => Promise<void>;

/**
 * GitHub から項目を取り込む見張り(Issue、PR のレビュー)の1回分を、いくつかの段に分けて、順に流す関数を作る。
 *
 * Issue の見張りの段は、Issue を足す、閉じられた Issue の項目を中止にする、Issue にコメントを書く、変更不要で完了にした項目の元の Issue を閉じる、マージの後に残った元の Issue を確かめる、の順に並べる。
 * PR のレビューの見張りの段は、閉じられた PR の項目を中止にする、PR を足す、の順に並べる。閉じられた PR の項目が、足せる数の上限を塞がないため。
 * 1つの段の例外は、その段だけの失敗として `onError` に渡し、次の段に進む。ある段の失敗が、ほかの段を止めないため。
 * 各段の前に、サーバーが止まっていないかを確かめる。止まっていれば、残りの段は流さない。
 *
 * @param deps `steps` は、順に流す段。`isStopped` は、サーバーを止めたか。`onError` は、段の例外の出し先。
 * @returns 1回分を流す関数。
 */
export function createIntakeRound(deps: {
  readonly steps: readonly (() => Promise<void>)[];
  readonly isStopped: () => boolean;
  readonly onError: (error: unknown) => void;
}): IntakeRound {
  return async () => {
    for (const step of deps.steps) {
      if (deps.isStopped()) return;
      try {
        await step();
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
