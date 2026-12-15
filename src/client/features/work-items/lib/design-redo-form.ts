import type { RedoDesignResult } from "@/client/features/work-items/api/work-items-api";
import {
  connectionFailureMessage,
  type FormErrors as SharedFormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";
import { describeFieldError } from "@/shared/field-error-text";

/** 設計のやり直しのダイアログで、エラーを結ぶ欄の名前。欄は、注文だけである。 */
type RedoErrorField = "note";

const FIELD_ORDER = ["note"] as const satisfies readonly RedoErrorField[];

/** 設計のやり直しのダイアログに出すエラー。 */
export type RedoFormErrors = SharedFormErrors<RedoErrorField>;

/** 見せた設計が、もう今の設計でないか、やり直せなくなっているときの、ダイアログのエラーの文。 */
export const DESIGN_REDO_STALE_MESSAGE =
  "この設計はもうやり直せません。画面を読み直しました。";

/** 作業のフォルダがなく、設計を書き直せないときの、ダイアログのエラーの文。 */
export const DESIGN_REDO_WORKTREE_MISSING_MESSAGE =
  "作業のフォルダが見つからないため、設計を書き直せません。中止してやり直してください。";

/** 設定の上限が低く、もう1つの設計を書けないときの、ダイアログのエラーの文。 */
export const DESIGN_REDO_UNAFFORDABLE_MESSAGE =
  "設定の金額か時間の上限が低く、設計を書き直せません。この設計で進めるか、上限を上げてください。";

/** 項目か実行がないときの、ダイアログのエラーの文。 */
export const DESIGN_REDO_NOT_FOUND_MESSAGE = "この項目は見つかりません。";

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
 * 設計のやり直しを頼んだ結果のうち、失敗を、ダイアログに出すエラーにする。
 *
 * 注文が決まりに合わなければ、欄の下に出す。今の設計ではやり直せなかったことと、通信やサーバーの失敗は、送る操作の近くに出す。
 *
 * @param failure 設計のやり直しを頼んだ結果のうち、失敗のもの。
 * @returns ダイアログに出すエラー。
 */
export function redoFailureErrors(
  failure: Exclude<RedoDesignResult, { readonly ok: true }>,
): RedoFormErrors {
  switch (failure.reason) {
    case "invalid":
      return groupFieldErrors(failure.errors, FIELD_ORDER, describeFieldError);
    case "stale":
      return { ...NO_ERRORS, form: DESIGN_REDO_STALE_MESSAGE };
    case "worktree_missing":
      return { ...NO_ERRORS, form: DESIGN_REDO_WORKTREE_MISSING_MESSAGE };
    case "design_unaffordable":
      return { ...NO_ERRORS, form: DESIGN_REDO_UNAFFORDABLE_MESSAGE };
    case "not_found":
      return { ...NO_ERRORS, form: DESIGN_REDO_NOT_FOUND_MESSAGE };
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
 * 見せた設計が今と違うときと、項目がないときは、画面が古いので、読み直して今の状態を出す。
 *
 * @param failure 設計のやり直しを頼んだ結果のうち、失敗のもの。
 */
export function reloadsAfterRedoFailure(
  failure: Exclude<RedoDesignResult, { readonly ok: true }>,
): boolean {
  return failure.reason === "stale" || failure.reason === "not_found";
}
