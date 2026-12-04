/** 着手しなかった理由。確かめる順に並べてある。 */
export type StartIdleReason =
  | "auto_run_off"
  | "busy"
  | "not_logged_in"
  | "login_expired"
  | "gh_not_logged_in"
  | "review_backlog"
  | "usage_limited"
  | "usage_threshold"
  | "nothing_to_start";

/** 着手の結果。`started` は、着手した作業項目の ID。 */
export type StartNextResult =
  { readonly started: string } | { readonly idle: StartIdleReason };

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
