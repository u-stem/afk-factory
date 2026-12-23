import {
  type ChangeRequestReplyKind,
  isUnwrittenReply,
} from "@/server/domain/change-request";
import type { RunResult } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * レビューの指摘1件の、直し方の状態。レビューの結果のタブが、指摘の横に出す。
 *
 * - `fixing`: 依頼が並んでいるか、修正の実行が動いている
 * - `fixed`: 修正の実行が、直したと答え、コミットを push した
 * - `declined`: 修正の実行が、直さないと決めた
 * - `answered`: 修正の実行が、指摘に答えた。直す必要があるかは、答えの文が言う
 * - `failed`: 指摘を運んだ修正の実行が、失敗したか、中止された。新しい依頼が、持ち越していない
 *
 * 状態は保存しない。依頼の中身、依頼、修正の実行の記録から、読むたびに決める。
 */
export type FindingFixStatus =
  "fixing" | "fixed" | "declined" | "answered" | "failed";

/**
 * 指摘を運んだ依頼の中身1件についての、記録から読んだ材料。
 *
 * 同じ指摘は、持ち越しのたびに新しい中身に写されるので、複数の中身が同じ指摘を指しうる。
 */
export type FindingEntryFacts = {
  readonly requestId: string;
  /** 依頼した時刻。新しい中身を選ぶのに使う。 */
  readonly requestedAt: Date;
  /** 依頼の状態。並んでいる(`queued`)、取り下げた(`withdrawn`)、実行を始めた(`started`)。 */
  readonly request: "queued" | "withdrawn" | "started";
  /** 依頼が始めた実行。始めていないか、実行が消えていれば null。 */
  readonly fixRun: {
    readonly result: RunResult;
    /** push したコミットの記録があるか。 */
    readonly pushed: boolean;
  } | null;
  /** 修正の実行が返した答え。返すまでは null。 */
  readonly reply: {
    readonly kind: ChangeRequestReplyKind;
    readonly body: string;
  } | null;
};

/** 指摘の状態の判断。`requestId` は、判断の元にした、いちばん新しい中身の依頼。 */
export type FindingFixJudgement = { readonly requestId: string } & (
  | {
      readonly status: "fixing";
      /** 依頼が並んでいるだけか(`queued`)、実行が動いているか(`running`)。 */
      readonly phase: "queued" | "running";
    }
  | { readonly status: "fixed" | "failed" }
  /** `reply` は、見送った理由か、指摘への答えとして、修正の実行が書いた文。 */
  | { readonly status: "declined" | "answered"; readonly reply: string }
);

// 依頼した時刻の新しい順。同じ時刻なら、依頼の ID の大きい順(依頼の保存先の並びと同じ)。
function newerFirst(a: FindingEntryFacts, b: FindingEntryFacts): number {
  const byTime = b.requestedAt.getTime() - a.requestedAt.getTime();
  if (byTime !== 0) return byTime;
  if (a.requestId === b.requestId) return 0;
  return a.requestId < b.requestId ? 1 : -1;
}

/**
 * 指摘1件の直し方の状態を、その指摘を運んだ中身から決める。
 *
 * いちばん新しい依頼の中身だけを見る。失敗した実行の指摘は、次の依頼に持ち越される(`carriedEntriesOf`)ので、持ち越した先が並んでいれば、`fixing` になる。
 * - 依頼が並んでいる: `fixing`(`queued`)
 * - 依頼を取り下げた: 状態なし。人が頼まないと決めたもので、直す予定はない
 * - 実行が動いているか、止めてある: `fixing`(`running`)
 * - 実行が失敗したか、中止された: `failed`
 * - 実行が成功した: 答えの種別で決める。`fix` は、コミットを push していれば `fixed`。`decline` は `declined`。`answer` は `answered`
 * 答えのない成功と、上限に達して書けなかった返事(`isUnwrittenReply`)と、コミットのない `fix` と、実行が消えた依頼は、言えることがないので、状態なし。
 *
 * `answer` は、質問への答えや、直す必要はないという答えである。直さないと決めた `declined` とは分けて、`answered` にする。
 *
 * @param entries 指摘を運んだ中身。並びは問わない。
 * @returns 状態。中身がないか、言えることがなければ null。
 */
export function judgeFindingFix(
  entries: readonly FindingEntryFacts[],
): FindingFixJudgement | null {
  const [newest] = [...entries].sort(newerFirst);
  if (newest === undefined) return null;
  const { requestId } = newest;
  if (newest.request === "withdrawn") return null;
  if (newest.request === "queued") {
    return { requestId, status: "fixing", phase: "queued" };
  }
  const { fixRun, reply } = newest;
  if (fixRun === null) return null;
  switch (fixRun.result) {
    case "running":
    case "paused":
      return { requestId, status: "fixing", phase: "running" };
    case "failed":
    case "canceled":
      return { requestId, status: "failed" };
    case "succeeded":
      if (reply === null || isUnwrittenReply(reply)) return null;
      if (reply.kind === "fix") {
        return fixRun.pushed ? { requestId, status: "fixed" } : null;
      }
      return {
        requestId,
        status: reply.kind === "answer" ? "answered" : "declined",
        reply: reply.body,
      };
  }
}

/**
 * 指摘1件の直し方の状態を、元の項目が消えているかも見て決める。
 *
 * 元の項目を削除した後は、並んだままの依頼は始まらない(`start-next-work-item.ts` は、消えた項目の依頼を選ばない)。
 * そのため、「修正中」とは言わず、状態なしにする。決着した状態(直した、見送った、答えた、失敗した)は、元の項目が消えても変えない。
 * 画面の指摘の印、人の出番、期間の数字が、この1つの決めを使う。
 *
 * @param entries 指摘を運んだ中身。並びは問わない。
 * @param originExists 元の項目が消えていないか。「修正中」のときだけ呼ぶ。
 * @returns 状態。言えることがなければ null。
 */
export function judgeFindingFixOfOrigin(
  entries: readonly FindingEntryFacts[],
  originExists: () => boolean,
): FindingFixJudgement | null {
  const judgement = judgeFindingFix(entries);
  if (judgement?.status === "fixing" && !originExists()) return null;
  return judgement;
}

/**
 * レビューの結果が、指摘を渡すこと、指摘の修正、その後の再レビューのどれかを待っているもの。
 *
 * - `handoff_pending`: 指摘を元の項目に渡す判断を、まだ書いていない。記録からは、待てば渡せる
 * - `fix_queued`: 修正の依頼が並んでいて、始まるのを待っている
 * - `fix_usage_threshold`: 修正の依頼が並んでいるが、使用率が新しく着手しない値以上なので、始まらない
 * - `fix_usage_limit`: 修正の依頼が並んでいるが、利用の上限に達しているので、始まらない
 * - `fix_running`: 修正の実行が動いている
 * - `rereview_pending`: 修正が push された。再レビューをまだ判断していない
 */
export type FindingFixWait =
  | "handoff_pending"
  | "fix_queued"
  | "fix_usage_threshold"
  | "fix_usage_limit"
  | "fix_running"
  | "rereview_pending";

/** 直している最中の指摘の、依頼の状態。 */
export type FixingState =
  "queued" | "usage_threshold" | "usage_limit" | "running" | "held";

/** `judgeFindingFixWait` の材料。 */
export type FindingFixWaitFacts = {
  /** レビューの実行の指摘を、元の項目に渡したか。 */
  readonly handedOff: boolean;
  /** まだ渡していないとき、記録からは、待てば渡せるか(`judgeHandoffFromRecords` が待つと答え、人の操作を待っていない)。 */
  readonly handoffPending: boolean;
  /**
   * 直している最中の指摘それぞれの、依頼の状態。
   * 並んでいる依頼が、人が何かしないと始まらないとき(設定が切れている、ラベルを確かめられない、自動進行が切れている)は、`held` にする。
   * 使用率か利用の上限で、今は始まらないときは、そのとおり(`usage_threshold`、`usage_limit`)にする。待てば、ひとりでに始まる。
   */
  readonly fixing: readonly FixingState[];
  /** 修正が push された後の再レビューを、待っているか。「指摘の自動修正」と「PR のレビュー」が入っているときだけ、待っているとする。 */
  readonly rereviewPending: boolean;
};

/**
 * 確認待ちのレビューの項目が、指摘を渡すこと、指摘の修正、その後の再レビューを待っているかを決める。
 *
 * 待っている間は、人の出番ではない。人が何もしなくても、ファクトリーが進める。
 * まだ渡していないときは、記録からは待てば渡せるときだけ、待っているとする。渡さないと決まるか、人の操作を待つときは、人の出番である。
 * 渡した指摘がすべて決着したか(直した、見送った、失敗した)、人が解かないと始まらない依頼だけが残っているときは、待っていない。レビューの項目は、人の出番に戻る。
 * 実行が動いているものを先に言い、次に並んでいる依頼、使用率と利用の上限の待ち、再レビューの待ちの順に言う。
 *
 * @param facts 記録から読んだ材料。
 * @returns 待っているもの。待っていなければ null。
 */
export function judgeFindingFixWait(
  facts: FindingFixWaitFacts,
): FindingFixWait | null {
  if (!facts.handedOff) return facts.handoffPending ? "handoff_pending" : null;
  if (facts.fixing.includes("running")) return "fix_running";
  if (facts.fixing.includes("queued")) return "fix_queued";
  if (facts.fixing.includes("usage_threshold")) return "fix_usage_threshold";
  if (facts.fixing.includes("usage_limit")) return "fix_usage_limit";
  if (facts.fixing.includes("held")) return null;
  return facts.rereviewPending ? "rereview_pending" : null;
}

/**
 * ファクトリーが作った PR の項目が、その PR のレビューの結果を待っているときの、段階。
 *
 * - `reviewing`: レビューの項目が進行中
 * - `review_queued`: レビューの項目が着手待ちで、人が何もしなくても始まる
 * - ほかは、確認待ちのレビューの項目が待っているもの(`FindingFixWait`)。着手待ちの再レビューは `rereview_pending` にする
 */
export type ReviewResultStage = "reviewing" | "review_queued" | FindingFixWait;

/** ファクトリーが作った PR の項目が、その PR のレビューの結果を待っているときの、段階と、レビューの項目の番号。 */
export type ReviewResultWaiting = {
  readonly stage: ReviewResultStage;
  readonly reviewNumber: number;
};

/**
 * ファクトリーが作った PR の項目が、その PR のレビューの結果を待っているかを決める。
 *
 * 待っている間は、人の出番ではない。人が今 PR を見ても、結果が出てから見直すことになるためである。
 * レビューの項目が保留、一時停止、失敗、入力待ち、完了、中止のときは、人が何もしないと結果が出ないか、結果が出終えているので、待っていない。
 *
 * @param review その PR のいちばん新しいレビューの項目。
 *   `startsByItself` は、着手待ちの項目が、人が何もしなくても始まるか。`rereviewPending` は、着手待ちの項目が再レビューを待っているか。
 *   `findingFixWait` は、確認待ちの項目が待っているもの。
 * @returns 段階。待っていなければ null。
 */
export function judgeReviewResultWait(review: {
  readonly status: WorkItemStatus;
  readonly startsByItself: boolean;
  readonly rereviewPending: boolean;
  readonly findingFixWait: FindingFixWait | null;
}): ReviewResultStage | null {
  switch (review.status) {
    case "running":
      return "reviewing";
    case "todo":
      if (!review.startsByItself) return null;
      return review.rereviewPending ? "rereview_pending" : "review_queued";
    case "reported":
      return review.findingFixWait;
    case "on_hold":
    case "paused":
    case "failed":
    case "awaiting_input":
    case "awaiting_children":
    case "in_review":
    case "merge_checking":
    case "done":
    case "canceled":
      return null;
  }
}
