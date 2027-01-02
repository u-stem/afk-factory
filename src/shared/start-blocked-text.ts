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
  | "codex_not_logged_in"
  | "gh_not_logged_in"
  | "leak_scanner_missing"
  | "gh_missing"
  | "gh_unexpected"
  | "gh_token_rejected";

/**
 * 着手を止めている理由と、してほしいことの文。ファクトリーの知らせと、ブラウザの通知が使う。文の終わりの「。」は、出す側が決める。
 *
 * 前の3つは、claude か codex のログインの問題の文である(`isLoginReason`)。
 */
export const START_BLOCKED_TEXTS = {
  not_logged_in: "claude にログインしてください",
  login_expired: "claude のログインの期限が切れました",
  codex_not_logged_in: "codex のログインを確認してください",
  gh_not_logged_in: "gh にログインしてください",
  leak_scanner_missing: "betterleaks を入れてください",
  gh_missing: GH_QUERY_FAILURE_TEXTS.gh_missing,
  gh_unexpected: GH_QUERY_FAILURE_TEXTS.gh_unexpected,
  gh_token_rejected: GH_TOKEN_REJECTED_TEXT,
} as const satisfies Record<StartBlockedReason, string>;

/**
 * 理由が、この Mac の前で誰かが何かをしないと解けないものかを答える。
 *
 * @param reason 着手しなかった理由。なければ null。
 */
export function isStartBlockedReason(
  reason: string | null,
): reason is StartBlockedReason {
  return reason !== null && Object.hasOwn(START_BLOCKED_TEXTS, reason);
}

// claude か codex のログインの問題。
const LOGIN_REASONS = [
  "not_logged_in",
  "login_expired",
  "codex_not_logged_in",
] as const satisfies readonly StartBlockedReason[];

/**
 * 理由が、claude か codex のログインの問題かを答える。設定の「作業」のページに、ログインの行がある。
 *
 * @param reason 着手しなかった理由。なければ null。
 */
export function isLoginReason(
  reason: string | null,
): reason is (typeof LOGIN_REASONS)[number] {
  return LOGIN_REASONS.some((candidate) => candidate === reason);
}

/**
 * 着手が止まっている理由の通知に添える、止まっているものの文。
 *
 * 通知は、してほしいこと(`START_BLOCKED_TEXTS`)だけでは、何が困るのかが分からない。そこで、止まっているものを添える。
 */
export const START_BLOCKED_CONSEQUENCE = "自動進行が止まっています";

/**
 * PR の確認待ちと入力待ちと、要件と設計の確認待ちが上限に達して、着手を控えているときの文。ファクトリーの知らせと、ブラウザの通知の題が使う。文の終わりの「。」は、出す側が決める。
 *
 * 入力待ちは、人の答えを待っている止まりだけを数える。要件と設計の確認待ちは、要件か設計の門で人の承認を待っている実行を数える。0件の側は、文に書かない。
 * どれも0件なら、PR の確認待ちを書く。
 *
 * @param inReviewCount 確認待ちのタスクの数。
 * @param awaitingInputCount 人の答えを待っている入力待ちの止まりの数。
 * @param gateReviewCount 要件か設計の門で、人の承認を待っている実行の数。
 */
export function reviewBacklogText(
  inReviewCount: number,
  awaitingInputCount: number,
  gateReviewCount: number,
): string {
  const parts = [
    ...(inReviewCount === 0 ? [] : [`PR の確認待ちが${inReviewCount}件`]),
    ...(awaitingInputCount === 0 ? [] : [`入力待ちが${awaitingInputCount}件`]),
    ...(gateReviewCount === 0
      ? []
      : [`要件と設計の確認待ちが${gateReviewCount}件`]),
  ];
  return `${parts.length === 0 ? `PR の確認待ちが${inReviewCount}件` : parts.join("、")}あるため待っています`;
}

/**
 * 着手を控えているときの通知に添える、してほしいことの文。通知は、止まっているものではなく、これをすると進むことを添える。
 *
 * 数えているものに合わせて、してほしいことを書く。
 *
 * @param inReviewCount 確認待ちのタスクの数。
 * @param awaitingInputCount 人の答えを待っている入力待ちの止まりの数。
 * @param gateReviewCount 要件か設計の門で、人の承認を待っている実行の数。
 */
export function reviewBacklogConsequence(
  inReviewCount: number,
  awaitingInputCount: number,
  gateReviewCount: number,
): string {
  const wanted = [
    ...(inReviewCount === 0 ? [] : ["PR を確認する"]),
    ...(awaitingInputCount === 0 ? [] : ["入力待ちに対応する"]),
    ...(gateReviewCount === 0 ? [] : ["要件と設計を確認する"]),
  ];
  // どれも0件なら、PR の確認待ちを書く(`reviewBacklogText` と同じ)。
  const actions = wanted.length === 0 ? ["PR を確認する"] : wanted;
  const last = actions.slice(-1);
  const earlier = actions.slice(0, -1).map((action) => `${action}か、`);
  return `${earlier.join("")}${last.join("")}と次のタスクに着手します`;
}
