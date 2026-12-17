import { isOneOf } from "@/server/domain/is-one-of";
import { REPOSITORY_DENIALS } from "@/server/domain/repository-access";

/**
 * GitHub の答えを、問い合わせずに使い回してよい長さ(ミリ秒)。候補の一覧と、リポジトリの確かめの結果に使う。
 *
 * 問い合わせの回数を減らしつつ、権限や名前の変化に、遅くとも 10 分で気づくため。
 */
export const GITHUB_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

const REPOSITORY_CHECK_RESULTS = ["ok", ...REPOSITORY_DENIALS] as const;

/** 最後に確かめた結果。`ok` は使ってよいこと、ほかは使ってはいけない理由。DB の `repositories.check_result` に載る。 */
export type RepositoryCheckResult = (typeof REPOSITORY_CHECK_RESULTS)[number];

/** 最後に確かめた結果と、確かめた時刻。 */
export type RepositoryCheck = {
  readonly result: RepositoryCheckResult;
  readonly checkedAt: Date;
};

/**
 * DB から読み戻した文字列が、確かめた結果の値かを返す。
 *
 * @param text 読み戻した値。
 */
export function isRepositoryCheckResult(
  text: string,
): text is RepositoryCheckResult {
  return isOneOf(REPOSITORY_CHECK_RESULTS, text);
}

/**
 * GitHub の答えが、まだ使い回せるかを返す。ちょうど 10 分たった答えは、使い回さない。
 *
 * @param answeredAt GitHub が答えた時刻。
 * @param now 今の時刻。
 */
export function isFreshAnswer(answeredAt: Date, now: Date): boolean {
  return now.getTime() - answeredAt.getTime() < GITHUB_CACHE_MAX_AGE_MS;
}

/**
 * 着手と再開の前の確かめで、覚えた結果を使い、GitHub に問い合わせずに済ませてよいかを返す。
 *
 * 使い回すのは、使ってよい(`ok`)と分かった結果だけにする。
 * 使ってはいけない結果は、確かめ直すとき(着手できない印の間隔)に、必ず問い合わせるため。
 *
 * @param check 覚えた結果。まだ確かめていなければ null。
 * @param now 今の時刻。
 */
export function reusableCheck(
  check: RepositoryCheck | null,
  now: Date,
): boolean {
  return (
    check !== null &&
    check.result === "ok" &&
    isFreshAnswer(check.checkedAt, now)
  );
}
