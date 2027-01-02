import type { GhFailure } from "@/server/domain/gh-failure";
import { isOneOf } from "@/server/domain/is-one-of";

/**
 * 着手しなかった理由。確かめる順に並べてある。
 *
 * `held` は、更新の準備のために、新しい作業の開始を止めていること(`FactoryHold`)。ほかのどの理由よりも先に確かめる。
 * `update_pending` は、実行が動いている間に、自動の更新を予約できるので、合間をつくるために新しい作業を始めないこと。
 * 枠が埋まっているだけのとき(`busy`)と見分けるために分ける。
 * `codex_not_logged_in` は、設定が codex のモデルを選んでいるのに、codex にログインしていないこと。
 * `gh_missing` から `gh_token_rejected` は、使うリポジトリを GitHub で確かめられず、その回の着手を見送ったこと。
 * gh のログインがないことは、確かめの途中で分かっても `gh_not_logged_in` にする。
 */
export type StartIdleReason =
  | "held"
  | "auto_run_off"
  | "busy"
  | "update_pending"
  | "not_logged_in"
  | "login_expired"
  | "codex_not_logged_in"
  | "gh_not_logged_in"
  | "leak_scanner_missing"
  | "review_backlog"
  | "usage_limited"
  | "usage_threshold"
  | Exclude<GhFailure, "gh_unauthenticated">
  | "nothing_to_start";

/** 着手の結果。`started` は着手したタスクの ID。 */
export type StartNextResult =
  { readonly started: string } | { readonly idle: StartIdleReason };

/**
 * 着手の確かめが、タスクを始めたかを答える。
 *
 * 1回の確かめで始めるのは1件だけである。始めたら、空いた枠をすぐ埋めるため、続けてもう1回確かめる。
 * 始めなかった確かめの後は続けない。続けても、同じ理由で終わるだけである。
 *
 * @param result 着手の確かめの結果。
 */
export function startedSomething(result: StartNextResult): boolean {
  return "started" in result;
}

/** 最後の着手の確かめの結果を、メモリに持つ。サーバーを起こし直すと消える。 */
export type StartState = {
  record(result: StartNextResult): void;
  /** 最後の確かめが着手しなかったときの理由。まだ確かめていないか、最後に着手したなら null。 */
  lastIdleReason(): StartIdleReason | null;
};

/**
 * 空の、着手の結果の置き場を作る。
 *
 * @returns 着手のユースケースが記録し、ファクトリーの状態のユースケースが読む置き場。
 */
export function createStartState(): StartState {
  let last: StartNextResult | null = null;
  return {
    record: (result) => {
      last = result;
    },
    lastIdleReason: () => (last !== null && "idle" in last ? last.idle : null),
  };
}

/**
 * gh で GitHub に問い合わせられなかった理由を、着手しなかった理由にする。
 *
 * @param failure 問い合わせの失敗の種類。
 * @returns ログインしていなければ `gh_not_logged_in`、ほかは同じ名前の理由。
 */
export function ghFailureIdleReason(failure: GhFailure): StartIdleReason {
  return failure === "gh_unauthenticated" ? "gh_not_logged_in" : failure;
}

// この Mac の前で誰かが何かをしないと解けない理由。
const PERSON_REASONS = [
  "not_logged_in",
  "login_expired",
  "codex_not_logged_in",
  "gh_not_logged_in",
  "leak_scanner_missing",
  "gh_missing",
  "gh_unexpected",
  "gh_token_rejected",
] as const;

// ほかの理由の解け方。
const OTHER_RESOLUTIONS = {
  usage_limited: "itself",
  usage_threshold: "itself",
  review_backlog: "itself",
  gh_timeout: "itself",
  gh_network: "itself",
  gh_rate_limited: "itself",
  held: "none",
  auto_run_off: "none",
  busy: "none",
  // 実行が動いている間だけの理由なので、`busy` と同じく解くことがない。スリープの防ぎ方を、`busy` のときと変えないため。
  update_pending: "none",
  nothing_to_start: "none",
} as const satisfies Record<
  Exclude<StartIdleReason, (typeof PERSON_REASONS)[number]>,
  "itself" | "none"
>;

/**
 * 着手しなかった理由を、解け方で3つに振り分ける。
 *
 * - `itself`: 時間が経つか、人が別の場所から PR を取り込むと、この Mac の前で誰かが何かをしなくても解ける
 * - `person`: この Mac の前で誰かが何かをしないと解けない。`reason` は、振り分けた後の理由
 * - `none`: 解くことがない(着手の確かめが、そもそも着手の対象にしない)
 *
 * `gh_unexpected` は、原因が分からず、時間が経っても解けるとは言えないので、`person` に置く。
 * 理由を足したら、ここで振り分けるまで型検査が通らない。スリープの防止と通知が、同じ振り分けを使う。
 *
 * @param reason 着手しなかった理由。
 * @returns 解け方。
 */
export function classifyIdleReason(reason: StartIdleReason) {
  return isOneOf(PERSON_REASONS, reason)
    ? ({ resolution: "person", reason } as const)
    : ({ resolution: OTHER_RESOLUTIONS[reason] } as const);
}
