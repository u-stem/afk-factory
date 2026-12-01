import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";

/**
 * サーバーのエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限などの値は、サーバーが返した値を使う。
 *
 * @param error 追加の API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeFieldError(error: ApiFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "too_few":
      return `${error.min}件以上入力してください。`;
    case "too_many":
      return `${error.max}件以内にしてください。`;
    case "invalid_value":
      return "選択肢から選んでください。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/**
 * エラーを結ぶ欄の名前。
 *
 * `acceptanceCriteria` は件数のエラーで、受け入れ条件の見出しの下に出す。
 */
type ErrorField = "title" | "kind" | "description" | "acceptanceCriteria";

// 画面の上から並べた欄。件数のエラーは、受け入れ条件の見出しの下にあり、行より上に出る。
const FIELD_ORDER = [
  "title",
  "kind",
  "description",
  "acceptanceCriteria",
] as const satisfies readonly ErrorField[];

function isErrorField(field: string): field is ErrorField {
  return FIELD_ORDER.some((name) => name === field);
}

/** ダイアログに出すエラー。場所ごとに、最初の1件の文だけを持つ。 */
export type FormErrors = {
  readonly fields: Readonly<Partial<Record<ErrorField, string>>>;
  /** 受け入れ条件の行の ID ごとの文。 */
  readonly rows: Readonly<Record<string, string>>;
  /** どの欄にも結べないエラーの文。保存ボタンの近くに出す。 */
  readonly form: string | undefined;
};

export const NO_ERRORS: FormErrors = { fields: {}, rows: {}, form: undefined };

const ROW_FIELD = /^acceptanceCriteria\.(\d+)$/;

/**
 * サーバーのエラーを、出す場所ごとに振り分ける。
 *
 * 受け入れ条件の行のエラー(`acceptanceCriteria.2` など)は、送った配列の位置から画面の行に戻す。
 * 空の行を捨てて送るので、送った位置と画面の行の位置は一致しないことがある。
 *
 * @param errors 追加の API が返したエラー。
 * @param sentRowIds 送った配列の位置ごとの、画面の行の ID。
 * @returns 欄、行、フォーム全体ごとの文。同じ場所のエラーは、最初の1件だけを使う。
 */
export function toFormErrors(
  errors: readonly ApiFieldError[],
  sentRowIds: readonly string[],
): FormErrors {
  const fields: Partial<Record<ErrorField, string>> = {};
  const rows: Record<string, string> = {};
  let form: string | undefined;

  for (const error of errors) {
    const message = describeFieldError(error);
    const position = ROW_FIELD.exec(error.field)?.[1];
    const rowId =
      position === undefined ? undefined : sentRowIds[Number(position)];
    if (rowId !== undefined) {
      rows[rowId] ??= message;
    } else if (isErrorField(error.field)) {
      fields[error.field] ??= message;
    } else {
      // 本文が JSON として読めなかったときの、`field` が空のエラーなど。
      form ??= message;
    }
  }
  return { fields, rows, form };
}

/** エラーのあと、フォーカスを移す先。欄の `acceptanceCriteria` は、受け入れ条件の最初の行を指す。 */
export type FocusTarget =
  | { readonly kind: "field"; readonly field: ErrorField }
  | { readonly kind: "row"; readonly rowId: string };

/**
 * 画面の上から見て、最初にエラーのある欄を返す。
 *
 * フォーム全体のエラーだけのときは、移す先がない。その文は読み上げで知らせる。
 *
 * @param errors 振り分けたエラー。
 * @param rowIds 画面の行の ID。上から順に並べる。
 * @returns フォーカスを移す先。エラーのある欄がなければ undefined。
 */
export function firstErrorTarget(
  errors: FormErrors,
  rowIds: readonly string[],
): FocusTarget | undefined {
  const field = FIELD_ORDER.find((name) => errors.fields[name] !== undefined);
  if (field !== undefined) return { kind: "field", field };
  const rowId = rowIds.find((id) => errors.rows[id] !== undefined);
  return rowId === undefined ? undefined : { kind: "row", rowId };
}
