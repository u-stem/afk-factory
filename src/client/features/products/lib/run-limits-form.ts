import type { RunLimitsSaveFailure } from "@/client/features/products/api/products-api";
import { PRODUCT_NOT_FOUND_MESSAGE } from "@/client/features/products/lib/product-errors";
import {
  connectionFailureMessage,
  type FormErrors,
  groupFieldErrors,
} from "@/client/lib/form-errors";

/** 1回の実行の上限の欄。画面の左からの並び。サーバーの `RUN_LIMIT_FIELDS` と同じ名前である。 */
export const RUN_LIMIT_FIELDS = ["timeLimitMinutes", "budgetUsd"] as const;

export type RunLimitField = (typeof RUN_LIMIT_FIELDS)[number];

/** プロダクトが持つ上書き。null は、全体に従う。 */
export type LoadedRunLimits = Readonly<Record<RunLimitField, number | null>>;

/**
 * 欄の組の下書きと、下書きが最後に合わせた loader の値。
 *
 * 欄の文字が空なら、全体に従う。
 */
export type RunLimitsDraft = {
  readonly fields: Readonly<Record<RunLimitField, string>>;
  readonly basis: LoadedRunLimits;
};

function textOf(value: number | null): string {
  return value === null ? "" : String(value);
}

/**
 * loader の値から、下書きを作る。
 *
 * @param loaded プロダクトが今持つ上書き。
 * @returns 欄を loader の値にした下書き。全体に従う欄は空にする。
 */
export function runLimitsDraftOf(loaded: LoadedRunLimits): RunLimitsDraft {
  return {
    fields: {
      timeLimitMinutes: textOf(loaded.timeLimitMinutes),
      budgetUsd: textOf(loaded.budgetUsd),
    },
    basis: loaded,
  };
}

/**
 * loader の値が、下書きが合わせた値と同じか。
 *
 * @param draft 今の下書き。
 * @param loaded loader が読んだ値。
 */
export function followsLoadedRunLimits(
  draft: RunLimitsDraft,
  loaded: LoadedRunLimits,
): boolean {
  return RUN_LIMIT_FIELDS.every(
    (field) => draft.basis[field] === loaded[field],
  );
}

/**
 * loader の値と違う欄のうち、最初のものを返す。`30.0` のような書き方だけの違いは、同じ値とみなす。
 *
 * @param draft 今の下書き。
 * @returns 最初の欄。どの欄も同じ値なら undefined。
 */
export function firstUnsavedRunLimit(
  draft: RunLimitsDraft,
): RunLimitField | undefined {
  return RUN_LIMIT_FIELDS.find(
    (field) => runLimitSentValue(draft.fields[field]) !== draft.basis[field],
  );
}

/**
 * 読み直しで値が変わったときに、欄を合わせる。
 *
 * 欄ごとに、文字が前の値のままなら、人が触っていないとみなして、新しい値に合わせる。
 * 触った欄は残す。打ちかけの文字を、読み直しで消さないため。
 * 文字の欄の `followLoadedText` と同じ決まりである。
 *
 * @param draft 今の下書き。
 * @param loaded loader が読んだ値。
 * @returns 合わせた下書き。`basis` は、いつも `loaded` にする。
 */
export function followLoadedRunLimits(
  draft: RunLimitsDraft,
  loaded: LoadedRunLimits,
): RunLimitsDraft {
  const keep = (field: RunLimitField) =>
    draft.fields[field] === textOf(draft.basis[field])
      ? textOf(loaded[field])
      : draft.fields[field];
  return {
    fields: {
      timeLimitMinutes: keep("timeLimitMinutes"),
      budgetUsd: keep("budgetUsd"),
    },
    basis: loaded,
  };
}

/**
 * 値を保存して読み直した後に、欄を、保存した値にする。
 *
 * サーバーは、数を整えて保存する(` 30 ` や `30.0` は `30` になる)。欄にも、整えた後の値を出すため。
 * 空白だけの欄は、全体に従うとして保存するので、空にする。
 * 保存を待つ間に触った欄は、触った後のまま残す。
 * 文字の欄の `settleSavedText` と同じ決まりである。
 *
 * @param draft 読み直した後の下書き。`basis` は、保存した値である。
 * @param sent 保存に送ったときの欄。
 * @returns 合わせた下書き。
 */
export function settleSavedRunLimits(
  draft: RunLimitsDraft,
  sent: RunLimitsDraft["fields"],
): RunLimitsDraft {
  const settle = (field: RunLimitField) =>
    draft.fields[field] === sent[field]
      ? textOf(draft.basis[field])
      : draft.fields[field];
  return {
    fields: {
      timeLimitMinutes: settle("timeLimitMinutes"),
      budgetUsd: settle("budgetUsd"),
    },
    basis: draft.basis,
  };
}

/** 欄ごとの名前。エラーの文の頭と、読み上げの名前に使う。 */
export const RUN_LIMIT_NAMES: Readonly<Record<RunLimitField, string>> = {
  timeLimitMinutes: "時間",
  budgetUsd: "金額",
};

/**
 * 全体の値を、空の欄の薄い文字にする。単位は、欄の横に別に出すので付けない。
 *
 * @param field 欄。
 * @param factoryValue 全体の設定の今の値。
 * @returns `60` か `10.00` の形の文。
 */
export function runLimitPlaceholder(
  field: RunLimitField,
  factoryValue: number,
): string {
  return field === "timeLimitMinutes"
    ? String(factoryValue)
    : factoryValue.toFixed(2);
}

/**
 * 上書きしている欄の、全体の値を言う文。
 *
 * 空の欄では、薄い文字が全体の値を見せる。打つと薄い文字が消えるので、代わりにこの文で見せる。
 *
 * @param fields 欄の今の文字。空白だけの欄は、空として扱う(`runLimitSentValue`)。
 * @param factory 全体の設定の今の値。
 * @returns 全体の値を、上書きしている欄の分だけ並べた文。どちらの欄も空なら undefined。
 */
export function runLimitFactoryNote(
  fields: RunLimitsDraft["fields"],
  factory: Readonly<Record<RunLimitField, number>>,
): string | undefined {
  const time = fields.timeLimitMinutes.trim() !== "";
  const budget = fields.budgetUsd.trim() !== "";
  const minutes = `${factory.timeLimitMinutes}分`;
  const dollars = `$${factory.budgetUsd.toFixed(2)}`;
  if (time && budget) return `全体の設定は${minutes}と ${dollars} です。`;
  if (time) return `全体の設定は${minutes}です。`;
  return budget ? `全体の設定は ${dollars} です。` : undefined;
}

/**
 * 欄の文字から、送る値を決める。
 *
 * 空の欄は、全体に従うとして null を送る。数に読めない文字は、文字のまま送り、サーバーに断らせる。決まりの SSOT をサーバーに置くため。
 *
 * @param text 欄の文字。
 * @returns 送る値。
 */
export function runLimitSentValue(text: string): number | string | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : trimmed;
}

/**
 * 欄の打ちかけの値から、実行に効く上限を決める。
 *
 * 空の欄は、全体の値を使う。正の数に読めない間は、保存した上書きを使い、それもなければ全体の値を使う。
 *
 * @param fields 欄の文字。
 * @param loaded プロダクトが今持つ上書きと、全体の値(`factory`)。
 */
export function runLimitValuesOf(
  fields: RunLimitsDraft["fields"],
  loaded: LoadedRunLimits & {
    readonly factory: Readonly<Record<RunLimitField, number>>;
  },
): Readonly<Record<RunLimitField, number>> {
  const of = (field: RunLimitField) => {
    const sent = runLimitSentValue(fields[field]);
    if (sent === null) return loaded.factory[field];
    return typeof sent === "number" && sent > 0
      ? sent
      : (loaded[field] ?? loaded.factory[field]);
  };
  return {
    timeLimitMinutes: of("timeLimitMinutes"),
    budgetUsd: of("budgetUsd"),
  };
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
