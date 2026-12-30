/**
 * タスクで次に起きることの1文。流れの決まりを文書で確かめなくても、人が次にすることを分かるようにする。
 *
 * `afktory show` が、題の下に出す。画面も、同じ関数で同じ文を出せる。
 * 文を出すのは、利用者が見落としやすい流れの決まりに当たるときだけである。
 * PR を作ったタスクで何が起こりうるかは、サーバーが決める(詳細の応答の `changeRequest.outlook` と `runningFix`)。ここでは、その答えを文にするだけで、種別や状態から推し量らない。
 * 決まりの SSOT は、`docs/reference/change-requests.md` と `docs/factory/pipeline.md` である。
 */
import type { ChangeRequestStop, WorkItemStatus } from "@/shared/api-types";
import type { FindingFixWait } from "@/shared/finding-fix-text";
import { changeRequestWaitText } from "@/shared/run-labels";
import { workItemRef } from "@/shared/work-item-ref";

/**
 * 文を決めるのに読む、タスクの詳細。詳細の API の応答の一部である。
 *
 * 省ける欄は、欄を持たない古いサーバーの応答では undefined である。
 */
export type NextStepItem = {
  readonly status: WorkItemStatus;
  readonly changeRequest: {
    readonly willStart: boolean;
    /** 依頼を止めているもの。枠を待つだけなら null。 */
    readonly wait?: Pick<ChangeRequestStop, "cause"> | null | undefined;
    /** 並んだ依頼に、この後起こりうること。 */
    readonly outlook?:
      | {
          readonly neverStarts: boolean;
          readonly mayBecomeFindings: boolean;
          readonly keepsFindingsWaiting: boolean;
          readonly reviewMayFollow: boolean;
        }
      | undefined;
  } | null;
  /** 動いているか一時停止の修正。なければ null。 */
  readonly runningFix?:
    { readonly reviewMayFollow: boolean } | null | undefined;
  /** ファクトリーがレビューした PR の、レビューのタスク。なければ null。 */
  readonly review: object | null;
  readonly originItem: { readonly number: number } | null;
  readonly rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  readonly relabelKept?: boolean | undefined;
  readonly findingFixWait?: FindingFixWait | null | undefined;
};

/** 文を決めるのに読む、実行。新しい順に渡す。 */
export type NextStepRun = {
  readonly handoff: {
    readonly outcome: string;
    readonly findingCount: number;
  } | null;
};

/** レビューの指摘を含まない修正の後に、再レビューが走らないことの文。 */
export const NO_REREVIEW_AFTER_FIX_TEXT =
  "レビューの指摘を含まない修正なので、終わった後の再レビューは走りません。再レビューにかけるなら、PR のラベルを付け直してください";

/** 指摘でない中身を含む依頼(ファクトリーが並べた、衝突の解消だけか落ちた CI の修正だけの依頼を除く)が並んでいる間、待っているレビューの指摘が足されないことの文。 */
export const FINDINGS_NOT_ADDED_TEXT =
  "このレビューの指摘が渡されるのを待っていても、この依頼には追加しません。待っている指摘は、PR の先頭が動くか3日を過ぎると、渡されずに終わります";

/** PR をマージした後に、並んだまま残った修正依頼の文。 */
export const MERGED_QUEUED_TEXT =
  "PR はマージ済みです。並んでいる修正依頼は、始めません";

/** ラベルの付け直しで、レビューを1回目として数え直すことの文。元のタスクの番号を入れる。 */
export function relabelCountText(origin: number): string {
  return `ラベルの付け直しは、新しい1回目のレビューとして数えます。Q だけの指摘でも、${workItemRef(origin)} の修正に渡す対象になります`;
}

/** 最後まで終えていないレビューの指摘を、渡さないことの文。元のタスクの番号を入れる。 */
export function incompleteReportText(origin: number): string {
  return `レビューを最後まで終えていないので、指摘は渡していません。修正するなら、${workItemRef(origin)} に修正依頼を出してください`;
}

// 並んでいる依頼がいつ始まるかの文。更新を待つ間は、知らせの帯と同じ文で、待っていることを言う。
// ほかの止めているものは、言わない。知らせの帯と「修正依頼」の節が言う。
function startSentences({
  willStart,
  wait,
}: NonNullable<NextStepItem["changeRequest"]>): readonly string[] {
  if (!willStart) return [];
  if (wait == null) return ["修正を始めます"];
  return wait.cause === "held" || wait.cause === "update_pending"
    ? [changeRequestWaitText(wait.cause)]
    : [];
}

// PR を作ったタスクの文。マージの後、修正の実行の間、依頼が並んでいる間の順に見る。
function originItemText(item: NextStepItem): string | null {
  const request = item.changeRequest;
  const outlook = request?.outlook;
  if (outlook?.neverStarts === true) return MERGED_QUEUED_TEXT;
  // 再レビューの決まりは、ファクトリーがレビューした PR にだけ効く。
  if (item.review === null) return null;
  const findingsWait = outlook?.keepsFindingsWaiting === true;
  // 修正が動いている間も、並んでいる依頼は別にあるので、足さないことを続けて言う。
  if (item.runningFix?.reviewMayFollow === false) {
    return findingsWait
      ? `${NO_REREVIEW_AFTER_FIX_TEXT}。${FINDINGS_NOT_ADDED_TEXT}`
      : NO_REREVIEW_AFTER_FIX_TEXT;
  }
  if (request === null || outlook === undefined) return null;
  // 差し替わりうる依頼は、何が始まるかも、再レビューが走るかも言えないので、行を出さない。
  if (outlook.mayBecomeFindings) return null;
  const sentences = [
    ...(outlook.reviewMayFollow ? [] : [NO_REREVIEW_AFTER_FIX_TEXT]),
    // 渡すかの判断がまだかは、答えにないので、文は「待っていても」と条件で言う。
    ...(findingsWait ? [FINDINGS_NOT_ADDED_TEXT] : []),
  ];
  if (sentences.length === 0) return null;
  return [...startSentences(request), ...sentences].join("。");
}

// レビューのタスクの文。ラベルの付け直しを、最後まで終えていない報告より先に言う。付け直しが、次に起きることだからである。
// 確認待ちで、指摘を渡すか、その修正か再レビューを待っているときは、何も言わない。
// 状態の下の文(`rereviewPendingText`)が、付け直しより先に、その待ちを言うので、食い違わないようにする。
function reviewItemText(
  item: NextStepItem,
  origin: { readonly number: number },
  runs: readonly NextStepRun[],
): string | null {
  if (item.status === "reported" && item.findingFixWait != null) return null;
  const relabeled =
    (item.status === "todo" && item.rereviewPending === "relabel") ||
    (item.status === "reported" && item.relabelKept === true);
  if (relabeled) return relabelCountText(origin.number);
  const latest = runs[0];
  if (
    item.status === "reported" &&
    latest?.handoff?.outcome === "incomplete_report" &&
    latest.handoff.findingCount > 0
  ) {
    return incompleteReportText(origin.number);
  }
  return null;
}

/**
 * タスクで次に起きることを、1文で決める。
 *
 * 次の決まりに当たるときに、文を返す。PR を作ったタスクが決まりに当たるかは、サーバーの答えで決める。
 * - PR を作ったタスクに、レビューの指摘を含まない修正が並ぶか、動いているか、一時停止している。終わった後の再レビューは走らない。後でレビューが始まりうるときと、並んでいる依頼がレビューの指摘に差し替わりうる間は、除く
 * - 指摘でない中身を1件でも含む依頼が並んでいる間は、レビューの指摘を足さない。待つ指摘は、PR の先頭が動くと渡されずに終わる。ファクトリーが並べた、衝突の解消だけか落ちた CI の修正だけの依頼は、指摘に差し替わるので、除く
 * - PR をマージしたタスクに、修正依頼が並んだまま残っている。始めない
 * - レビューのタスクのラベルが付け直された。新しい1回目のレビューとして数え直すので、Q だけの指摘でも修正に渡す対象になる
 * - レビューのタスクの報告が、最後まで終えていない。指摘は渡さないので、直すなら人が修正依頼を出す
 *
 * @param item タスクの詳細。
 * @param runs タスクの実行。新しい順。
 * @returns 1文。どの決まりにも当たらないときと、答えの欄を持たない古いサーバーの、PR を作ったタスクでは null。
 */
export function nextStepText(
  item: NextStepItem,
  runs: readonly NextStepRun[],
): string | null {
  return item.originItem === null
    ? originItemText(item)
    : reviewItemText(item, item.originItem, runs);
}
