/** マージの後の監視を続ける長さ(ミリ秒)。マージを取り込んだ時刻から数える。過ぎた後に残る NULL は、そのまま残す。 */
export const POST_MERGE_WATCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** CI がないとみなすまでの長さ(ミリ秒)。マージを取り込んでから、この長さが過ぎても、チェックが1つも付かなければ CI がないとみなす。 */
export const POST_MERGE_CI_NONE_AFTER_MS = 24 * 60 * 60 * 1000;

/** マージのコミットの、マージの後の CI の結果。`none` は、リポジトリに CI がないこと。 */
export type PostMergeCi = "passed" | "failed" | "none";

const POST_MERGE_CI_VALUES: readonly string[] = ["passed", "failed", "none"];

/**
 * 値が、マージの後の CI の結果か。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isPostMergeCi(value: string): value is PostMergeCi {
  return POST_MERGE_CI_VALUES.includes(value);
}

/**
 * マージの後に起きた、人に知らせる問題。
 *
 * `ci_failed` はマージの後の CI の失敗、`reverted` はマージの revert、`both` は両方である。
 * 問題がないことは、この型に含めない(`postMergeProblemOf` が null を返す)。
 */
export type PostMergeProblem = "ci_failed" | "reverted" | "both";

/**
 * マージの後の結果から、人に知らせる問題を決める。
 *
 * 知らせるのは、CI の失敗(`failed`)と、revert を見つけたことだけである。
 * 成功、CI がないこと、まだ決まっていないことは、問題にしない。
 *
 * @param ci マージの後の CI の結果。まだ決まっていなければ null。
 * @param revertedAt revert を見つけた時刻。見つけていなければ null。
 * @returns 問題。知らせることがなければ null。
 */
export function postMergeProblemOf(
  ci: PostMergeCi | null,
  revertedAt: Date | null,
): PostMergeProblem | null {
  const ciFailed = ci === "failed";
  const reverted = revertedAt !== null;
  if (ciFailed && reverted) return "both";
  if (ciFailed) return "ci_failed";
  return reverted ? "reverted" : null;
}

/**
 * GitHub が答えた、コミットのチェックの状態。
 *
 * `success` と `failure` は終わった結果、`pending` はまだ終わっていないこと、
 * `none` は、コミットにチェックが1つも付いていないこと。
 */
export type MergeCheckState = "success" | "failure" | "pending" | "none";

/**
 * チェックの状態から、マージの後の CI の結果を決める。
 *
 * 成功は `passed`、失敗は `failed` である。まだ終わっていなければ、決めずに次の回に任せる。
 * チェックがないときは、マージを取り込んでから `POST_MERGE_CI_NONE_AFTER_MS` が過ぎていれば `none` にする。
 * 過ぎていなければ、CI がまだ始まっていないだけかもしれないので、決めずに次の回に任せる。
 *
 * @param state GitHub が答えた、チェックの状態。
 * @param mergedAt マージを取り込んだ時刻。
 * @param now 今の時刻。
 * @returns 結果。決めずに待つときは null。
 */
export function judgePostMergeCi(
  state: MergeCheckState,
  mergedAt: Date,
  now: Date,
): PostMergeCi | null {
  switch (state) {
    case "success":
      return "passed";
    case "failure":
      return "failed";
    case "pending":
      return null;
    case "none":
      return now.getTime() - mergedAt.getTime() > POST_MERGE_CI_NONE_AFTER_MS
        ? "none"
        : null;
  }
}

// `git revert` と GitHub の Revert ボタンが、コミットのメッセージの本文に書く、決まった文。
const REVERT_MARKER = "This reverts commit ";

/**
 * コミットのメッセージが、`sha` のコミットを revert したと書いているか。
 *
 * 決まった文 `This reverts commit <sha>` を、`sha` の全体で探す。短くした SHA は、一致とみなさない。
 * SHA の後ろに16進数の文字が続くものも、一致とみなさない。別の長い SHA の一部を、取り違えないため。
 * 題や本文の意味は読まない。手で書いた取り消しは、文がなければ見つからない。
 * メッセージは外から来た文なので、読むだけにして、返さず、残さない。
 *
 * @param message コミットのメッセージ。
 * @param sha revert されたかを確かめるコミットの SHA(全体)。
 */
export function revertsCommit(message: string, sha: string): boolean {
  const marker = `${REVERT_MARKER}${sha}`;
  let from = 0;
  for (;;) {
    const at = message.indexOf(marker, from);
    if (at < 0) return false;
    const next = message[at + marker.length];
    if (next === undefined || !/[0-9a-fA-F]/.test(next)) return true;
    from = at + 1;
  }
}
