/**
 * 項目で次に起きることの1文。流れの決まりを文書で確かめなくても、人が次にすることを分かるようにする。
 *
 * `afkctl show` が、題の下に出す。画面も、同じ関数で同じ文を出せる。
 * 文を出すのは、利用者が見落としやすい流れの決まりに当たるときだけである。
 * 決まりの SSOT は、`docs/guide/change-requests.md` と `docs/factory/pipeline.md` である。
 */
import type { WorkItemStatus } from "@/shared/api-types";
import { currentRunOf } from "@/shared/current-run";
import type { FindingFixWait } from "@/shared/finding-fix-text";
import { hasFindingEntry } from "@/shared/request-entry-text";

/** 文を決めるのに読む、修正依頼の中身。 */
type NextStepEntry = {
  readonly kind: string;
  readonly finding?: object | null;
};

/** 文を決めるのに読む、作業項目の詳細。詳細の API の応答の一部である。 */
export type NextStepItem = {
  readonly status: WorkItemStatus;
  readonly changeRequest: {
    readonly entries: readonly NextStepEntry[];
    readonly willStart: boolean;
  } | null;
  readonly review: {
    readonly number: number;
    readonly status: WorkItemStatus;
    readonly findingCount: number | null;
    readonly findingFixWait?: FindingFixWait | null | undefined;
  } | null;
  readonly originItem: { readonly number: number } | null;
  /** 完了の理由。PR のマージで完了にした項目は null である。 */
  readonly doneReason: string | null;
  readonly rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  readonly relabelKept?: boolean | undefined;
  readonly findingFixWait?: FindingFixWait | null | undefined;
};

/** 文を決めるのに読む、実行。新しい順に渡す。 */
export type NextStepRun = {
  readonly result: string;
  readonly prNumber: number | null;
  readonly changeRequest: { readonly entries: readonly NextStepEntry[] } | null;
  readonly handoff: {
    readonly outcome: string;
    readonly findingCount: number;
  } | null;
};

/** 人の依頼だけの修正の後に、再レビューが走らないことの文。 */
export const NO_REREVIEW_AFTER_FIX_TEXT =
  "レビューの指摘を含まない修正なので、終わった後の再レビューは走りません。再レビューにかけるなら、PR のラベルを付け直してください";

/** 指摘でない中身を含む依頼(ファクトリーが並べた衝突の解消だけの依頼を除く)が並んでいる間、待っているレビューの指摘が足されないことの文。 */
export const FINDINGS_NOT_ADDED_TEXT =
  "このレビューの指摘が渡されるのを待っていても、この依頼には足しません。待っている指摘は、PR の先頭が動くか3日を過ぎると、渡されずに終わります";

/** PR をマージした後に、並んだまま残った修正依頼の文。 */
export const MERGED_QUEUED_TEXT =
  "PR はマージ済みです。並んでいる修正依頼は、始めません";

/** ラベルの付け直しで、レビューを1回目として数え直すことの文。元の項目の番号を入れる。 */
export function relabelCountText(origin: number): string {
  return `ラベルの付け直しは、新しい1回目のレビューとして数えます。Q だけの指摘でも、#${origin} の修正に渡す対象になります`;
}

/** 最後まで終えていないレビューの指摘を、渡さないことの文。元の項目の番号を入れる。 */
export function incompleteReportText(origin: number): string {
  return `レビューを最後まで終えていないので、指摘は渡していません。修正するなら、#${origin} に修正依頼を出してください`;
}

// 依頼の中身が、ファクトリーが並べた衝突の解消だけか。
// サーバーの `isAutoConflictOnly`(`server/domain/change-request.ts`)と同じ答えである。`shared` はサーバーの層を import できないので写している。食い違わないことは、テストが種別ごとに確かめる。
function isAutoConflictOnly(entries: readonly NextStepEntry[]): boolean {
  return (
    entries.length > 0 &&
    entries.every((entry) => entry.kind === "auto_conflict")
  );
}

// まだ終えていないか、止まっていても、人かファクトリーがまた進めうるレビューの状態。
const MAY_PROCEED_REVIEW_STATUSES: ReadonlySet<WorkItemStatus> = new Set([
  "todo",
  "on_hold",
  "running",
  "paused",
  "awaiting_input",
  "failed",
]);

// 並んでいる衝突の解消だけの依頼が、レビューの指摘に差し替わるか、その後に再レビューが始まりうるか。
// 着手待ちのレビューは、`willStart` が真でも、解消の後に始まりうる。
// 止まっているレビュー(保留、一時停止中、入力待ち、失敗)は、依頼が始まる前にまた進むと、依頼を待たせ、指摘に差し替えうる。いつ進むかは分からないので、`willStart` が真でも、差し替わらないとは言えない。
// 完了と中止のレビューは、終わったものとして扱い、当てない。人が戻せば、その後の状態で決まる。
// 確認待ちのレビューは、次のどちらかのときだけ、差し替わらないと言える。
// - 指摘が0件である。件数を言えない(null)報告は、止まった報告のように、渡す指摘を持つことがあるので、当たらない
// - 依頼が始まる(`willStart`)。サーバーは、指摘の扱いが決まるまで偽にする。偽の理由は、自動進行や使用率のこともあるので、偽からは決まったかが分からない
// 指摘の修正か再レビューを待っている(`findingFixWait`)間は、指摘を渡した後でも、再レビューが始まりうる。
function mayBecomeFindings(
  request: NonNullable<NextStepItem["changeRequest"]>,
  review: NonNullable<NextStepItem["review"]>,
): boolean {
  if (!isAutoConflictOnly(request.entries)) return false;
  if (MAY_PROCEED_REVIEW_STATUSES.has(review.status)) return true;
  if (review.status !== "reported") return false;
  return (
    review.findingFixWait != null ||
    (review.findingCount !== 0 && !request.willStart)
  );
}

// 並んでいる依頼が、渡されるレビューの指摘を足さずに待たせるか。指摘だけの依頼には足し、ファクトリーが並べた衝突の解消だけの依頼は、中身を指摘に差し替えるので、どちらも待たせない。
// サーバーの決まり(`ReviewHandoffStore.handOff`)と同じ答えである。`shared` はサーバーの層を import できないので写している。食い違わないことは、テストが種別ごとに確かめる。
function keepsFindingsWaiting(entries: readonly NextStepEntry[]): boolean {
  return (
    entries.some((entry) => entry.finding == null) &&
    !isAutoConflictOnly(entries)
  );
}

// PR を作った項目の文。マージの後、修正の実行の間、依頼が並んでいる間の順に見る。
function originItemText(
  item: NextStepItem,
  runs: readonly NextStepRun[],
): string | null {
  const request = item.changeRequest;
  // マージの後は、並んだ依頼を始めない。理由のある完了(変更不要など)と、今の実行が PR を持たない完了は、マージではない。
  const merged =
    item.status === "merge_checking" ||
    (item.status === "done" &&
      item.doneReason === null &&
      (runs[0]?.prNumber ?? null) !== null);
  if (request !== null && merged) {
    return MERGED_QUEUED_TEXT;
  }
  // 再レビューの決まりは、ファクトリーがレビューした PR にだけ効く。
  if (item.review === null) return null;
  const run = currentRunOf(item.status, runs);
  // 一時停止した修正も、再開すれば同じく再レビューは走らないので、動いている修正と同じに言う。
  const fixing =
    (item.status === "running" && run?.result === "running") ||
    (item.status === "paused" && run?.result === "paused");
  // 確認待ちのレビューに指摘があれば、渡すのを待っていることがある。
  // サーバーは、指摘でない中身を1件でも含む依頼には、指摘を足さずに待つ。指摘と人の中身が混ざった依頼も、これに当たる。ファクトリーが並べた衝突の解消だけの依頼は、当たらない(`keepsFindingsWaiting`)。
  // 修正が動いている間も、並んでいる依頼は別にあるので、同じく言う。
  // 詳細は、渡すかの判断がまだかを持たないので、文は「待っていても」と条件で言う。
  const findingsWait =
    request !== null &&
    item.review.status === "reported" &&
    (item.review.findingCount ?? 0) > 0 &&
    keepsFindingsWaiting(request.entries);
  if (
    fixing &&
    run !== undefined &&
    run.changeRequest !== null &&
    !hasFindingEntry(run.changeRequest.entries)
  ) {
    return findingsWait
      ? `${NO_REREVIEW_AFTER_FIX_TEXT}。${FINDINGS_NOT_ADDED_TEXT}`
      : NO_REREVIEW_AFTER_FIX_TEXT;
  }
  // 差し替わりうる依頼は、何が始まるかも、再レビューが走るかも言えないので、行を出さない。
  if (request === null || mayBecomeFindings(request, item.review)) return null;
  const noRereview = !hasFindingEntry(request.entries);
  if (!noRereview && !findingsWait) return null;
  const sentences = [
    ...(request.willStart ? ["修正を始めます"] : []),
    ...(noRereview ? [NO_REREVIEW_AFTER_FIX_TEXT] : []),
    ...(findingsWait ? [FINDINGS_NOT_ADDED_TEXT] : []),
  ];
  return sentences.join("。");
}

// レビューの項目の文。ラベルの付け直しを、最後まで終えていない報告より先に言う。付け直しが、次に起きることだからである。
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
 * 項目で次に起きることを、1文で決める。
 *
 * 次の決まりに当たるときに、文を返す。
 * - PR を作った項目に、人の依頼だけ(レビューの指摘を含まない)の修正が並ぶか、動いているか、一時停止している。終わった後の再レビューは走らない。ファクトリーが並べた衝突の解消だけの依頼が並んでいて、レビューの指摘に差し替わりうる間は、除く
 * - 指摘でない中身を1件でも含む依頼が並んでいる間は、レビューの指摘を足さない。待つ指摘は、PR の先頭が動くと渡されずに終わる。ファクトリーが並べた衝突の解消だけの依頼は、指摘に差し替わるので、除く
 * - PR をマージした項目に、修正依頼が並んだまま残っている。始めない
 * - レビューの項目のラベルが付け直された。新しい1回目のレビューとして数え直すので、Q だけの指摘でも修正に渡す対象になる
 * - レビューの項目の報告が、最後まで終えていない。指摘は渡さないので、直すなら人が修正依頼を出す
 *
 * @param item 作業項目の詳細。
 * @param runs 項目の実行。新しい順。
 * @returns 1文。どの決まりにも当たらなければ null。
 */
export function nextStepText(
  item: NextStepItem,
  runs: readonly NextStepRun[],
): string | null {
  return item.originItem === null
    ? originItemText(item, runs)
    : reviewItemText(item, item.originItem, runs);
}
