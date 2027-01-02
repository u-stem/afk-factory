import { type FailureKind, isFailureKind } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

// 状態の遷移の表。キーが今の状態で、値が次に移れる状態。
// 履歴に書いてよい(from, to)の組の SSOT で、状態の書き込みが、書く前に確かめる。
// 表にない状態(done)は、どこへも移れない。例外は、省いた再レビューを人が頼んだときだけである(`REOPENING_REASON`)。
// 一時停止から一時停止へは、状態を変えずに、履歴の1行と実行の変更だけを書く組である。
// push の承認と、門の文書の承認と、門のやり直しが書く。
// 中止から一時停止と失敗と入力待ちとサブタスクの完了待ちへは、利用者の中止を元に戻すときだけ移る。中止の前の状態へ戻す。
// 進行中から入力待ちへは、実行が止まって作業のフォルダを残すときに移る。入力待ちから進行中へは、人が補足を渡して、続きの実行を始めるときに移る。
// 入力待ちから着手待ちへは、人がやり直すときに移る。
// 入力待ちから完了へは、エージェントが変更は要らないと結論して手つかずで止まったタスクを、人が変更不要で完了にするときだけ移る(`no_change_needed`)。
// PR を閉じての中止は、状態の履歴の理由(`pr_closed`)で、利用者の中止(`cancel`)と見分けられる。
// 確認待ちから進行中へは、修正依頼で修正の実行を始めるときだけ移る。修正の実行は、終わるか失敗するか中止されると、確認待ちへ戻る。
// 実装の流れのタスクの PR がマージされたときは、確認待ちから、マージのコミットの CI を待つ状態(`merge_checking`)へ移る。CI が決まるか、人が完了にすると、完了へ移る。
// マージのコミットを記録できなかったマージと、初期設定のタスクのマージは、待たずに完了へ直に移る。
// 修正の実行が進行中か一時停止の間に、PR がマージされたか閉じられたときは、進行中と一時停止から、マージは CI を待つ状態か完了へ、閉じたときは中止へ、直に移る。
// 一時停止の修正の実行を中止すると、一時停止から確認待ちへ戻る。
// 調査は、結果を残して、進行中から確認待ち(`reported`)へ移る。人が完了にするか、やり直して着手待ちへ戻す。
// 着手待ちと保留から中止へは、ファクトリーが、元の Issue が閉じられたタスクを、着手する前に中止にするときだけ移る(`issue_closed`)。人の操作では移らない。
// レビューのタスクの確認待ちから着手待ちへは、人のやり直し(`retry`)のほかに、ファクトリーが再レビューを始めるときに移る(`rereview`)。
// レビューのタスクの確認待ちから完了へは、人の操作(`confirmed`)のほかに、元の PR がマージされたか閉じられたときに、ファクトリーが移す(`pr_merged`、`pr_closed`)。
// 指摘がなく、GitHub に書き終えたレビューも、ファクトリーが完了へ移す(`review_clean`)。
// 分ける案のある設計を人が承認すると、一時停止からサブタスクの完了待ち(`awaiting_children`)へ移る(`design_split`)。
// サブタスクの完了待ちから完了へは、サブタスクがすべて完了したときに、ファクトリーが移す(`children_done`)。サブタスクの完了待ちから中止へは、人が中止するときに移る。
// 「問題なし」の監査は、結果を残した実行が終わるときに、進行中から完了へ直に移す(`audit_clean`)。確認待ちを通らない。
// 指摘をすべて記録した監査も、同じく直に移す(`audit_recorded`)。
const TRANSITIONS: ReadonlyMap<
  WorkItemStatus,
  ReadonlySet<WorkItemStatus>
> = new Map([
  ["todo", new Set<WorkItemStatus>(["running", "on_hold", "canceled", "done"])],
  ["on_hold", new Set<WorkItemStatus>(["todo", "canceled", "done"])],
  [
    "running",
    new Set<WorkItemStatus>([
      "paused",
      "awaiting_input",
      "in_review",
      "reported",
      "merge_checking",
      "done",
      "failed",
      "canceled",
    ]),
  ],
  [
    "paused",
    new Set<WorkItemStatus>([
      "paused",
      "running",
      "in_review",
      "merge_checking",
      "awaiting_children",
      "done",
      "canceled",
    ]),
  ],
  [
    "awaiting_input",
    new Set<WorkItemStatus>(["running", "todo", "canceled", "done"]),
  ],
  [
    "in_review",
    new Set<WorkItemStatus>(["running", "merge_checking", "done", "canceled"]),
  ],
  ["reported", new Set<WorkItemStatus>(["done", "todo"])],
  ["merge_checking", new Set<WorkItemStatus>(["done"])],
  ["awaiting_children", new Set<WorkItemStatus>(["done", "canceled"])],
  ["failed", new Set<WorkItemStatus>(["todo", "canceled"])],
  [
    "canceled",
    new Set<WorkItemStatus>([
      "todo",
      "paused",
      "failed",
      "awaiting_input",
      "awaiting_children",
    ]),
  ],
]);

/** 状態を変えたのが、ファクトリーか人か。 */
export type StatusActor = "factory" | "human";

// 失敗の種類(`FailureKind`)のほかの理由。
const OWN_STATUS_CHANGE_REASONS = [
  "start",
  "pr_created",
  "pr_merged",
  "pr_closed",
  "retry",
  "hold",
  "release",
  "pause",
  "resume",
  "cancel",
  "undo_cancel",
  "factory_stopped",
  "factory_stopped_resume",
  "usage_limit",
  "usage_limit_reset",
  "ci_files_changed",
  "push_approved",
  "requirements_written",
  "requirements_approved",
  "requirements_redone",
  "design_written",
  "design_approved",
  "design_redone",
  "mockup_redone",
  "mockup_returned",
  "design_split",
  "children_done",
  "input_given",
  "change_requested",
  "pr_updated",
  "request_answered",
  "request_declined",
  "reported",
  "confirmed",
  "no_change_needed",
  "issue_closed",
  "rereview",
  "rereview_requested",
  "pr_taken",
  "review_clean",
  "review_nits_fixed",
  "audit_clean",
  "audit_recorded",
  "post_merge_ci_passed",
  "post_merge_ci_none",
  "post_merge_unwatched",
  "post_merge_ci_recovered",
] as const;

/**
 * 状態を移した理由。履歴の行に残す。
 *
 * 失敗へ移すときは、失敗の種類を理由にする。
 * `hold` と `release` と `pause` と `resume` と `cancel` と `undo_cancel` と `retry` は、人の操作。
 * `factory_stopped` は、ファクトリーが止まって途中になった実行を起動時に、または流れが終わりを書けなかった実行を動いている間に、一時停止にしたとき。
 * `factory_stopped_resume` は、その一時停止を、ファクトリーが自分で再開したとき。人の `resume` と、見分けるための理由である。
 * `usage_limit` は利用の上限で一時停止にしたとき、`usage_limit_reset` はその解除の時刻にファクトリーが再開したとき。
 * `ci_files_changed` は、push の直前に、CI のファイルの変更で一時停止にしたとき。
 * `push_approved` は、画面の「承認して進める」か、MCP の `approve_workflow_changes` で、push を許したとき（状態は一時停止のまま変わらない）。
 * `requirements_written` と `design_written` は、要件か設計を書いた後に、人が確かめる門で、一時停止にしたとき。
 * `requirements_approved` は、画面の「この要件で進める」か、MCP の `approve_document` で、要件を承認したとき（状態は一時停止のまま変わらない）。
 * `requirements_redone` は、注文を添えて要件のやり直しを頼んだとき（`design_redone` と同じ）。
 * `design_approved` は、画面の「この設計で進める」か、MCP の `approve_document` で、設計を承認したとき（状態は一時停止のまま変わらない）。
 * `design_redone` は、注文を添えて設計のやり直しを頼んだとき（状態は一時停止のまま変わらない）。前の実行を終え、やり直しの新しい実行を、再開を求めた一時停止として足す。
 * `mockup_redone` は、注文を添えて画面のモックアップの直しを頼んだとき（状態は一時停止のまま変わらない）。同じ実行を、再開を求めた一時停止にする。
 * `mockup_returned` は、その直しを終えた実行を、ファクトリーが設計の門でまた一時停止にしたとき。直せなかったときも同じである。門に初めて着いた `design_written` と分け、門に着いた数を増やさない。
 * `design_split` は、分ける案のある設計を承認して、サブタスクを足し、一時停止からサブタスクの完了待ちへ移ったとき。親の実行は、実装に進まず、PR を作らずに終える。
 * `children_done` は、サブタスクがすべて完了したため、ファクトリーがサブタスクの完了待ちから完了へ移したとき。
 * `input_given` は、人が補足を渡して、続きの実行を始めたとき(入力待ちから進行中へ)。進行中から入力待ちへ移るときは、失敗の種類を理由にする。
 * `change_requested` は、並んでいる修正依頼で、確認待ちから修正の実行を始めたとき。
 * `pr_updated` は、修正の実行が PR を更新して、確認待ちへ戻ったとき。
 * `request_answered` と `request_declined` は、修正の実行がコミットを足さずに成功して、確認待ちへ戻ったとき。頼まれていない衝突の解消だけを push したときも、依頼への答えで決める。
 * 前者は、すべての中身に答えたとき。後者は、直さないと決めた中身があるとき。どちらも、依頼のためのコミットは push していない。
 * 修正の実行が失敗して確認待ちへ戻るときは、失敗の種類を理由にする。利用者が中止して戻るときは、`cancel`。
 * `pr_merged` と `pr_closed` は、修正の実行が進行中か一時停止の間に PR が終わったときも使う。進行中か一時停止から、完了か中止へ直に移る。
 * `pr_merged` は、実装の流れのタスクでは、完了ではなく、マージのコミットの CI を待つ状態(`merge_checking`)へ移すときに使う。待たないタスクでは、完了へ移す。
 * `post_merge_ci_passed` と `post_merge_ci_none` は、マージのコミットの CI が成功したか、CI がないと決まって、ファクトリーが CI を待つ状態から完了へ移したとき。
 * `post_merge_unwatched` は、CI を見張れなくなった(リポジトリをプロダクトから外した)ため、ファクトリーが CI を待つ状態から、結果を決めずに完了へ移したとき。
 * `post_merge_ci_recovered` は、マージのコミットの CI は失敗したが、それを含む既定のブランチの先頭の CI が通ったため、ファクトリーが CI を待つ状態から完了へ移したとき。
 * CI が失敗したか終わらないときは、人か任せたエージェントが完了にして、`confirmed` で完了へ移すこともできる。
 * `reported` は、調査が結果を残して、確認待ちへ移ったとき。`confirmed` は、人か任せたエージェントが完了にして、確認待ちから完了へ移ったとき。
 * `no_change_needed` は、人か任せたエージェントが変更不要で完了にして、入力待ちから完了へ移ったとき。
 * `issue_closed` は、Issue から足したタスクの Issue が、着手する前に閉じられたため、ファクトリーが着手待ちか保留から中止にしたとき。
 * `pr_taken` は、削除から戻したレビューのタスクが、準備のときに、新しいタスクが同じ PR をレビューしていると分かって、ファクトリーが中止にしたとき。
 * `rereview` は、レビューのタスクが、ファクトリーの指摘への返信か、ラベルの付け直しを受けて、確認待ちから着手待ちに戻ったとき。
 * `rereview_requested` は、省いた修正の後の再レビューを、人が頼んで、レビューのタスクが完了から着手待ちに戻ったとき。完了から移る、ただ1つの理由である。
 * `pr_merged` と `pr_closed` は、レビューのタスクの確認待ちから完了へ、ファクトリーが移したときにも使う。
 * 再レビューを待っているタスク(着手待ちか保留で、結果が出た実行がある)が、PR の終わりで完了へ移るときも同じである。
 * `review_clean` は、レビューのタスクの確認待ちから完了へ、ファクトリーが移したとき。レビューが何も見つけず、GitHub に書き終えている。人の `confirmed` と、見分けるための理由である。
 * `review_nits_fixed` は、レビューのタスクの確認待ちから完了へ、ファクトリーが移したとき。直しが軽かったので、修正の後の再レビューを省いている(`canSkipFixRereview`)。名前は、指摘が `nits` だけのときに省いていた頃のもので、保存した値なので変えない。
 * `audit_clean` は、「問題なし」の監査(追加元が `audit` の調査のタスク)を、結果を残した実行が終わるときに、進行中から完了へ、ファクトリーが移したとき。確認待ちを通らない。人の `confirmed` と、見分けるための理由である。
 * `audit_recorded` は、指摘のある監査(追加元が `audit` の調査のタスク)を、指摘のすべてを提案か直すタスクに残して、結果を残した実行が終わるときに、進行中から完了へ、ファクトリーが移したとき。確認待ちを通らない。`audit_clean` と同じく、人の `confirmed` と、見分けるための理由である。
 */
export type StatusChangeReason =
  FailureKind | (typeof OWN_STATUS_CHANGE_REASONS)[number];

/**
 * 値が `StatusChangeReason` かを答える。DB の理由の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isStatusChangeReason(
  value: string,
): value is StatusChangeReason {
  return (
    isFailureKind(value) ||
    OWN_STATUS_CHANGE_REASONS.some((reason) => reason === value)
  );
}

// 完了から着手待ちへ移せる、ただ1つの理由。表に組を足すと、「やり直す」など、ほかの操作も完了のタスクを戻せてしまうので、理由で分ける。
const REOPENING_REASON: StatusChangeReason = "rereview_requested";

/**
 * タスクの状態を、`from` から `to` へ移してよいかを答える。
 *
 * 完了から着手待ちへは、省いた再レビューを人が頼んだとき(`rereview_requested`)だけ移せる。理由を渡さなければ、移せない。
 *
 * @param from 今の状態。
 * @param to 移したい状態。
 * @param reason 移す理由。操作を受けられるかだけを確かめるときは省く。
 */
export function canTransition(
  from: WorkItemStatus,
  to: WorkItemStatus,
  reason?: StatusChangeReason,
): boolean {
  if (from === "done" && to === "todo") return reason === REOPENING_REASON;
  return TRANSITIONS.get(from)?.has(to) ?? false;
}
