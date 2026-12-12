import type {
  Run,
  WorkLogEntry,
} from "@/client/features/work-items/api/work-items-api";
import { attemptText } from "@/client/features/work-items/lib/run-labels";
import { RUN_RESULT_LABELS } from "@/shared/run-labels";

/** 作業ログのタブに出す、ファクトリーが書いた文。エージェントの文とは混ぜない。 */
export const WORK_LOG_TEXTS = {
  empty: "作業ログはまだありません。",
  headCut: "長いため、前の部分を省いています。",
  cut: "長いため、後ろを省いています。",
  omitted: "（途中を省いています）",
  noOutput: "出力はありません。",
  noResult: "結果はありません。",
  pending: "結果待ち",
  error: "エラー",
  launch: "起動",
  end: "終了",
  endError: "エラーで終了",
  thinking: "考え",
  input: "入力",
  result: "結果",
  runPicker: "回",
  list: "作業ログ",
} as const;

/** 実行の回のうち、作業ログの選択に使う分。 */
type LogRun = Pick<Run, "id" | "attempt" | "result">;

/** 作業ログのタブが見せる実行の選び方。 */
export type LogRunSelection<T extends LogRun> =
  | { readonly kind: "none" }
  | { readonly kind: "found"; readonly run: T }
  | { readonly kind: "unknown" };

/**
 * URL の問い合わせ `run` の値を読む。
 *
 * 文字列でないものと空の文字列は、指定なしとして扱う。
 *
 * @param value 問い合わせの値。
 * @returns 実行の ID。指定なしなら undefined。
 */
export function parseLogRun(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * 作業ログを見せる実行を決める。
 *
 * 指定がなければ、いちばん新しい実行にする。指定が、この項目の実行にないときは `unknown` で、画面は「見つかりません」にする。
 *
 * @param runs 作業項目の実行。新しい順。
 * @param requested 問い合わせで指定された実行の ID。指定なしなら undefined。
 * @returns 選んだ実行。実行がなければ `none`。
 */
export function selectLogRun<T extends LogRun>(
  runs: readonly T[],
  requested: string | undefined,
): LogRunSelection<T> {
  if (requested === undefined) {
    const newest = runs[0];
    return newest === undefined
      ? { kind: "none" }
      : { kind: "found", run: newest };
  }
  const run = runs.find((candidate) => candidate.id === requested);
  return run === undefined ? { kind: "unknown" } : { kind: "found", run };
}

/** 回の選択肢。 */
export type LogRunOption = {
  readonly id: string;
  readonly label: string;
};

/**
 * 回を選ぶ欄の選択肢を、回の見出しと同じ言葉で作る(「3 回目 · 失敗」)。
 *
 * @param runs 作業項目の実行。新しい順。
 * @returns 新しい順の選択肢。
 */
export function logRunOptions(runs: readonly LogRun[]): LogRunOption[] {
  return runs.map((run) => ({
    id: run.id,
    label: `${attemptText(run.attempt)} · ${RUN_RESULT_LABELS[run.result]}`,
  }));
}

/**
 * 回を選ぶ欄を出すか。選べる回が2つ以上あるときだけ。
 *
 * @param runs 作業項目の実行。
 */
export function showsRunPicker(runs: readonly unknown[]): boolean {
  return runs.length >= 2;
}

/**
 * 閉じた行に出す、1行の見出し。最初の空でない行を、前後の空白を除いて返す。
 *
 * @param text 件の文。
 * @returns 1行の文。空の文なら空の文字列。
 */
export function previewLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? ""
  );
}

/**
 * 結果をまだ待っている道具の呼び出しの位置を決める。
 *
 * 進行中の実行の、最後の起動で、終了の件がまだ後にないときだけ、結果のない呼び出しが待っている。
 * 前の起動の呼び出しは、結果を待たずに終わっている。
 *
 * @param entries 作業ログの件。ファイルの順。
 * @param running 見せている実行が進行中か。
 * @returns 待っている呼び出しの、件の中の位置。
 */
export function pendingToolIndexes(
  entries: readonly WorkLogEntry[],
  running: boolean,
): ReadonlySet<number> {
  if (!running) return new Set();
  const lastLaunch = entries.findLastIndex((entry) => entry.kind === "launch");
  const lastEnd = entries.findLastIndex((entry) => entry.kind === "end");
  if (lastEnd > lastLaunch) return new Set();
  const pending = new Set<number>();
  entries.forEach((entry, index) => {
    if (index > lastLaunch && entry.kind === "tool" && entry.result === null) {
      pending.add(index);
    }
  });
  return pending;
}

type ToolEntry = Extract<WorkLogEntry, { kind: "tool" }>;

/** 道具の結果の見せ方。 */
export type ToolResultView =
  | { readonly kind: "pending" }
  | { readonly kind: "missing" }
  | { readonly kind: "empty"; readonly error: boolean }
  | {
      readonly kind: "text";
      readonly head: string;
      /** null でなければ、真ん中を省いている。`head` の後に、省いたことを示して、続ける。 */
      readonly tail: string | null;
      readonly error: boolean;
    };

/**
 * 道具の結果を、見せ方に決める。
 *
 * @param result 件の結果。
 * @param pending 結果をまだ待っているか(`pendingToolIndexes`)。
 */
export function toolResultView(
  result: ToolEntry["result"],
  pending: boolean,
): ToolResultView {
  if (result === null)
    return pending ? { kind: "pending" } : { kind: "missing" };
  if (result.head === "" && (result.tail === null || result.tail === "")) {
    return { kind: "empty", error: result.error };
  }
  return {
    kind: "text",
    head: result.head,
    tail: result.tail,
    error: result.error,
  };
}

/** 道具の行の見出しに添える印。 */
export type ToolMark = "pending" | "error" | null;

/**
 * 道具の行の見出しに添える印を決める。色だけでなく、文字でも伝える。
 *
 * @param view 結果の見せ方。
 */
export function toolMarkOf(view: ToolResultView): ToolMark {
  if (view.kind === "pending") return "pending";
  return (view.kind === "text" || view.kind === "empty") && view.error
    ? "error"
    : null;
}

/** ページのスクロールの位置と大きさ。 */
export type ScrollMetrics = {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
};

/** 終わりにいるとみなす余裕(px)。1行ほど。 */
export const FOLLOW_TOLERANCE_PX = 32;

/**
 * 画面が、ページの終わりにいるか。いれば、新しい件が足されたとき、終わりに付いていく。
 *
 * ページが画面に収まるときも、終わりにいる。
 *
 * @param metrics ページのスクロールの位置と大きさ。
 */
export function shouldStickToBottom(metrics: ScrollMetrics): boolean {
  return (
    metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <=
    FOLLOW_TOLERANCE_PX
  );
}
