import type { RunLimitsSaveFailure } from "@/client/features/products/api/products-api";
import { PRODUCT_NOT_FOUND_MESSAGE } from "@/client/features/products/lib/product-errors";
import {
  connectionFailureMessage,
  type FormErrors,
  groupFieldErrors,
} from "@/client/lib/form-errors";

/** 実行の上限の欄。画面の上からの並び。サーバーの `RUN_LIMIT_FIELDS` と同じ名前である。 */
export const RUN_LIMIT_FIELDS = ["timeLimitMinutes", "budgetUsd"] as const;

export type RunLimitField = (typeof RUN_LIMIT_FIELDS)[number];

/** 欄ごとの選び方。全体に従うか、上書きするか。 */
export type RunLimitMode = "follow" | "override";

/** 欄ごとの名前。エラーの文の頭と、読み上げの名前に使う。 */
const RUN_LIMIT_NAMES: Readonly<Record<RunLimitField, string>> = {
  timeLimitMinutes: "時間",
  budgetUsd: "金額",
};

/**
 * 全体の値を、単位を付けた言葉にする。
 *
 * @param field 欄。
 * @param value 全体の設定の今の値。
 * @returns `60分` か `$10.00` の形の文。
 */
function runLimitValueText(field: RunLimitField, value: number): string {
  return field === "timeLimitMinutes" ? `${value}分` : `$${value.toFixed(2)}`;
}

/**
 * 「全体に従う」の選択肢の名前。今の全体の値を言葉で添え、読み上げでも聞けるようにする。
 *
 * @param field 欄。
 * @param factoryValue 全体の設定の今の値。
 * @returns `全体に従う（60分）` の形の文。
 */
export function followLabel(
  field: RunLimitField,
  factoryValue: number,
): string {
  return `全体に従う（${runLimitValueText(field, factoryValue)}）`;
}

/**
 * 欄の選び方と文字から、送る値を決める。
 *
 * 全体に従うなら null を送る。数に読めない文字は、文字のまま送り、サーバーに断らせる。決まりの SSOT をサーバーに置くため。
 *
 * @param mode 欄の選び方。
 * @param text 欄の文字。
 * @returns 送る値。
 */
export function runLimitSentValue(
  mode: RunLimitMode,
  text: string,
): number | string | null {
  if (mode === "follow") return null;
  const trimmed = text.trim();
  const value = Number(trimmed);
  return trimmed === "" || !Number.isFinite(value) ? trimmed : value;
}

type RunLimitsFieldError = Extract<
  RunLimitsSaveFailure,
  { readonly reason: "invalid" }
>["errors"][number];

// 欄のエラーの文。範囲は、サーバーが返した値で書く。文の形は、設定の画面の数の欄の文にそろえる。
function describeRunLimitError(
  error: RunLimitsFieldError,
  name: string | undefined,
): string {
  const subject = name === undefined ? "" : `${name}は`;
  if (error.code !== "out_of_range") return `${subject}数で入れてください。`;
  const kind = error.integer ? "整数" : "数";
  // 範囲の数の前には空白を置くので、欄の名前の後にも空白を足す。
  const lead = subject === "" ? "" : `${subject} `;
  return `${lead}${error.min} から ${error.max} の${kind}で入れてください。`;
}

/**
 * 保存の失敗を、欄の下と、保存の操作の近くに出す文にする。
 *
 * @param failure 実行の上限の更新の失敗。
 * @returns 欄ごとの文と、欄に結べない文。
 */
export function runLimitsFailureMessages(
  failure: RunLimitsSaveFailure,
): FormErrors<RunLimitField> {
  switch (failure.reason) {
    case "invalid":
      return groupFieldErrors(failure.errors, RUN_LIMIT_FIELDS, (error) => {
        // 欄が2つ並ぶので、文の頭の欄の名前で、どちらの誤りかを伝える。
        const field = RUN_LIMIT_FIELDS.find((name) => name === error.field);
        return describeRunLimitError(
          error,
          field === undefined ? undefined : RUN_LIMIT_NAMES[field],
        );
      });
    case "not_found":
      return { fields: {}, form: PRODUCT_NOT_FOUND_MESSAGE };
    case "network":
    case "server":
      return { fields: {}, form: connectionFailureMessage(failure.reason) };
  }
}
