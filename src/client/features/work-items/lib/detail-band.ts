import type {
  Run,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import { unmergedBlockerNumbers } from "@/shared/children-progress-text";
import { postMergeProblemOfState } from "@/shared/post-merge-text";
import { changeRequestWaitOf } from "@/shared/request-entry-text";
import {
  doneReasonText,
  issueDecidedText,
  rereviewPendingText,
  stallBandTextOf,
} from "@/shared/run-labels";

/** 知らせの帯の文を決めるために、詳細のタスクから取り出す事実。 */
export type BandItem = Pick<
  WorkItemDetail,
  | "kind"
  | "status"
  | "startBlocker"
  | "changeRequest"
  | "cancelReason"
  | "inputRequest"
  | "continuationWait"
  | "postMerge"
  | "siblingBlocks"
  | "childrenProgress"
>;

/**
 * 知らせの帯の文と、見出しの上の進み具合の文を、一覧の行と同じ関数で決めるための事実を作る。
 *
 * @param item タスク。
 * @param run 今の実行。着手待ちは、今の実行を持たない(`currentRunOf`)。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined。省いても同じ。入力待ちの帯が、上限に達したことを言うのに使う。
 * @returns 一覧の行の関数に渡す事実。
 */
export function bandFactsOf(
  item: BandItem,
  run: Run | undefined,
  fixLimit?: number,
) {
  return {
    kind: item.kind,
    status: item.status,
    startBlocker: item.startBlocker,
    // 前のサブタスクを待つサブタスクは、帯が、どのタスクを待っているかを言う。
    blockedBy: unmergedBlockerNumbers(item.siblingBlocks),
    // 失敗か中止のサブタスクか、ごみ箱のサブタスクがある親は、帯が、自動では完了にならないことを言う。
    childrenProgress: item.childrenProgress,
    run: run ?? null,
    changeRequestQueued: item.changeRequest !== null,
    // 着手する前に、Issue が閉じられて中止になったタスクは、帯が、その理由を言う。
    cancelReason: item.cancelReason,
    // 入力待ちは、人が答えた後は、続きの枠を待っていることを、帯が言う。
    inputState: item.inputRequest?.state ?? null,
    // 続きが、ファクトリー全体の理由で始まらない間は、帯が、枠のことではなく、その理由を言う。
    continuationWait: item.continuationWait,
    // 並んでいる依頼を、サーバーが答えた理由が止めているときは、帯が、その理由を言う。
    changeRequestWait: changeRequestWaitOf(item.changeRequest),
    // マージのコミットの CI が失敗したか終わらないときは、人が決める。帯が、起きたことと、することを言う。
    postMergeProblem: postMergeProblemOfState(item.status, item.postMerge),
    // 外したリポジトリのタスクは、CI が通っても自動では完了にならないので、帯の文が変わる。
    postMergeUnwatched: item.postMerge === "failed_unwatched",
    fixLimit,
    // 残りの金額が足りず直しを始めなかった止まりは、帯が、そのことを言う。事実は、止まったときの値である。
    fixNotStarted: item.inputRequest?.facts?.fixNotStarted === true,
  };
}

/** `bandFactsOf` が作る、知らせの帯の文を決める事実。 */
export type BandFacts = ReturnType<typeof bandFactsOf>;

/** 帯の文のうち、完了の理由と再レビューの待ちを決めるために、詳細のタスクから取り出す事実。 */
export type BandReasonItem = Pick<
  WorkItemDetail,
  | "status"
  | "startBlocker"
  | "doneReason"
  | "issueClose"
  | "issueDecidedOverMcp"
  | "rereviewPending"
  | "relabelKept"
  | "findingFixWait"
>;

// 帯の見出し。文を選んだ順と同じ順で決める。
function labelOf(
  item: BandReasonItem,
  stallReason: string | undefined,
  decided: string | undefined,
): string {
  if (stallReason !== undefined) return "進まない理由";
  if (decided !== undefined) return "元の Issue";
  return item.status === "done" ? "完了の理由" : "再レビューの待ち";
}

/**
 * 知らせの帯に出す文と、その見出し。
 *
 * 変更不要で完了にしたタスクと、PR が終わって完了にしたレビューのタスクは、進まない理由を持たない。完了の理由を、同じ帯に出す(`doneReasonText`)。一覧の行は変えない。
 * 着手待ちで再レビューを待つレビューのタスクも、進まない理由を持たない。待っていることを、同じ帯に出す(`rereviewPendingText`)。
 * `afktory show` の「状態」の下の文と同じ事実を、画面の帯の書き方で言う。端末との違いは、`cli/render/show.ts` の `attributes` の注に書いてある。
 * 完了の理由を持たないタスクで、MCP の入口が、残った元の Issue の扱いを選んであれば、そのことを出す(`issueDecidedText`)。
 * 文の優先は、進まない理由、完了の理由、残った元の Issue の扱い、再レビューの待ちの順である。
 *
 * @param item タスクの状態と、完了の理由、再レビューの待ち。
 * @param facts `bandFactsOf` が作る事実。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 帯の文と、見出し。文が undefined なら、帯は出ない。
 */
export function bandOf(
  item: BandReasonItem,
  facts: BandFacts,
  now: number,
): { readonly text: string | undefined; readonly label: string } {
  const stallReason = stallBandTextOf(facts, now);
  const decided = issueDecidedText(item);
  const text =
    stallReason ?? doneReasonText(item) ?? decided ?? rereviewPendingText(item);
  return { text, label: labelOf(item, stallReason, decided) };
}

/**
 * 知らせの帯が、直しの上限に達したことを言っているか。
 *
 * 言っているときは、入力待ちのカードが、同じ直しの回数の行を重ねない。
 * 帯の文を、上限なしで作った文と比べて決める。帯が実際に言っている文だけを見るので、着手できない理由などで帯が別の文になるときは、言っていないとみなす。
 *
 * @param facts `bandFactsOf` が作る事実。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 帯が、直しの上限に達したことを言っていれば true。
 */
export function bandSaysFixLimit(
  facts: Parameters<typeof stallBandTextOf>[0],
  now: number,
): boolean {
  const withLimit = stallBandTextOf(facts, now);
  return (
    withLimit !== undefined &&
    withLimit !== stallBandTextOf({ ...facts, fixLimit: undefined }, now)
  );
}
