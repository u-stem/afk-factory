/** フォームに出すエラー。場所ごとに、最初の1件の文だけを持つ。 */
export type FormErrors<Field extends string> = {
  readonly fields: Readonly<Partial<Record<Field, string>>>;
  /** どの欄にも結べないエラーの文。保存ボタンの近くに出す。 */
  readonly form: string | undefined;
};

/**
 * 欄が1つのフォームの、保存の失敗の文。
 *
 * `field` は欄の下に出す文、`form` は欄に結べない文(通信の失敗など)。どちらもなければ undefined。
 */
export type SingleFieldMessages = {
  readonly field: string | undefined;
  readonly form: string | undefined;
};

/** エラーのない状態。どの欄の名前のフォームにも使える。 */
export const NO_ERRORS: FormErrors<never> = { fields: {}, form: undefined };

function isField<Field extends string>(
  order: readonly Field[],
  field: string,
): field is Field {
  return order.some((name) => name === field);
}

/**
 * サーバーのエラーを、出す場所ごとに振り分ける。
 *
 * @param errors サーバーが返したエラー。`field` が欄の名前に当たらないものは、フォーム全体のエラーにする。
 * @param order 画面の上から並べた欄の名前。
 * @param describe エラーの1件から、画面に出す文を作る関数。
 * @returns 欄とフォーム全体ごとの文。同じ場所のエラーは、最初の1件だけを使う。
 */
export function groupFieldErrors<
  Field extends string,
  E extends { readonly field: string },
>(
  errors: readonly E[],
  order: readonly Field[],
  describe: (error: E) => string,
): FormErrors<Field> {
  const fields: Partial<Record<Field, string>> = {};
  let form: string | undefined;

  for (const error of errors) {
    const message = describe(error);
    const { field } = error;
    if (isField(order, field)) {
      fields[field] ??= message;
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
 * @param order 画面の上から並べた欄の名前。
 * @returns フォーカスを移す欄。エラーのある欄がなければ undefined。
 */
export function firstErrorField<Field extends string>(
  errors: FormErrors<NoInfer<Field>>,
  order: readonly Field[],
): Field | undefined {
  return order.find((name) => errors.fields[name] !== undefined);
}

const CONNECTION_FAILURE_MESSAGES = {
  network: "サーバーに接続できませんでした。もう一度お試しください。",
  server: "サーバーでエラーが起きました。もう一度お試しください。",
} as const;

/** 欄に結べない通信の失敗の理由。`network` は通信の失敗、`server` はサーバーのエラー。 */
export type ConnectionFailure = keyof typeof CONNECTION_FAILURE_MESSAGES;

/**
 * 通信の失敗を、保存の操作の近くに出す文にする。
 *
 * @param reason 失敗の理由。
 * @returns 保存の操作の近くに出す日本語の文。
 */
export function connectionFailureMessage(reason: ConnectionFailure): string {
  return CONNECTION_FAILURE_MESSAGES[reason];
}
