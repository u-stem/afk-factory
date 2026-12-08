import type {
  ApprovalFormValues,
  ApprovalList,
} from "@/client/lib/approval-form";
import type { ApprovalFailureReason } from "@/client/lib/approval-text";
import {
  firstErrorField,
  type FormErrors,
  groupFieldErrors,
} from "@/client/lib/form-errors";
import type { ApprovalFieldError } from "@/shared/api-types";

/**
 * 承認の失敗。`invalid` は、設定の形をサーバーが受け付けなかったこと(400)で、欄ごとの誤りを持つ。
 * 誤りの `field` は、本文の中の欄の位置(リポジトリの案は `config.checks.0.name`、初期設定の実行は `checks.0.name`)である。
 * ほかの理由の意味は、`ApprovalFailureReason` にある。
 */
export type ApprovalFailure =
  | {
      readonly ok: false;
      readonly reason: Exclude<ApprovalFailureReason, "invalid">;
    }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApprovalFieldError[];
    };

/** 失敗の理由を、エラーの文にする関数。承認する相手ごとに、`not_found` の文が違う(`approvalFailureMessage`)。 */
export type ApprovalFailureText = (reason: ApprovalFailureReason) => string;

/**
 * 確かめのダイアログの、誤りを結ぶ欄の名前。
 *
 * 行の欄は、行の ID で名指す。誤りが届いた後に行を足し消ししても、誤りが同じ行に付いたままになるため。
 * 並びの名前だけのもの(`setup` など)は、並びそのもの(行の数)の誤りで、「足す」に結ぶ。
 */
export type ApprovalField =
  | ApprovalList
  | "prTemplate"
  | `setup.${string}`
  | `checks.${string}.name`
  | `checks.${string}.run`
  | `protectedPaths.${string}`;

/**
 * `setup` か `protectedPaths` の1行の欄の名前。
 *
 * @param list 並びの名前。
 * @param id 行の ID。
 * @returns 欄の名前。
 */
export function rowField(
  list: "setup" | "protectedPaths",
  id: string,
): `setup.${string}` | `protectedPaths.${string}` {
  return `${list}.${id}`;
}

/**
 * `checks` の1行の、名前かコマンドの欄の名前。
 *
 * @param id 行の ID。
 * @param part 名前(`name`)かコマンド(`run`)か。
 * @returns 欄の名前。
 */
export function checkField(
  id: string,
  part: "name" | "run",
): `checks.${string}.name` | `checks.${string}.run` {
  return `checks.${id}.${part}`;
}

/**
 * 画面の上から並べた欄の名前。並びの誤りの欄は、その並びの行の後に置く(「足す」の位置)。
 *
 * @param values 入力。
 * @returns 欄の名前の並び。
 */
export function approvalFieldOrder(
  values: ApprovalFormValues,
): ApprovalField[] {
  return [
    ...values.setup.map((row) => rowField("setup", row.id)),
    "setup",
    ...values.checks.flatMap((row) => [
      checkField(row.id, "name"),
      checkField(row.id, "run"),
    ]),
    "checks",
    "prTemplate",
    ...values.protectedPaths.map((row) => rowField("protectedPaths", row.id)),
    "protectedPaths",
  ];
}

type ErrorOf<C extends ApprovalFieldError["code"]> = Extract<
  ApprovalFieldError,
  { readonly code: C }
>;

// 誤りの種類ごとの、欄の下の文。文は欄の下に出すので、欄の名前は含めない。
// 上限と下限の値は、サーバーが返した値を使う(docs/ui/principles.md の「フォーム」)。
const FIELD_ERROR_TEXTS: {
  readonly [C in ApprovalFieldError["code"]]: (error: ErrorOf<C>) => string;
} = {
  required: () => "入力してください。",
  too_long: (error) => `${error.max}文字以内で入力してください。`,
  too_many: (error) => `${error.max} 件までにしてください。`,
  too_few: (error) => `${error.min} 件以上足してください。`,
  invalid_command: () => "英数字、記号、空白だけで、1行に書いてください。",
  invalid_path: () => "改行などの制御文字は使えません。",
  invalid_name: () => "英数字と、. _ - の記号だけで書いてください。",
  duplicate_name: () => "ほかの検証と同じ名前です。",
  not_in_draft: () => "この案には、足せる CLAUDE.md がありません。",
  invalid_type: () => "入力の形式が正しくありません。",
};

function describe<C extends ApprovalFieldError["code"]>(
  error: ErrorOf<C>,
): string {
  const text: (error: ErrorOf<C>) => string = FIELD_ERROR_TEXTS[error.code];
  return text(error);
}

// 本文の位置を、欄の名前にする。結べない位置なら undefined。
// 位置の番号は、送った入力の行の位置である。
function locate(
  path: readonly string[],
  submitted: ApprovalFormValues,
): ApprovalField | undefined {
  const [list, index, part] = path;
  const at = <R>(rows: readonly R[]): R | undefined =>
    index === undefined || !/^\d+$/.test(index)
      ? undefined
      : rows[Number(index)];
  switch (list) {
    case "prTemplate":
      return path.length === 1 ? "prTemplate" : undefined;
    case "setup":
    case "protectedPaths": {
      if (path.length === 1) return list;
      const rows: readonly { readonly id: string }[] = submitted[list];
      const row = path.length === 2 ? at(rows) : undefined;
      return row === undefined ? undefined : rowField(list, row.id);
    }
    case "checks": {
      if (path.length === 1) return "checks";
      const row = path.length === 3 ? at(submitted.checks) : undefined;
      if (row === undefined || (part !== "name" && part !== "run")) {
        return undefined;
      }
      return checkField(row.id, part);
    }
    default:
      return undefined;
  }
}

/**
 * 承認に失敗したときに、ダイアログに出すエラーを作る。
 *
 * 欄の誤り(400)は、送った入力の行に結び、欄の下に出す。欄に結べない誤り(本文の形、`CLAUDE.md` を足すかなど)は、保存の操作の近くに出す。
 * ほかの失敗(通信とサーバーの失敗など)も、保存の操作の近くに出す。
 * 誤りの位置は、`config` の下にあっても(リポジトリの案の承認)、本文の直下にあっても(初期設定の実行の承認)、同じ欄に結ぶ。
 *
 * @param failure 承認の失敗。
 * @param submitted 送った入力。誤りの位置の番号を、この入力の行に当てる。
 * @param failureText 失敗の理由ごとの文。
 * @returns 欄とフォーム全体ごとの文。同じ欄の誤りは、最初の1件だけを使う。
 */
export function approvalFailureErrors(
  failure: ApprovalFailure,
  submitted: ApprovalFormValues,
  failureText: ApprovalFailureText,
): FormErrors<ApprovalField> {
  if (failure.reason !== "invalid") {
    return { fields: {}, form: failureText(failure.reason) };
  }
  const located = failure.errors.map((error) => {
    const parts = error.field.split(".");
    // `CLAUDE.md` を足すかの誤りは、設定の欄に結べない。誤りの文を、保存の操作の近くに出す。
    if (parts[0] === "claudeMd") return { field: "", message: describe(error) };
    const field = locate(
      parts[0] === "config" ? parts.slice(1) : parts,
      submitted,
    );
    return field === undefined
      ? // 結べない誤りは、空の欄の名前にして、フォーム全体のエラーにする。
        { field: "", message: failureText("invalid") }
      : { field, message: describe(error) };
  });
  return groupFieldErrors(
    located,
    approvalFieldOrder(submitted),
    (error) => error.message,
  );
}

/**
 * 画面の上から見て、最初にエラーのある欄を返す。保存に失敗した後に、フォーカスを移す先にする。
 *
 * @param errors 振り分けたエラー。
 * @param values 今の入力。消した行の欄は選ばない。
 * @returns 欄の名前。エラーのある欄がなければ undefined。
 */
export function firstApprovalErrorField(
  errors: FormErrors<ApprovalField>,
  values: ApprovalFormValues,
): ApprovalField | undefined {
  return firstErrorField(errors, approvalFieldOrder(values));
}
