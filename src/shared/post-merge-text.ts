import type { Factory, WorkItemDetail } from "@/shared/api-types";

/**
 * マージの後の問題。CI の失敗(`ci_failed`)と、CI が終わらないまま長さが過ぎたこと(`ci_pending`)。
 *
 * 型は、人の出番の応答から導く。サーバーが問題を足すと、ここを使う関数が型検査で落ちる。
 */
export type PostMergeProblemText = Extract<
  Factory["attention"][number],
  { kind: "post_merge_problem" }
>["problem"];

/**
 * マージのコミットの CI の様子。詳細の `postMerge` の値である。
 * 待っている(`waiting`)、終わらないまま長さが過ぎた(`pending`)、決まった結果(`passed`、`failed`、`none`)、
 * 失敗したが、リポジトリを外したので見張っていない(`failed_unwatched`)。
 */
export type PostMergeStateText = NonNullable<WorkItemDetail["postMerge"]>;

// 人の出番の通知の題と、一覧の行に添える文は、同じ文にする。何が起きたかを、どこでも同じ言葉で言うため。
const TITLES = {
  ci_failed: "マージの後の CI が失敗しました",
  ci_pending: "マージの後の CI が終わっていません",
} as const satisfies Record<PostMergeProblemText, string>;

/** 一覧の行に添える、問題がなく、CI の終わりを待っているだけのときの文。 */
export const POST_MERGE_WAITING_TEXT = "マージの後の CI を待っています";

// 詳細の知らせの帯の文。起きたことに、人がすることを添える。
const BAND_TEXTS = {
  ci_failed:
    "マージの後の CI が失敗しました。GitHub で確かめてください。CI を流し直して通れば自動で完了になります。待たずに完了にもできます。",
  ci_pending:
    "マージの後の CI が終わっていません。終われば自動で完了になります。待たずに完了にもできます。",
} as const satisfies Record<PostMergeProblemText, string>;

// 外したリポジトリの項目の、失敗の帯の文。見張らないので、自動で完了になるとは言わない。
const UNWATCHED_FAILURE_BAND_TEXT =
  "マージの後の CI が失敗しました。リポジトリをプロダクトから外したので、通っても自動では完了になりません。GitHub で確かめて完了にしてください。";

// 詳細の「マージ後」の行と、`afkctl show` の行の値。主語を持たない短い文である。
const STATE_VALUES = {
  waiting: "CI を待っています",
  pending: "CI が終わっていません",
  passed: "CI が通りました",
  failed: "CI が失敗しました",
  failed_unwatched: "CI が失敗しました",
  none: "CI なし",
} as const satisfies Record<PostMergeStateText, string>;

/**
 * 人の出番の通知の題と、一覧の行に添える文。何が起きたかを言う。
 * 項目の名前は、通知の本文に出す。
 *
 * @param problem 起きた問題。
 * @returns 題。例は、「マージの後の CI が失敗しました」である。
 */
export function postMergeTitle(problem: PostMergeProblemText): string {
  return TITLES[problem];
}

/**
 * 詳細の知らせの帯の文。起きたことと、人がすることを言う。
 *
 * @param problem 起きた問題。
 * @param unwatched リポジトリを外したので、CI を見張っていないか。失敗の文だけが変わる。省くと、見張っているとする。
 */
export function postMergeBandText(
  problem: PostMergeProblemText,
  unwatched = false,
): string {
  return unwatched && problem === "ci_failed"
    ? UNWATCHED_FAILURE_BAND_TEXT
    : BAND_TEXTS[problem];
}

/**
 * 詳細の「マージ後」の行の値と、`afkctl show` の行の値。主語を持たない短い文である。
 *
 * @param state マージのコミットの CI の様子。
 * @returns 値。例は、「CI が通りました」である。
 */
export function postMergeValue(state: PostMergeStateText): string {
  return STATE_VALUES[state];
}

/**
 * 項目の状態と CI の様子から、人に知らせる問題を決める。
 *
 * マージのコミットの CI を待っている間の、失敗と終わらないことだけが問題である。完了にした後は、結果が失敗でも問題ではない。
 * サーバーの `postMergeProblemOf` と同じ答えである。詳細は、様子だけを持つので、画面が問題を決め直すのに使う。
 *
 * @param status 項目の状態。
 * @param state マージのコミットの CI の様子。見せるものがなければ null。
 * @returns 問題。知らせることがなければ null。
 */
export function postMergeProblemOfState(
  status: WorkItemDetail["status"],
  state: PostMergeStateText | null,
): PostMergeProblemText | null {
  if (status !== "merge_checking") return null;
  switch (state) {
    case "failed":
    case "failed_unwatched":
      return "ci_failed";
    case "pending":
      return "ci_pending";
    case "waiting":
    case "passed":
    case "none":
    case null:
      return null;
  }
}
