import {
  type ChangeRequestReplyKind,
  isUnwrittenReply,
} from "@/server/domain/change-request";
import type { RunResult } from "@/server/domain/run";

/**
 * レビューの指摘1件の、直し方の状態。レビューの結果のタブが、いちばん新しい依頼での状態を、状況のタブの修正の回が、その回での状態を、指摘に添える。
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
 * 指摘1件の直し方の状態を、元のタスクが消えているかも見て決める。
 *
 * 元のタスクを削除した後は、並んだままの依頼は始まらない(`start-next-work-item.ts` は、消えたタスクの依頼を選ばない)。
 * そのため、「修正中」とは言わず、状態なしにする。決着した状態(直した、見送った、答えた、失敗した)は、元のタスクが消えても変えない。
 * レビューの結果のタブの指摘の印、人の出番、期間の数字が、この1つの決めを使う。
 *
 * @param entries 指摘を運んだ中身。並びは問わない。
 * @param originExists 元のタスクが消えていないか。「修正中」のときだけ呼ぶ。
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
 * - `handoff_pending`: 指摘を元のタスクに渡す判断を、まだ書いていない。記録からは、待てば渡せる
 * - `fix_queued`: 修正の依頼が並んでいて、始まるのを待っている
 * - `fix_update_hold`: 修正の依頼が並んでいるが、更新の準備のために新しい作業の開始を止めているので、始まらない
 * - `fix_update_pending`: 修正の依頼が並んでいるが、自動の更新を予約できるので、更新が終わるまで始まらない
 * - `fix_usage_threshold`: 修正の依頼が並んでいるが、使用率が新しく着手しない値以上なので、始まらない
 * - `fix_usage_limit`: 修正の依頼が並んでいるが、利用の上限に達しているので、始まらない
 * - `fix_running`: 修正の実行が動いている
 * - `rereview_pending`: 修正が push された。再レビューをまだ判断していない
 */
export const FINDING_FIX_WAITS = [
  "handoff_pending",
  "fix_queued",
  "fix_update_hold",
  "fix_update_pending",
  "fix_usage_threshold",
  "fix_usage_limit",
  "fix_running",
  "rereview_pending",
] as const;

/** レビューの結果が待っているもの。値の意味は `FINDING_FIX_WAITS` にある。 */
export type FindingFixWait = (typeof FINDING_FIX_WAITS)[number];

/** 直している最中の指摘の、依頼の状態。 */
export type FixingState =
  | "queued"
  | "update_hold"
  | "update_pending"
  | "usage_threshold"
  | "usage_limit"
  | "running"
  | "held";

/** `judgeFindingFixWait` の材料。 */
export type FindingFixWaitFacts = {
  /** レビューの実行の指摘を、元のタスクに渡したか。 */
  readonly handedOff: boolean;
  /** まだ渡していないとき、記録からは、待てば渡せるか(`judgeHandoffFromRecords` が待つと答え、人の操作を待っていない)。 */
  readonly handoffPending: boolean;
  /**
   * 直している最中の指摘それぞれの、依頼の状態。
   * 並んでいる依頼が、人が何かしないと始まらないとき(設定が切れている、ラベルを確かめられない、自動進行が切れている)は、`held` にする。
   * 更新、使用率、利用の上限のどれかで、今は始まらないときは、そのとおり(`update_hold`、`update_pending`、`usage_threshold`、`usage_limit`)にする。待てば、ひとりでに始まる。
   */
  readonly fixing: readonly FixingState[];
  /** 修正が push された後の再レビューを、待っているか。「指摘の自動修正」と「PR のレビュー」が入っているときだけ、待っているとする。 */
  readonly rereviewPending: boolean;
};

/**
 * 確認待ちのレビューのタスクが、指摘を渡すこと、指摘の修正、その後の再レビューを待っているかを決める。
 *
 * 待っている間は、人の出番ではない。人が何もしなくても、ファクトリーが進める。
 * まだ渡していないときは、記録からは待てば渡せるときだけ、待っているとする。渡さないと決まるか、人の操作を待つときは、人の出番である。
 * 渡した指摘がすべて決着したか(直した、見送った、失敗した)、人が解かないと始まらない依頼だけが残っているときは、待っていない。レビューのタスクは、人の出番に戻る。
 * 実行が動いているものを先に言い、次に並んでいる依頼、更新の待ち、使用率と利用の上限の待ち、再レビューの待ちの順に言う。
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
  if (facts.fixing.includes("update_hold")) return "fix_update_hold";
  if (facts.fixing.includes("update_pending")) return "fix_update_pending";
  if (facts.fixing.includes("usage_threshold")) return "fix_usage_threshold";
  if (facts.fixing.includes("usage_limit")) return "fix_usage_limit";
  if (facts.fixing.includes("held")) return null;
  return facts.rereviewPending ? "rereview_pending" : null;
}

/**
 * ファクトリーが作った PR のタスクが、その PR のレビューの結果か、指摘の修正を待っている理由(`PullRequestWaitReason` の一部)。
 *
 * - `reviewing`: レビューのタスクが進行中
 * - `review_queued`: レビューのタスクが着手待ちで、人が何もしなくても始まる
 * - ほかは、確認待ちのレビューのタスクが待っているもの(`FindingFixWait`)。着手待ちの再レビューは `rereview_pending` にする
 */
export type ReviewResultStage = "reviewing" | "review_queued" | FindingFixWait;
