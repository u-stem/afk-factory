/** 項目の状態を変える操作。今の状態ではできないことがある。 */
export type ConflictAction =
  | "hold"
  | "release"
  | "pause"
  | "resume"
  | "cancel"
  | "retry"
  | "uncancel"
  | "withdraw";

// 項目を主語にした文の、主語より後ろ。先頭の読点は、主語に続けるときだけ要る。
const REASONS = {
  hold: "今、保留にできません。",
  release: "今、保留を解けません。",
  pause: "今、一時停止できません。",
  resume: "今、再開できません。",
  cancel: "今、中止できません。",
  retry: "今、やり直せません。",
  uncancel: "、もう元に戻せません。",
  withdraw: "今、修正の依頼を取り消せません。",
} as const satisfies Record<ConflictAction, string>;

const SUBJECT = "この項目は";

/**
 * 今の状態ではできなかったときの文。画面のトーストと、`afkctl` の失敗の文が同じ文を使う。
 *
 * @param action できなかった操作。
 * @returns 項目を主語にした1文。
 */
export function conflictText(action: ConflictAction): string {
  return `${SUBJECT}${REASONS[action]}`;
}

/**
 * 項目の名前の後ろに続ける、今の状態ではできなかったことの文。
 *
 * 名前を添えた行(`#4 「…」: …`)では、「この項目は」が名前と重なるので、主語を除く。
 *
 * @param action できなかった操作。
 * @returns 主語のない文。
 */
export function conflictReason(action: ConflictAction): string {
  return REASONS[action].replace(/^、/, "");
}

/**
 * 修正依頼を出す操作が、今の状態では断られた理由。名前は、API の 409 の `reason` と同じ(`docs/development/entries.md` の「409 の本文」)。
 *
 * 取り消す操作の `not_withdrawable` は、ほかの状態の操作と同じく、`conflictText("withdraw")` の文で伝える。
 */
const REQUEST_CONFLICT_TEXTS = {
  not_change_requestable: "この項目は今、修正を依頼できません。",
  setup_not_change_requestable: "初期設定の項目には、修正を依頼できません。",
  change_request_queued:
    "この項目には、実行を始めていない修正依頼が、もうあります。",
} as const;

/** 修正依頼を出す操作が、今の状態では断られた理由。 */
export type RequestConflictReason = keyof typeof REQUEST_CONFLICT_TEXTS;

function isRequestConflictReason(
  value: unknown,
): value is RequestConflictReason {
  return (
    typeof value === "string" && Object.hasOwn(REQUEST_CONFLICT_TEXTS, value)
  );
}

/**
 * 修正依頼を出す操作の 409 の本文から、断られた理由を読む。
 *
 * サーバーが理由を足した後の、古い画面の応答も見分けるため、知らない理由は読まない。
 * 本文は信頼しない値として扱う。JSON として読めても、オブジェクトでなければ(`null` など)、理由を持たない。
 *
 * @param body 409 の本文を JSON として読んだ値。
 * @returns 断られた理由。理由を読めないときは undefined。
 */
export function requestConflictReasonOf(
  body: unknown,
): RequestConflictReason | undefined {
  if (typeof body !== "object" || body === null || !("reason" in body)) {
    return undefined;
  }
  return isRequestConflictReason(body.reason) ? body.reason : undefined;
}

/**
 * 修正依頼を出す操作が、今の状態では断られたときの文。ダイアログの保存の操作の近くに出す。
 *
 * @param reason 断られた理由。知らない理由(新しいサーバーが足したもの)は、`undefined` で受け、確認待ちでない項目と同じ文にする。
 * @returns 1文。
 */
export function requestConflictText(
  reason: RequestConflictReason | undefined,
): string {
  return REQUEST_CONFLICT_TEXTS[reason ?? "not_change_requestable"];
}

/**
 * PR を閉じてやり直す操作が、断られたときと、途中で止まったときの文。画面と `afkctl` が同じ文を使う。
 *
 * - `refused`: 今の状態ではできなかった(確認待ちでない、PR がもう閉じているかマージされている、状態が動いた)。何も閉じていない
 * - `closed`: PR は閉じて、項目は中止になったが、やり直しが続かなかった。普通の「やり直す」で続けられる
 * - `closeFailed`: GitHub が PR を閉じさせなかった(503)。何も変わっていない
 */
export const CLOSE_AND_RETRY_TEXTS = {
  refused: "この項目は今、PR を閉じてやり直せません。",
  closed: "PR は閉じましたが、やり直せませんでした。",
  closeFailed: "PR を閉じられませんでした。",
} as const;

/**
 * PR を閉じてやり直す操作の 409 の本文が、PR を閉じた後に止まったことを表すか。
 *
 * 閉じた後に止まるのは、やり直しが断られた(`not_retryable`)ときだけである。
 * ほかの理由は、何も閉じる前に断られている。理由を読めない本文も、何も閉じていないものとして扱う。
 *
 * @param body 409 の本文を JSON として読んだ値。信頼しない値として扱い、オブジェクトでなければ、閉じていないとする。
 */
export function stoppedAfterClose(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "reason" in body &&
    body.reason === "not_retryable"
  );
}
