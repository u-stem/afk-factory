export type IssueIntakeRound = () => Promise<void>;

/**
 * Issue の見張りの1回分を、いくつかの段に分けて、順に流す関数を作る。
 *
 * 段は、Issue を足す、閉じられた Issue の項目を中止にする、Issue にコメントを書く、の順に並べる。
 * 1つの段の例外は、その段だけの失敗として `onError` に渡し、次の段に進む。ある段の失敗が、ほかの段を止めないため。
 * 各段の前に、サーバーが止まっていないかを確かめる。止まっていれば、残りの段は流さない。
 *
 * @param deps `steps` は、順に流す段。`isStopped` は、サーバーを止めたか。`onError` は、段の例外の出し先。
 * @returns 1回分を流す関数。
 */
export function createIssueIntakeRound(deps: {
  readonly steps: readonly (() => Promise<void>)[];
  readonly isStopped: () => boolean;
  readonly onError: (error: unknown) => void;
}): IssueIntakeRound {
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
