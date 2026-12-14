import type { Factory } from "@/shared/api-types";

/**
 * マージの後の問題。CI の失敗(`ci_failed`)、revert(`reverted`)、その両方(`both`)。
 *
 * 型は、人の出番の応答から導く。サーバーが問題を足すと、ここを使う関数が型検査で落ちる。
 */
export type PostMergeProblemText = Extract<
  Factory["attention"][number],
  { kind: "post_merge_problem" }
>["problem"];

/** 確認済みにする操作の名前。画面のボタンの名前になる。 */
export const POST_MERGE_ACK_LABEL = "確認済みにする";

const TITLES = {
  ci_failed: "マージの後の CI が失敗しました",
  reverted: "マージが revert されました",
  both: "マージの後の CI が失敗し、マージが revert されました",
} as const satisfies Record<PostMergeProblemText, string>;

const VALUES = {
  ci_failed: "CI が失敗",
  reverted: "revert された",
  both: "CI が失敗し、revert された",
} as const satisfies Record<PostMergeProblemText, string>;

/**
 * 一覧の行に添える、マージの後に問題が起きたことを伝える文。
 * 何が起きたかは、行には書かない。短く、2行目の他の文の後ろに続けるため。詳しくは、詳細の「マージ後」の行と、人の出番の通知の題が言う。
 */
export const POST_MERGE_ROW_TEXT = "マージの後に問題が起きました";

/**
 * 人の出番の通知の題。何が起きたかを言う。
 * 項目の名前は、本文に出す。
 *
 * @param problem 起きた問題。
 * @returns 題。例は、「マージの後の CI が失敗しました」である。
 */
export function postMergeTitle(problem: PostMergeProblemText): string {
  return TITLES[problem];
}

/**
 * 詳細の「マージ後」の行の値と、`afkctl show` の行の値。主語を持たない短い文である。
 *
 * @param problem 起きた問題。
 * @returns 値。例は、「CI が失敗」「revert された」である。
 */
export function postMergeValue(problem: PostMergeProblemText): string {
  return VALUES[problem];
}

/**
 * `afkctl show` に出す、確認済みにするコマンドを添える1行。
 *
 * @param command 確認済みにするコマンド。
 * @returns 端末に出す1行。
 */
export function postMergeHint(command: string): string {
  return `確認したら: ${command}`;
}
