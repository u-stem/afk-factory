import type { RedoGateResult } from "@/client/features/work-items/api/work-items-api";
import type { RedoTarget } from "@/client/features/work-items/lib/gate-review";
import {
  connectionFailureMessage,
  type FormErrors as SharedFormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";
import { describeFieldError } from "@/shared/field-error-text";
import {
  GATE_DOCUMENT_TEXTS,
  REDO_FROM_REQUIREMENTS_TEXTS,
} from "@/shared/gate-document-text";

/** やり直しのダイアログで、エラーを結ぶ欄の名前。欄は、注文だけである。 */
type RedoErrorField = "note";

const FIELD_ORDER = ["note"] as const satisfies readonly RedoErrorField[];

/** やり直しのダイアログに出すエラー。 */
export type RedoFormErrors = SharedFormErrors<RedoErrorField>;

/** タスクか実行がないときの、ダイアログのエラーの文。 */
export const REDO_NOT_FOUND_MESSAGE = "このタスクは見つかりません。";

/**
 * 注文が、何も書いていないのと同じか。送れるかを決めるのに使う。
 *
 * @param note 入力。
 * @returns 前後の空白を除いて空なら true。
 */
export function isBlankRedoNote(note: string): boolean {
  return note.trim() === "";
}

/**
 * やり直しを頼んだ結果のうち、失敗を、ダイアログに出すエラーにする。
 *
 * 注文が決まりに合わなければ、欄の下に出す。今の文書ではやり直せなかったことと、通信やサーバーの失敗は、送る操作の近くに出す。
 *
 * 設計の確認から要件をやり直したときは、設計も書き直すので、足りない上限の文も、それに合わせる。
 *
 * @param target やり直しの対象。
 * @param failure やり直しを頼んだ結果のうち、失敗のもの。
 * @returns ダイアログに出すエラー。
 */
export function redoFailureErrors(
  target: Pick<RedoTarget, "document" | "gate">,
  failure: Exclude<RedoGateResult, { readonly ok: true }>,
): RedoFormErrors {
  const texts = GATE_DOCUMENT_TEXTS[target.document];
  const fromDesign = target.gate !== target.document;
  switch (failure.reason) {
    case "invalid":
      return groupFieldErrors(failure.errors, FIELD_ORDER, describeFieldError);
    case "stale":
      return {
        ...NO_ERRORS,
        form: fromDesign ? REDO_FROM_REQUIREMENTS_TEXTS.stale : texts.redoStale,
      };
    case "worktree_missing":
      return {
        ...NO_ERRORS,
        form: fromDesign
          ? REDO_FROM_REQUIREMENTS_TEXTS.worktreeMissing
          : texts.redoWorktreeMissing,
      };
    case "unaffordable":
      return {
        ...NO_ERRORS,
        form: fromDesign
          ? REDO_FROM_REQUIREMENTS_TEXTS.unaffordable
          : texts.redoUnaffordable,
      };
    case "not_found":
      return { ...NO_ERRORS, form: REDO_NOT_FOUND_MESSAGE };
    case "network":
    case "server":
      return {
        ...NO_ERRORS,
        form: connectionFailureMessage(failure.reason),
      };
  }
}

/**
 * 設計のやり直しを頼めなかったときに、画面を読み直すか。
 *
 * 見せた文書が今と違うときと、タスクがないときは、画面が古いので、読み直して今の状態を出す。
 *
 * @param failure やり直しを頼んだ結果のうち、失敗のもの。
 */
export function reloadsAfterRedoFailure(
  failure: Exclude<RedoGateResult, { readonly ok: true }>,
): boolean {
  return failure.reason === "stale" || failure.reason === "not_found";
}
