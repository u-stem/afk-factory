import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";
import {
  type ConnectionFailure,
  connectionFailureMessage,
  firstErrorField as firstErrorFieldIn,
  type FormErrors as SharedFormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";

/**
 * サーバーのエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限などの値は、サーバーが返した値を使う。
 *
 * @param error 追加と更新の API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeFieldError(error: ApiFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "invalid_value":
      // プロダクトの欄の invalid_value は、選んだプロダクトが別のタブなどで消されたことを表す。
      // リポジトリの欄の invalid_value は、選んだリポジトリがプロダクトから外されたか、プロダクトが変わったことを表す。
      switch (error.field) {
        case "productId":
          return "選んだプロダクトは削除されました。選び直してください。";
        case "repository":
          return "このリポジトリは選べません。選び直してください。";
        default:
          return "選択肢から選んでください。";
      }
    // locked は、進行中、一時停止、確認待ちの項目のプロダクトかリポジトリを変えようとしたことを表す。
    // 開いている間に着手されたときなどに届く。
    case "locked":
      return "進行中、一時停止、確認待ちの間は変えられません。";
    // out_of_range は、作業項目の API は返さない。設定の API と共有する型を網羅するために、形式の誤りと同じ文にする。
    case "out_of_range":
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/** エラーを結ぶ欄の名前。 */
export type ErrorField =
  "title" | "kind" | "productId" | "repository" | "description";

// 画面の上から並べた欄。
const FIELD_ORDER = [
  "title",
  "kind",
  "productId",
  "repository",
  "description",
] as const satisfies readonly ErrorField[];

/** 作業項目のダイアログに出すエラー。 */
export type FormErrors = SharedFormErrors<ErrorField>;

/**
 * サーバーのエラーを、出す場所ごとに振り分ける。
 *
 * @param errors 追加と更新の API が返したエラー。
 * @returns 欄とフォーム全体ごとの文。同じ場所のエラーは、最初の1件だけを使う。
 */
export function toFormErrors(errors: readonly ApiFieldError[]): FormErrors {
  return groupFieldErrors(errors, FIELD_ORDER, describeFieldError);
}

/**
 * 画面の上から見て、最初にエラーのある欄を返す。
 *
 * @param errors 振り分けたエラー。
 * @returns フォーカスを移す欄。エラーのある欄がなければ undefined。
 */
export function firstErrorField(errors: FormErrors): ErrorField | undefined {
  return firstErrorFieldIn(errors, FIELD_ORDER);
}

/** 欄に結べない保存の失敗の理由。 */
type SaveFailureReason = ConnectionFailure | "not_found";

/**
 * 欄に結べない保存の失敗を、保存の操作の近くに出す文にする。
 *
 * @param reason 失敗の理由。`network` は通信の失敗、`server` はサーバーのエラー、`not_found` は項目がないこと。
 * @returns 保存の操作の近くに出す日本語の文。
 */
export function saveFailureMessage(reason: SaveFailureReason): string {
  return reason === "not_found"
    ? "この項目は見つかりません。"
    : connectionFailureMessage(reason);
}

/** 保存の失敗。入力が決まりに合わなかったときは、サーバーのエラーを持つ。 */
type SaveFailure =
  | { readonly reason: "invalid"; readonly errors: readonly ApiFieldError[] }
  | { readonly reason: SaveFailureReason };

/**
 * 保存の失敗を、ダイアログに出すエラーにする。
 *
 * @param failure 追加か更新の API を呼んだ結果のうち、失敗のもの。
 * @returns 入力が決まりに合わなければ欄ごとの文を、そうでなければ保存の操作の近くに出す文を持つエラー。
 */
export function saveFailureErrors(failure: SaveFailure): FormErrors {
  return failure.reason === "invalid"
    ? toFormErrors(failure.errors)
    : { ...NO_ERRORS, form: saveFailureMessage(failure.reason) };
}
