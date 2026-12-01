import type {
  AddWorkItemBody,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";

/**
 * 受け入れ条件の行の上限。
 *
 * サーバーの追加のユースケース(`server/application/add-work-item.ts`)の上限と揃える。
 * 送るときの検査はサーバーが行う。ここでは、行を足せなくするためだけに使う。
 */
export const MAX_CRITERIA_ROWS = 20;

/** 種別の既定。 */
export const DEFAULT_KIND: WorkItemKind = "feature";

/** 受け入れ条件の1行。`id` は画面の中だけで使う。フォーカスと、エラーを出す行の特定に使う。 */
export type CriterionRow = { readonly id: string; readonly text: string };

/** 追加のダイアログの入力。 */
export type AddFormValues = {
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly description: string;
  /** 1行以上ある。 */
  readonly rows: readonly CriterionRow[];
};

/**
 * 空の入力を作る。種別は「機能」、受け入れ条件は空の1行にする。
 *
 * @param rowId 最初の行に付ける ID。
 */
export function createEmptyForm(rowId: string): AddFormValues {
  return {
    title: "",
    kind: DEFAULT_KIND,
    description: "",
    rows: [{ id: rowId, text: "" }],
  };
}

/**
 * まだ何も書いていないかを判定する。種別は見ない。
 *
 * @param values 調べる入力。
 */
export function isBlankForm(values: AddFormValues): boolean {
  return (
    values.title === "" &&
    values.description === "" &&
    values.rows.every((row) => row.text === "")
  );
}

/**
 * 行をもう足せるかを判定する。
 *
 * @param rows 今の行。
 */
export function canAddRow(rows: readonly CriterionRow[]): boolean {
  return rows.length < MAX_CRITERIA_ROWS;
}

/**
 * 指定した行の下に、空の行を足す。
 *
 * @param rows 今の行。
 * @param index この位置の行の下に足す。0 から数える。
 * @param rowId 足す行の ID。
 * @returns 足した後の行。上限に達していれば、元の行をそのまま返す。
 */
export function insertRowAfter(
  rows: readonly CriterionRow[],
  index: number,
  rowId: string,
): readonly CriterionRow[] {
  if (!canAddRow(rows)) return rows;
  return [
    ...rows.slice(0, index + 1),
    { id: rowId, text: "" },
    ...rows.slice(index + 1),
  ];
}

/**
 * 行を消し、次にフォーカスを移す行を決める。
 *
 * @param rows 今の行。
 * @param index 消す行の位置。0 から数える。
 * @returns 消した後の行と、フォーカスを移す行の ID(前の行、なければ次の行)。
 *     1行だけのときは消さず、`focusRowId` を undefined にする。
 */
export function removeRow(
  rows: readonly CriterionRow[],
  index: number,
): { rows: readonly CriterionRow[]; focusRowId: string | undefined } {
  if (rows.length <= 1) return { rows, focusRowId: undefined };
  const next = rows.filter((_row, position) => position !== index);
  const focus = next[Math.max(0, index - 1)];
  return { rows: next, focusRowId: focus?.id };
}

/** 送る本文と、送った配列の位置から画面の行への対応。 */
export type AddRequest = {
  readonly body: AddWorkItemBody;
  /** `sentRowIds[i]` が、送った `acceptanceCriteria[i]` の行の ID である。 */
  readonly sentRowIds: readonly string[];
};

/**
 * 入力から、追加の API に送る本文を作る。
 *
 * 空白だけの受け入れ条件の行は捨てる。前後の空白を除くのはサーバーが行うので、文字はそのまま送る。
 *
 * @param values ダイアログの入力。
 * @returns 本文と、エラーを正しい行に出すための対応。
 */
export function buildAddRequest(values: AddFormValues): AddRequest {
  const sent = values.rows.filter((row) => row.text.trim() !== "");
  return {
    body: {
      title: values.title,
      kind: values.kind,
      description: values.description,
      acceptanceCriteria: sent.map((row) => row.text),
    },
    sentRowIds: sent.map((row) => row.id),
  };
}
