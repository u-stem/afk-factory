/**
 * gh で GitHub に問い合わせられなかった理由。API の本文と、着手しない理由に、そのまま載る。
 *
 * リポジトリの側の問題ではなく、手元の環境か GitHub との間の問題を表す。
 * `gh_missing` は gh を起動できないこと、`gh_timeout` は時間内に答えが返らないこと、
 * `gh_network` は GitHub につながらないか、GitHub の側の障害(HTTP の 5xx)で答えが返らないこと、`gh_rate_limited` は問い合わせの回数の上限に達したこと、
 * `gh_unexpected` は答えの形が読めないかほかの失敗、`gh_unauthenticated` はログインしていないこと、
 * `gh_token_rejected` は環境変数(`GH_TOKEN` か `GITHUB_TOKEN`)のトークンを GitHub が受け付けないことを表す。
 */
export const GH_FAILURES = [
  "gh_missing",
  "gh_timeout",
  "gh_network",
  "gh_rate_limited",
  "gh_unexpected",
  "gh_unauthenticated",
  "gh_token_rejected",
] as const;

/** gh で GitHub に問い合わせられなかった理由の1つ。種類と意味は `GH_FAILURES` にある。 */
export type GhFailure = (typeof GH_FAILURES)[number];

/**
 * gh の失敗が、どのリポジトリを読んでも起きるものか。
 *
 * 回数の上限、ログインの不足、トークンの拒否、GitHub につながらないこと、gh を動かせないことは、ほかのリポジトリを読んでも同じ失敗になる。
 * 時間切れと、答えの形が読めないことは、1つのリポジトリの重さや中身によることがあるので、含めない。
 *
 * @param failure gh で問い合わせられなかった理由。
 */
export function failsForAllRepositories(failure: GhFailure): boolean {
  switch (failure) {
    case "gh_missing":
    case "gh_network":
    case "gh_rate_limited":
    case "gh_unauthenticated":
    case "gh_token_rejected":
      return true;
    case "gh_timeout":
    case "gh_unexpected":
      return false;
  }
}
