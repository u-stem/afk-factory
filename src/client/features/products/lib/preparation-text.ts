import type {
  DraftSummary,
  PreparationAction,
  PreparationActionFailure,
  PreparationSummary,
} from "@/client/features/products/api/products-api";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import {
  code,
  codeAfterBreak,
  plain,
  type TextPart,
} from "@/client/lib/text-parts";

/** 承認待ちの帯の見出し。作業項目の側の文(`run-labels.ts` の `config_awaiting_approval`)と揃える。 */
export const PREPARATION_TITLE = "設定の案を確かめてください";

/** 案を作っている間の、1行の小さな文。 */
export const PREPARATION_DRAFTING_TEXT = "設定の案を作っています";

/** 案作りの順番を待っている間の、1行の小さな文。 */
export const PREPARATION_QUEUED_TEXT = "設定の案を作る順番を待っています";

/** 案をやめた後の、1行の小さな文。後に「作り直す」を置く。 */
export const PREPARATION_DISMISSED_TEXT = "設定の案をやめました";

/** 案を作れなかった後の、1行の小さな文。押すと理由が開く。後に「作り直す」を置く。 */
export const PREPARATION_FAILED_TEXT = "設定の案を作れませんでした";

/** 見せた後に、試みか版が替わっていたときの、エラーのトーストの文。 */
export const PREPARATION_STALE_MESSAGE =
  "設定の案の状態が変わりました。もう一度確かめてください。";

/**
 * 承認待ちの帯の本文の頭の文。
 *
 * パス(`.afk-factory/config.json`)は、本文にここで1度だけ出す。
 * 理由と出どころが、エージェントの確かめていない説明であることも、ここで伝える。
 */
export const PREPARATION_LEAD: readonly TextPart[] = [
  plain("エージェントがリポジトリを読んで作った "),
  code(".afk-factory/config.json"),
  plain(
    " の案です。理由と出どころはエージェントの説明で、ファクトリーは確かめていません。",
  ),
];

type DraftCommandSummary = DraftSummary["setup"][number];
type ExcludedSummary = DraftSummary["excluded"][number];
type FailureKind = Extract<
  PreparationSummary,
  { kind: "failed" }
>["failureKind"];

const FAILURE_TEXTS = {
  timed_out: "時間の上限に達しました。",
  budget_exceeded: "費用の上限に達しました。",
  agent_error: "エージェントが失敗しました。",
  extension_mismatch: "エージェントの起動の確かめが合いませんでした。",
  worktree_changed: "読むだけの場所が書き換えられました。",
  worktree_unavailable: "読むだけの場所を作れませんでした。",
  invalid_draft: "案が決まった形に合いませんでした。",
  interrupted: "途中で止まることが続きました。",
  unexpected_error:
    "思わぬ失敗が起きました。サーバーのログを確かめてください。",
} as const satisfies Record<FailureKind, string>;

/**
 * 案を作れなかった理由の文。失敗の1行の小さな文を開いた中に出す。
 *
 * @param kind 失敗の種類。
 * @returns 日本語の文。
 */
export function draftFailureText(kind: FailureKind): string {
  return FAILURE_TEXTS[kind];
}

/**
 * コマンドの下に出す、出どころと理由の文。出どころがなければ、理由だけにする。
 *
 * @param command エージェントが書いた、出どころと理由。人が直したコマンドは、どちらも持たない。
 * @returns 文の片。パスと場所は名前の片にする。理由がなければ空。
 */
export function commandNoteParts(
  command: Pick<DraftCommandSummary, "source" | "reason">,
): TextPart[] {
  const { source, reason } = command;
  if (reason === null) return [];
  if (source === null) return [plain(reason)];
  return [
    code(source.path),
    // 場所の名前の前で改行してよい。パスと場所がつながって1行に収まらないとき、場所の名前を途中で折らないため。
    ...(source.key === null ? [] : [plain(" の "), codeAfterBreak(source.key)]),
    plain(" から"),
    // 「·」が行の頭に来ないよう、前の空白は改行しない空白にする。
    // 片を分けるのは、1つの片の中では、文節の切れ目(`Phrases`)が「·」の前に入るため。
    plain("\u00a0· "),
    plain(reason),
  ];
}

/**
 * 入れなかったコマンドの下に出す文。
 *
 * エージェントが外したものは、その理由を出す。
 * ファクトリーが外したものは、エージェントが入れた理由の代わりに、外した理由と、手で足せることを出す。
 *
 * @param command 入れなかったコマンド。
 * @returns 文の片。
 */
export function excludedNoteParts(command: ExcludedSummary): TextPart[] {
  return command.by === "agent"
    ? [plain(command.reason)]
    : [
        plain(
          "シェルの記号を含むので、ファクトリーが外しました。必要なら手で足してください。",
        ),
      ];
}

/**
 * 作り直しで消えた検証の文。
 *
 * @param names 前の案にあり、この案にない検証の名前。
 * @returns 文の片。名前は名前の片にし、「、」で区切る。
 */
export function removedChecksParts(names: readonly string[]): TextPart[] {
  return [
    plain("消えた検証: "),
    ...names.flatMap((name, index) =>
      index === 0 ? [code(name)] : [plain("、"), code(name)],
    ),
  ];
}

/**
 * 入れなかったコマンドの、開閉する行の文。
 *
 * @param count 入れなかったコマンドの数。
 * @returns 日本語の文。
 */
export function excludedSummaryText(count: number): string {
  return `入れなかったコマンド（${count} 件）`;
}

/** 操作のボタンの文(`label`)と、送っている間に読み上げに足す文(`pending`)。 */
export const PREPARATION_ACTION_TEXTS = {
  redraft: { label: "作り直す", pending: "作り直しを頼んでいます" },
  dismiss: { label: "やめる", pending: "やめています" },
} as const satisfies Record<
  PreparationAction,
  { readonly label: string; readonly pending: string }
>;

/**
 * 操作の読み上げの名前。リポジトリの名前を含め、行が何本並んでも見分けられるようにする。画面の文字は替えない。
 *
 * @param fullName 行のリポジトリの `owner/name`。
 * @param action 操作。
 * @returns 読み上げの名前。
 */
export function preparationActionLabel(
  fullName: string,
  action: PreparationAction,
): string {
  return `${fullName} の設定の案を${PREPARATION_ACTION_TEXTS[action].label}`;
}

/**
 * 準備の操作に失敗したときの、エラーのトーストの文。
 *
 * @param reason 失敗の理由。
 * @returns 日本語の文。
 */
export function preparationFailureMessage(
  reason: PreparationActionFailure["reason"],
): string {
  switch (reason) {
    case "stale":
      return PREPARATION_STALE_MESSAGE;
    case "not_found":
      return "このリポジトリは、もうプロダクトにありません。";
    case "invalid":
      return "送った値を、サーバーが受け付けませんでした。もう一度お試しください。";
    case "network":
    case "server":
      return connectionFailureMessage(reason);
  }
}
