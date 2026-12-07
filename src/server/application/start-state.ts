import type { GhFailure } from "@/server/domain/gh-failure";

/**
 * 着手しなかった理由。確かめる順に並べてある。
 *
 * `gh_missing` から `gh_token_rejected` は、使うリポジトリを GitHub で確かめられず、その回の着手を見送ったこと。
 * gh のログインがないことは、確かめの途中で分かっても `gh_not_logged_in` にする。
 */
export type StartIdleReason =
  | "auto_run_off"
  | "busy"
  | "not_logged_in"
  | "login_expired"
  | "gh_not_logged_in"
  | "leak_scanner_missing"
  | "review_backlog"
  | "usage_limited"
  | "usage_threshold"
  | Exclude<GhFailure, "gh_unauthenticated">
  | "nothing_to_start";

/** 着手の結果。`started` は着手した作業項目の ID、`drafting` は案作りを始めた準備の試みの ID。 */
export type StartNextResult =
  | { readonly started: string }
  | { readonly drafting: string }
  | { readonly idle: StartIdleReason };

/** 最後の着手の確かめの結果を、メモリに持つ。サーバーを起こし直すと消える。 */
export type StartState = {
  record(result: StartNextResult): void;
  /** 最後の確かめが着手しなかったときの理由。まだ確かめていないか、最後に着手したか案作りを始めたなら null。 */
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
