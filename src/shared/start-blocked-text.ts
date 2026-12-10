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
 * PR の確認待ちと入力待ちが上限に達して、着手を控えているときの文。ファクトリーの知らせと、ブラウザの通知の題が使う。文の終わりの「。」は、出す側が決める。
 *
 * 入力待ちは、人の答えを待っている止まりだけを数える。0件の側は、文に書かない。
 *
 * @param inReviewCount 確認待ちの項目の数。
 * @param awaitingInputCount 人の答えを待っている入力待ちの止まりの数。
 */
export function reviewBacklogText(
  inReviewCount: number,
  awaitingInputCount: number,
): string {
  if (awaitingInputCount === 0) {
    return `PR の確認待ちが ${inReviewCount} 件あるため、待っています`;
  }
  if (inReviewCount === 0) {
    return `入力待ちが ${awaitingInputCount} 件あるため、待っています`;
  }
  return `PR の確認待ちが ${inReviewCount} 件、入力待ちが ${awaitingInputCount} 件あるため、待っています`;
}

/**
 * 着手を控えているときの通知に添える、してほしいことの文。通知は、止まっているものではなく、これをすると進むことを添える。
 *
 * 数えているものに合わせて、してほしいことを書く。
 *
 * @param inReviewCount 確認待ちの項目の数。
 * @param awaitingInputCount 人の答えを待っている入力待ちの止まりの数。
 */
export function reviewBacklogConsequence(
  inReviewCount: number,
  awaitingInputCount: number,
): string {
  if (awaitingInputCount === 0) return "PR を確認すると、次の項目に着手します";
  if (inReviewCount === 0) return "入力待ちに答えると、次の項目に着手します";
  return "PR を確認するか、入力待ちに答えると、次の項目に着手します";
}
