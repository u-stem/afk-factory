/**
 * gh で GitHub に問い合わせられなかった理由のうち、文が1つに決まるもの。
 *
 * サーバーの `GhFailure` から、ログインしていないことと、トークンを断られたことを除いたもの。
 * その2つは、画面ごとに直し方を添えるので、ここに置かない。
 */
export type GhQueryFailure =
  | "gh_missing"
  | "gh_timeout"
  | "gh_network"
  | "gh_rate_limited"
  | "gh_unexpected";

/** 問い合わせられなかった理由の文。ファクトリーの知らせと、リポジトリの候補の一覧で使う。文の終わりの「。」は、出す側が決める。 */
export const GH_QUERY_FAILURE_TEXTS = {
  gh_missing: "gh が見つかりません",
  gh_timeout: "GitHub に問い合わせられません（時間切れ）",
  gh_network: "GitHub に接続できません",
  gh_rate_limited: "GitHub への問い合わせの回数が上限に達しました",
  gh_unexpected: "GitHub の応答を読み取れませんでした",
} as const satisfies Record<GhQueryFailure, string>;

/** 環境変数のトークンを GitHub が断ったときの文。直し方は、出す側が添える。文の終わりの「。」も、出す側が決める。 */
export const GH_TOKEN_REJECTED_TEXT =
  "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした";
