/** 項目の状態を変える操作。今の状態ではできないことがある。 */
export type ConflictAction =
  "hold" | "release" | "pause" | "resume" | "cancel" | "retry" | "uncancel";

// 項目を主語にした文の、主語より後ろ。先頭の読点は、主語に続けるときだけ要る。
const REASONS = {
  hold: "今、保留にできません。",
  release: "今、保留を解けません。",
  pause: "今、一時停止できません。",
  resume: "今、再開できません。",
  cancel: "今、中止できません。",
  retry: "今、やり直せません。",
  uncancel: "、もう元に戻せません。",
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

// サーバーが 409 の本文に載せる、今の状態ではできない理由の名前(`reason`)と、その操作。1対1に決まる。
const ACTIONS_BY_REASON: Readonly<Record<string, ConflictAction>> = {
  not_holdable: "hold",
  not_releasable: "release",
  not_pausable: "pause",
  not_resumable: "resume",
  not_cancelable: "cancel",
  not_retryable: "retry",
  not_undoable: "uncancel",
};

/**
 * サーバーが 409 で返した理由の名前から、できなかった操作を答える。
 *
 * @param reason 409 の本文の `reason`。
 * @returns 操作。状態を変える操作の理由でなければ undefined。
 */
export function conflictActionOf(reason: string): ConflictAction | undefined {
  return Object.hasOwn(ACTIONS_BY_REASON, reason)
    ? ACTIONS_BY_REASON[reason]
    : undefined;
}
