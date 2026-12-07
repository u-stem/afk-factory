import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/shared/gh-failure-text";

/**
 * 着手しなかった理由のうち、この Mac の前で誰かが何かをしないと解けないもの。
 *
 * サーバーの `classifyIdleReason` が `person` に振り分けるものと同じ。
 * 揃っていることは、`attention` を受け取る呼び出しで型が検査する。
 */
export type StartBlockedReason =
  | "not_logged_in"
  | "login_expired"
  | "gh_not_logged_in"
  | "leak_scanner_missing"
  | "gh_missing"
  | "gh_unexpected"
  | "gh_token_rejected";

/**
 * 着手を止めている理由と、してほしいことの文。ファクトリーの知らせと、ブラウザの通知が使う。文の終わりの「。」は、出す側が決める。
 *
 * 前の2つは、ログインの問題の文である。
 */
export const START_BLOCKED_TEXTS = {
  not_logged_in: "claude にログインしてください",
  login_expired: "claude のログインの期限が切れました",
  gh_not_logged_in: "gh にログインしてください",
  leak_scanner_missing: "gitleaks を入れてください",
  gh_missing: GH_QUERY_FAILURE_TEXTS.gh_missing,
  gh_unexpected: GH_QUERY_FAILURE_TEXTS.gh_unexpected,
  gh_token_rejected: GH_TOKEN_REJECTED_TEXT,
} as const satisfies Record<StartBlockedReason, string>;

/**
 * 着手が止まっている理由の通知に添える、止まっているものの文。
 *
 * 通知は、してほしいこと(`START_BLOCKED_TEXTS`)だけでは、何が困るのかが分からない。そこで、止まっているものを添える。
 */
export const START_BLOCKED_CONSEQUENCE = "自動進行が止まっています";

/**
 * 確認待ちが上限に達して、着手を控えているときの文。ファクトリーの知らせと、ブラウザの通知の題が使う。文の終わりの「。」は、出す側が決める。
 *
 * 件数は書かない。通知は、人の出番の項目(`attention`)だけから作り、件数を持たないため。
 * 上限に達している間の件数は、設定の「確認待ちの上限」と同じである。
 */
export const REVIEW_BACKLOG_TEXT = "確認待ちが上限に達しました";

/** 確認待ちの上限の通知に添える、してほしいことの文。通知は、止まっているものではなく、これをすると進むことを添える。 */
export const REVIEW_BACKLOG_CONSEQUENCE =
  "PR を確認すると、次の項目に着手します";
