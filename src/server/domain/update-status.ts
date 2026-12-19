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
