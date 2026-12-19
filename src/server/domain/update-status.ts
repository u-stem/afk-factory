/** 新しい版があっても、更新できない理由。 */
export const UPDATE_BLOCKERS = ["dirty", "diverged"] as const;

/** 更新できない理由。`dirty` はコミットしていない変更があること、`diverged` は更新先に含まれないコミットがあること。 */
type UpdateBlocker = (typeof UPDATE_BLOCKERS)[number];

/**
 * 1回の確かめで分かったこと。
 *
 * - `current`: 最新である
 * - `available`: 新しいリリースがある。`tag` はそのタグ、`blocker` は更新できない理由で、更新できるなら null
 * - `not-service`: このサーバーは、サービスとして動いていない。更新の対象になるチェックアウトがない
 */
export type UpdateObservation =
  | { readonly kind: "current" }
  | {
      readonly kind: "available";
      readonly tag: string;
      readonly blocker: UpdateBlocker | null;
    }
  | { readonly kind: "not-service" };

/**
 * 画面と API が示す、新しい版の状態。
 *
 * 確かめた結果(`UpdateObservation`)に、次の2つを足す。
 * - `checking`: 起動してから、まだ確かめ終えていない
 * - `unknown`: 確かめられなかった。ネットワークか gh のログインか、git が動かなかった
 */
export type UpdateStatus =
  | UpdateObservation
  | { readonly kind: "checking" }
  | { readonly kind: "unknown" };

/**
 * 確かめた後の状態を決める。
 *
 * 確かめられたなら、その結果にする。
 * 確かめられなかったときは、前に「新しい版がある」と分かっていれば保つ。
 * 一時の失敗で、見つけた新しい版を、画面から消さないため。ほかの状態は、確認できないにする。
 *
 * @param previous 確かめる前の状態。
 * @param outcome 確かめた結果。確かめられなかったときは `"failed"`。
 */
export function nextUpdateStatus(
  previous: UpdateStatus,
  outcome: UpdateObservation | "failed",
): UpdateStatus {
  if (outcome !== "failed") return outcome;
  return previous.kind === "available" ? previous : { kind: "unknown" };
}

/** 新しいリリースを確かめる間隔(ミリ秒)。 */
export const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

/** 確かめられなかった後に、取り直すまでの間(ミリ秒)。 */
export const UPDATE_RETRY_DELAY_MS = 60 * 1000;

/** 確かめられなかった後に、続けて取り直す回数の上限。 */
export const UPDATE_RETRY_LIMIT = 3;

/**
 * 次の確かめまでの間を決める。
 *
 * ログインの直後は、ネットワークがまだ使えず、最初の確かめが失敗しうる。
 * 失敗の後は、短い間で、上限の回数まで取り直す。それでも失敗するなら、ふつうの間隔に戻す。
 *
 * @param failuresInARow 続けて確かめられなかった回数。確かめられたら 0。
 * @returns 次の確かめまでの間(ミリ秒)。
 */
export function nextUpdateCheckDelayMs(failuresInARow: number): number {
  return failuresInARow >= 1 && failuresInARow <= UPDATE_RETRY_LIMIT
    ? UPDATE_RETRY_DELAY_MS
    : UPDATE_CHECK_INTERVAL_MS;
}
