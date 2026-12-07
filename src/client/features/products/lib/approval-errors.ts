import type {
  ApprovalFailure,
  ApprovalFieldError,
} from "@/client/features/products/api/products-api";
import type {
  ApprovalFormValues,
  ApprovalList,
} from "@/client/features/products/lib/approval-form";
import { preparationFailureMessage } from "@/client/features/products/lib/preparation-text";
import {
  firstErrorField,
  type FormErrors,
  groupFieldErrors,
} from "@/client/lib/form-errors";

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

// 欄の文の値。文は欄の下に出すので、欄の名前は含めない。
const REQUIRED = "入力してください。";
const INVALID = "入力の形式が正しくありません。";

// 本文の位置を、欄の名前と、その欄に送った値にする。結べない位置なら undefined。
// 位置の番号は、送った入力の行の位置である。
function locate(
  path: readonly string[],
  submitted: ApprovalFormValues,
):
  | {
      readonly field: ApprovalField;
      readonly sent: string | readonly unknown[];
    }
  | undefined {
  const [list, index, part] = path;
  const at = <R>(rows: readonly R[]): R | undefined =>
    index === undefined || !/^\d+$/.test(index)
      ? undefined
      : rows[Number(index)];
  switch (list) {
    case "prTemplate":
      return path.length === 1
        ? { field: "prTemplate", sent: submitted.prTemplate }
        : undefined;
    case "setup":
    case "protectedPaths": {
      if (path.length === 1) return { field: list, sent: submitted[list] };
      if (path.length !== 2) return undefined;
      if (list === "setup") {
        const row = at(submitted.setup);
        return row && { field: rowField(list, row.id), sent: row.run };
      }
      const row = at(submitted.protectedPaths);
      return row && { field: rowField(list, row.id), sent: row.path };
    }
    case "checks": {
      if (path.length === 1) return { field: "checks", sent: submitted.checks };
      const row = at(submitted.checks);
      if (row === undefined || (part !== "name" && part !== "run")) {
        return undefined;
      }
      return { field: checkField(row.id, part), sent: row[part] };
    }
    default:
      return undefined;
  }
}

// 誤りの種類と、送った値から、欄の下の文を作る。
// 上限などの決まりは書かない(docs/ui/principles.md の「フォーム」)。サーバーは種類しか返さないので、送った値で言い分ける。
function describe(
  code: ApprovalFieldError["code"],
  sent: string | readonly unknown[],
): string {
  if (code === "duplicate_name") return "ほかの検証と同じ名前です。";
  if (typeof sent === "string") return sent.trim() === "" ? REQUIRED : INVALID;
  // 並びの誤りは、行の数の誤りである。空なら足りず、行があれば多すぎる。
  return sent.length === 0
    ? "1 つ以上足してください。"
    : "数が多すぎます。減らしてください。";
}

/**
 * 承認に失敗したときに、ダイアログに出すエラーを作る。
 *
 * 欄の誤り(400)は、送った入力の行に結び、欄の下に出す。欄に結べない誤り(本文の形など)は、保存の操作の近くに出す。
 * ほかの失敗(通信とサーバーの失敗など)も、保存の操作の近くに出す。
 *
 * @param failure 承認の失敗。
 * @param submitted 送った入力。誤りの位置の番号を、この入力の行に当てる。
 * @returns 欄とフォーム全体ごとの文。同じ欄の誤りは、最初の1件だけを使う。
 */
export function approvalFailureErrors(
  failure: ApprovalFailure,
  submitted: ApprovalFormValues,
): FormErrors<ApprovalField> {
  if (failure.reason !== "invalid") {
    return { fields: {}, form: preparationFailureMessage(failure.reason) };
  }
  const located = failure.errors.map((error) => {
    const [root, ...path] = error.field.split(".");
    const place = root === "config" ? locate(path, submitted) : undefined;
    return place === undefined
      ? // 結べない誤りは、空の欄の名前にして、フォーム全体のエラーにする。
        { field: "", message: preparationFailureMessage("invalid") }
      : { field: place.field, message: describe(error.code, place.sent) };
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
