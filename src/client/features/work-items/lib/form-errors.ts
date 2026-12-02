import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";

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
      return "選択肢から選んでください。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/** エラーを結ぶ欄の名前。 */
export type ErrorField = "title" | "kind" | "description";

// 画面の上から並べた欄。
const FIELD_ORDER = [
  "title",
  "kind",
  "description",
] as const satisfies readonly ErrorField[];

function isErrorField(field: string): field is ErrorField {
  return FIELD_ORDER.some((name) => name === field);
}

/** ダイアログに出すエラー。場所ごとに、最初の1件の文だけを持つ。 */
export type FormErrors = {
  readonly fields: Readonly<Partial<Record<ErrorField, string>>>;
  /** どの欄にも結べないエラーの文。保存ボタンの近くに出す。 */
  readonly form: string | undefined;
};

export const NO_ERRORS: FormErrors = { fields: {}, form: undefined };

/**
 * サーバーのエラーを、出す場所ごとに振り分ける。
 *
 * @param errors 追加と更新の API が返したエラー。
 * @returns 欄とフォーム全体ごとの文。同じ場所のエラーは、最初の1件だけを使う。
 */
export function toFormErrors(errors: readonly ApiFieldError[]): FormErrors {
  const fields: Partial<Record<ErrorField, string>> = {};
  let form: string | undefined;

  for (const error of errors) {
    const message = describeFieldError(error);
    if (isErrorField(error.field)) {
      fields[error.field] ??= message;
    } else {
      // 本文が JSON として読めなかったときの、`field` が空のエラーなど。
      form ??= message;
    }
  }
  return { fields, form };
}

/**
 * 画面の上から見て、最初にエラーのある欄を返す。
 *
 * フォーム全体のエラーだけのときは、移す先がない。その文は読み上げで知らせる。
 *
 * @param errors 振り分けたエラー。
 * @returns フォーカスを移す欄。エラーのある欄がなければ undefined。
 */
export function firstErrorField(errors: FormErrors): ErrorField | undefined {
  return FIELD_ORDER.find((name) => errors.fields[name] !== undefined);
}

const SAVE_FAILURE_MESSAGES = {
  network: "サーバーに接続できませんでした。もう一度お試しください。",
  server: "サーバーでエラーが起きました。もう一度お試しください。",
  not_found: "この項目は見つかりません。",
} as const;

/**
 * 欄に結べない保存の失敗を、保存の操作の近くに出す文にする。
 *
 * @param reason 失敗の理由。`network` は通信の失敗、`server` はサーバーのエラー、`not_found` は項目がないこと。
 * @returns 保存の操作の近くに出す日本語の文。
 */
export function saveFailureMessage(
  reason: keyof typeof SAVE_FAILURE_MESSAGES,
): string {
  return SAVE_FAILURE_MESSAGES[reason];
}

/** 保存の失敗。入力が決まりに合わなかったときは、サーバーのエラーを持つ。 */
type SaveFailure =
  | { readonly reason: "invalid"; readonly errors: readonly ApiFieldError[] }
  | { readonly reason: keyof typeof SAVE_FAILURE_MESSAGES };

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
