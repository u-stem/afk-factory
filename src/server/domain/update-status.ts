/** 新しい版があっても、更新できない理由。 */
export const UPDATE_BLOCKERS = ["dirty", "diverged"] as const;

/** 更新できない理由。`dirty` はコミットしていない変更があること、`diverged` は更新先に含まれないコミットがあること。 */
type UpdateBlocker = (typeof UPDATE_BLOCKERS)[number];

/** チェックアウトの今の位置。 */
type CheckoutHead = {
  /** HEAD を指すリリースのタグ。なければ null。 */
  readonly tag: string | null;
  /** HEAD の完全なコミット。 */
  readonly commit: string;
};

/**
 * 1回の確かめで分かったこと。
 *
 * - `current`: 新しいリリースはない。`head` はチェックアウトの今の位置
 * - `available`: 新しいリリースがある。`tag` はそのタグ、`blocker` は更新できない理由で、更新できるなら null
 * - `not-service`: このサーバーは、サービスとして動いていない。更新の対象になるチェックアウトがない
 */
export type UpdateObservation =
  | { readonly kind: "current"; readonly head: CheckoutHead }
  | {
      readonly kind: "available";
      readonly tag: string;
      readonly blocker: UpdateBlocker | null;
    }
  | { readonly kind: "not-service" };

/**
 * 画面と API が示す、新しい版の状態。
 *
 * 確かめた結果(`UpdateObservation`)に、次を足す。
 * - `checking`: 起動してから、まだ確かめ終えていない
 * - `unknown`: 確かめられなかった。ネットワークか gh のログインか、git が動かなかった
 * - `restart-needed`: チェックアウトは新しい版に進んでいるが、サーバーはまだ前の版で動いている。`tag` と `commit` はチェックアウトの位置
 */
export type UpdateStatus =
  | { readonly kind: "checking" }
  | { readonly kind: "current" }
  | {
      readonly kind: "restart-needed";
      readonly tag: string | null;
      readonly commit: string;
    }
  | {
      readonly kind: "available";
      readonly tag: string;
      readonly blocker: UpdateBlocker | null;
    }
  | { readonly kind: "unknown" }
  | { readonly kind: "not-service" };

/**
 * 確かめた後の状態を決める。
 *
 * 確かめられたなら、その結果にする。
 * 新しいリリースがなくても、チェックアウトの位置が、サーバーの動かしている版と違えば、起こし直しが要る。
 * サーバー自身の版が分からないときは、比べず、最新とする。
 * 確かめられなかったときは、前に「新しい版がある」と分かっていれば保つ。
 * 一時の失敗で、見つけた新しい版を、画面から消さないため。ほかの状態は、確認できないにする。
 *
 * @param previous 確かめる前の状態。
 * @param outcome 確かめた結果。確かめられなかったときは `"failed"`。
 * @param serverCommit サーバー自身が動かしている版のコミット。分からなければ null。
 */
export function nextUpdateStatus(
  previous: UpdateStatus,
  outcome: UpdateObservation | "failed",
  serverCommit: string | null,
): UpdateStatus {
  if (outcome === "failed") {
    return previous.kind === "available" ? previous : { kind: "unknown" };
  }
  if (outcome.kind !== "current") return outcome;
  if (serverCommit === null || outcome.head.commit === serverCommit) {
    return { kind: "current" };
  }
  return {
    kind: "restart-needed",
    tag: outcome.head.tag,
    commit: outcome.head.commit,
  };
}

/**
 * 新しいリリースを確かめる間隔(ミリ秒)。
 *
 * リリースから更新までの待ちは、ほとんどがこの間隔である。確かめるのは軽いので、待ちを短くするほうを選ぶ。
 */
export const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;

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
