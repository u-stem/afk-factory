import type {
  NameFieldError,
  NameSaveFailure,
} from "@/client/features/products/api/products-api";
import {
  connectionFailureMessage,
  type FormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";

/** プロダクトがないとき(別のタブで消したなど)の文。保存の失敗と、元に戻すの失敗で使う。 */
export const PRODUCT_NOT_FOUND_MESSAGE = "このプロダクトは見つかりません。";

// 名前のダイアログの欄。
const NAME_FIELDS = ["name"] as const;

/** 名前のダイアログに出すエラー。 */
export type NameFormErrors = FormErrors<"name">;

/**
 * 名前の欄のエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限の値は、サーバーが返した値を使う(決まりの正本を domain の1か所にするため)。
 *
 * @param error 追加と改名の API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeNameError(error: NameFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "name_taken":
      return "同じ名前のプロダクトがあります。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/**
 * 名前の保存の失敗を、ダイアログに出すエラーにする。
 *
 * @param failure 追加か改名の API の失敗。
 * @returns 欄のエラーなら名前の欄の文を、そうでなければ保存の操作の近くに出す文を持つエラー。
 */
export function nameSaveFailureErrors(
  failure: NameSaveFailure,
): NameFormErrors {
  if (failure.reason === "invalid") {
    return groupFieldErrors(failure.errors, NAME_FIELDS, describeNameError);
  }
  if (failure.reason === "not_found") {
    return { ...NO_ERRORS, form: PRODUCT_NOT_FOUND_MESSAGE };
  }
  return { ...NO_ERRORS, form: connectionFailureMessage(failure.reason) };
}
