import type {
  FindingFixWait,
  ReviewResultStage,
} from "@/server/domain/finding-fix-status";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 確認待ちの PR が、何かを待っている理由。
 *
 * - `ReviewResultStage` の値: レビューの結果が、人が何もしなくても出るのを待っている
 * - `review_blocked`: 着手待ちのレビューが、人が解かないと始まらないか、始まるとは言えない
 * - `review_paused`: レビューが一時停止で、続きを待っている
 * - `review_awaiting_input`: レビューが、質問への答えを待っている
 * - `rereview_undecided`: 修正が push された後の、再レビューを始めるかの判断が、まだ書かれていない。いちばん新しい実行の待ち(`rereview_pending`)では言えないもの
 * - `handoff_undecided`: 指摘を渡すかの判断が、まだ書かれていない。記録からは待てば渡せると言えないもの(言えるものは `handoff_pending`)。ラベルを付けた人を確かめられない、GitHub に問い合わせられないなどで、書かれないまま続くこともある
 * - `change_request_queued`: 修正依頼が並んでいて、人が何もしなくても始まる
 * - `change_request_blocked`: 修正依頼が並んでいるが、人が解かないと始まらないか、始まるとは言えない
 */
type PullRequestWaitReason =
  | ReviewResultStage
  | "review_blocked"
  | "review_paused"
  | "review_awaiting_input"
  | "rereview_undecided"
  | "handoff_undecided"
  | "change_request_queued"
  | "change_request_blocked";

/**
 * 確認待ちの PR が待っているもの。
 *
 * `actor` は、次に動くはずの側で、必ず進むことも、人の出番かどうかも、約束しない。
 * - `factory` でも、`handoff_undecided` は、判断を書けない間、進まない。その間は、レビューの項目が人の出番になる
 * - `person` は、ひとりでに始まるとは言えないときも含む。開始日時を待つレビューと、呼ぶ側が始まるかを読まなかったレビューと修正依頼は、人が動かなくても始まりうる
 * `actor` を使う呼ぶ側は、始まるかの材料(`queue` と `changeRequest.startsByItself`)を、読んで渡す。
 */
type PullRequestWait = {
  readonly reason: PullRequestWaitReason;
  readonly actor: "person" | "factory";
};

// 理由ごとの、動けば進む側と、レビューの結果を待つ段階として言えるか。
// 段階の理由は、すべて同じ名前の段階にする。型が、段階を足したときの漏れも断る。
const TRAITS: {
  readonly [Reason in PullRequestWaitReason]: {
    readonly actor: PullRequestWait["actor"];
    readonly stage: Reason extends ReviewResultStage ? Reason : null;
  };
} = {
  reviewing: { actor: "factory", stage: "reviewing" },
  review_queued: { actor: "factory", stage: "review_queued" },
  handoff_pending: { actor: "factory", stage: "handoff_pending" },
  fix_queued: { actor: "factory", stage: "fix_queued" },
  fix_usage_threshold: { actor: "factory", stage: "fix_usage_threshold" },
  fix_usage_limit: { actor: "factory", stage: "fix_usage_limit" },
  fix_running: { actor: "factory", stage: "fix_running" },
  rereview_pending: { actor: "factory", stage: "rereview_pending" },
  review_blocked: { actor: "person", stage: null },
  review_paused: { actor: "person", stage: null },
  review_awaiting_input: { actor: "person", stage: null },
  rereview_undecided: { actor: "factory", stage: null },
  handoff_undecided: { actor: "factory", stage: null },
  change_request_queued: { actor: "factory", stage: null },
  change_request_blocked: { actor: "person", stage: null },
};

/**
 * PR のいちばん新しいレビューの項目の材料。
 *
 * 関数の材料は、`judgePullRequestWait` が、答えに要るときだけ呼ぶ。記録の読みを増やさないため。
 */
type ReviewWaitFacts = {
  readonly status: WorkItemStatus;
  /** 着手待ちの項目の材料。null は、呼ぶ側が読まないことを表し、始まるとは言えないとする。 */
  readonly queue: {
    /** 人が何もしなくても始まるか。 */
    readonly startsByItself: () => boolean;
    /** 再レビューを待っているか。 */
    readonly rereview: () => boolean;
  } | null;
  /** 確認待ちの項目の、いちばん新しい実行の指摘が待っているもの(`FindingFixProgress.waitOf`)。 */
  readonly findingFixWait: () => FindingFixWait | null;
  /**
   * まだ書かれていない判断。null は、呼ぶ側が読まないことを表し、待たないとする。
   *
   * どちらも `findingFixWait` より広いので、1つにまとめない。
   */
  readonly undecided: {
    /** 修正の後の再レビューの判断を、項目のどれかの実行が待っているか。 */
    readonly rereview: () => boolean;
    /** いちばん新しい実行の指摘を渡すかの判断を、待っているか(`FindingFixProgress.handoffUndecided`)。 */
    readonly handoff: () => boolean;
  } | null;
};

/** `judgePullRequestWait` の材料。 */
type PullRequestWaitFacts = {
  /** その PR のレビューの項目。なければ null。 */
  readonly review: ReviewWaitFacts | null;
  /**
   * PR の項目に並んでいる修正依頼。並んでいないか、呼ぶ側が読まなければ null。
   *
   * `startsByItself` は、人が何もしなくても始まるか。null は、呼ぶ側が読まないことを表し、始まるとは言えないとする。
   */
  readonly changeRequest: { readonly startsByItself: boolean | null } | null;
};

// レビューの項目が待っているもの。
// 保留と失敗の間は、人が動かすまでレビューも判断も進まないので、待たずに PR を確かめてもらう。
function reviewWaitReason(
  review: ReviewWaitFacts,
): PullRequestWaitReason | null {
  switch (review.status) {
    case "running":
      return "reviewing";
    case "todo":
      if (review.queue?.startsByItself() !== true) return "review_blocked";
      return review.queue.rereview() ? "rereview_pending" : "review_queued";
    case "paused":
      return "review_paused";
    case "awaiting_input":
      return "review_awaiting_input";
    case "reported": {
      const wait = review.findingFixWait();
      if (wait !== null) return wait;
      if (review.undecided?.rereview() === true) return "rereview_undecided";
      return review.undecided?.handoff() === true ? "handoff_undecided" : null;
    }
    case "in_review":
      return review.undecided?.rereview() === true
        ? "rereview_undecided"
        : null;
    case "on_hold":
    case "failed":
    case "awaiting_children":
    case "merge_checking":
    case "done":
    case "canceled":
      return null;
  }
}

function waitReason(facts: PullRequestWaitFacts): PullRequestWaitReason | null {
  const reason = facts.review === null ? null : reviewWaitReason(facts.review);
  if (reason !== null) return reason;
  if (facts.changeRequest === null) return null;
  return facts.changeRequest.startsByItself === true
    ? "change_request_queued"
    : "change_request_blocked";
}

/**
 * 確認待ちの PR が、レビューと修正依頼の何を待ち、誰が動けば進むかを決める。
 *
 * 次の2つの判定が、この1つの答えを使う。違いは、答えの読み方だけである。
 * - 人が確かめられる PR の一覧(`get-factory.ts` の `checkablePullRequests`)は、理由と動く側によらず、待つものがあれば挙げない
 * - レビューの結果の待ち(`FindingFixProgress.reviewResultWaitOf`)は、ファクトリーが動いてレビューの結果が出る理由だけを、待ちとする(`reviewResultStageOf`)
 *
 * いくつも待っているときは、レビューの待ちを、修正依頼の待ちより先に言う。確認待ちのレビューでは、いちばん新しい実行の待ちを先に言う。
 * そのため、呼ぶ側が読まない材料は、その判定の答えを変えない。
 * CI は見ない。一覧が、CI の材料を持たないためである。
 *
 * @param facts 記録から読んだ材料。
 * @returns 待っているもの。待つものがなければ null。
 */
export function judgePullRequestWait(
  facts: PullRequestWaitFacts,
): PullRequestWait | null {
  const reason = waitReason(facts);
  return reason === null ? null : { reason, actor: TRAITS[reason].actor };
}

/**
 * 待っているものを、レビューの結果を待つ段階として言う。
 *
 * 段階で言える間は、人の出番ではない。人が今 PR を見ても、結果が出てから見直すことになるためである。
 *
 * @param wait `judgePullRequestWait` の答え。
 * @returns 段階。待つものがないか、段階で言えない理由のときは null。
 */
export function reviewResultStageOf(
  wait: PullRequestWait | null,
): ReviewResultStage | null {
  return wait === null ? null : TRAITS[wait.reason].stage;
}
