import {
  asksOnlyToResolveConflict,
  type ChangeRequestEntryKind,
  findingPlacementOf,
  isFindingEntryKind,
} from "@/server/domain/change-request";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import type { WorkItemStatus } from "@/server/domain/work-item";

type Entries = readonly { readonly kind: ChangeRequestEntryKind }[];

/** 見通しを決めるのに読む、PR のレビューのタスク。 */
type ReviewFacts = {
  readonly status: WorkItemStatus;
  /** 確認待ちのレビューが、指摘を渡すことか、その修正か、再レビューを待っているもの(`FindingFixProgress.waitOf`)。 */
  readonly findingFixWait: FindingFixWait | null;
  /** ラベルが付け直され、その再レビューがまだ始まっていないか。今のレビューが終わり、投稿が片づくと、ひとりでに始まる。 */
  readonly relabelKept: boolean;
};

// まだ始まっていないか、止まっていても、人かファクトリーがまた進めうるレビューの状態。いつ進むかは分からない。
// 完了と中止のレビューは、終わったものとして扱い、当てない。人が戻せば、その後の状態で決まる。
const MAY_START_REVIEW_STATUSES: ReadonlySet<WorkItemStatus> = new Set([
  "todo",
  "on_hold",
  "paused",
  "awaiting_input",
  "failed",
]);

// 指摘を渡すことか、その修正か、再レビューを待っている、確認待ちのレビューか。
function awaitsFindingFix(review: ReviewFacts): boolean {
  return review.status === "reported" && review.findingFixWait !== null;
}

/**
 * 修正が終わった後に、レビューが始まりうるかを答える。
 *
 * 次のどれかのときに、始まりうるとする。
 * - 修正が、レビューの指摘を含む。直した後に、再レビューを判断する
 * - レビューが、まだ始まっていないか、止まっている。修正の種類によらず、後で進みうる
 * - ラベルが付け直されていて、その再レビューがまだ始まっていない
 * - 衝突の解消だけの修正で、レビューが、前に渡した指摘の修正か再レビューを待っている。解消の後も、その再レビューが始まりうる
 *   - 指摘を渡す前の待ち(`handoff_pending`)は、当てない。解消の push で先頭が動くと、その指摘は渡らず(`head_moved`)、再レビューも始まらないため
 *
 * @param entries 修正の依頼の中身。
 * @param review PR のレビューのタスク。なければ null。
 */
export function reviewMayRunAfterFix(
  entries: Entries,
  review: ReviewFacts | null,
): boolean {
  if (entries.some((entry) => isFindingEntryKind(entry.kind))) return true;
  if (review === null) return false;
  return (
    review.relabelKept ||
    MAY_START_REVIEW_STATUSES.has(review.status) ||
    (asksOnlyToResolveConflict(entries) &&
      awaitsFindingFix(review) &&
      review.findingFixWait !== "handoff_pending")
  );
}

/**
 * 並んでいる依頼の中身が、始まる前に、レビューの指摘に差し替わりうるかを答える。
 *
 * 差し替わるのは、指摘を差し替えて置く依頼(`findingPlacementOf` の `replace`)だけである。
 * そのうち、レビューがまだ終わっていないか、付け直しの再レビューが残っているか、確認待ちのレビューの指摘の扱いが片づいていないものを、差し替わりうるとする。
 * 止まっているレビューも、依頼が始まる前にまた進むと、指摘に差し替えうる。
 *
 * @param entries 並んでいる依頼の中身。
 * @param review PR のレビューのタスク。なければ null。
 * @param undecided 指摘の扱いが決まるのを、依頼が待っているか(`isHeldByReview`)。
 */
export function findingsMayReplace(
  entries: Entries,
  review: ReviewFacts | null,
  undecided: boolean,
): boolean {
  if (findingPlacementOf(entries) !== "replace") return false;
  if (undecided) return true;
  return (
    review !== null &&
    (review.relabelKept ||
      review.status === "running" ||
      MAY_START_REVIEW_STATUSES.has(review.status) ||
      awaitsFindingFix(review))
  );
}

/**
 * タスクの PR がマージ済みかを答える。マージの後は、並んだまま残った依頼を始めない。
 *
 * 理由のある完了(変更不要など)と、最新の実行が PR を持たない完了は、マージではない。
 * MCP から確認して完了にした理由(`confirmed_over_mcp`)は、入口を言い分けるためのもので、画面から確認した完了と同じに読む。
 *
 * @param item タスクの状態と、完了の理由(PR のマージで完了にしたタスクは null)と、最新の実行の PR の番号(なければ null)。
 */
export function isPullRequestMerged(item: {
  readonly status: WorkItemStatus;
  readonly doneReason: string | null;
  readonly latestPrNumber: number | null;
}): boolean {
  return (
    item.status === "merge_checking" ||
    (item.status === "done" &&
      (item.doneReason === null || item.doneReason === "confirmed_over_mcp") &&
      item.latestPrNumber !== null)
  );
}
