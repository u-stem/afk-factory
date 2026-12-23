import type {
  FindingFixWait,
  ReviewResultStage,
} from "@/server/domain/finding-fix-status";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 確認待ちの PR が、何かを待っている理由。
 *
 * - `ReviewResultStage` の値: レビューの結果が、人が何もしなくても出るのを待っている
 * - `review_blocked`: 着手待ちのレビューが、止めているものが解けるまで始まらない。何が止めているかは `cause` が言う
 * - `review_paused`: レビューが一時停止で、続きを待っている
 * - `review_awaiting_input`: レビューが、質問への答えか、答えた後の続きを待っている
 * - `rereview_undecided`: 修正が push された後の、再レビューを始めるかの判断が、まだ書かれていない。いちばん新しい実行の待ち(`rereview_pending`)では言えないもの
 * - `handoff_undecided`: 指摘を渡すかの判断が、まだ書かれていない。記録からは待てば渡せると言えないもの(言えるものは `handoff_pending`)。ラベルを付けた人を確かめられない、GitHub に問い合わせられないなどで、書かれないまま続くこともある
 * - `review_post_pending`: 指摘のないレビューの、GitHub への投稿が片づくのを待っている
 * - `change_request_queued`: 修正依頼が並んでいて、人が何もしなくても始まる
 * - `change_request_blocked`: 修正依頼が並んでいるが、人が解かないと始まらない
 */
type PullRequestWaitReason =
  | ReviewResultStage
  | "review_blocked"
  | "review_paused"
  | "review_awaiting_input"
  | "rereview_undecided"
  | "handoff_undecided"
  | "review_post_pending"
  | "change_request_queued"
  | "change_request_blocked";

/** 次に動くはずの側。 */
type WaitActor = "person" | "factory";

// 着手できない理由(`StartBlocker`)のほかに、レビューと修正依頼を止めるもの。
const OWN_CAUSES = [
  "repository_unavailable",
  "finding_off",
  "finding_review_off",
  "finding_label_gone",
  "finding_label_unverified",
  "auto_run_off",
  "review_undecided",
  "usage_limited",
  "usage_threshold",
  "paused_by_person",
  "resume_needed",
  "answer_needed",
  "held",
] as const;

/**
 * レビューか修正依頼を、止めているもの。
 *
 * - `StartBlocker` の値: 着手待ちのレビューに着手できない理由。`repository_busy` と `pull_request_busy` は、修正依頼も止める
 * - `repository_unavailable`: 修正依頼の項目に、リポジトリを使ってはいけない印がある
 * - `finding_off`、`finding_review_off`: 指摘だけの依頼が、設定の「指摘の自動修正」か「PR のレビュー」が切れているので始まらない
 * - `finding_label_gone`: 指摘だけの依頼の、レビューを頼んだラベルが外されたなどで、付いていない
 * - `finding_label_unverified`: 指摘だけの依頼の、ラベルの確かめが、まだ済んでいない
 * - `auto_run_off`: 自動進行が切れている
 * - `review_undecided`: ファクトリーが並べた衝突の解消が、レビューの指摘の扱いが決まるのを待っている
 * - `usage_limited`、`usage_threshold`: 利用の上限に達しているか、使用率が新しく着手しない値以上である
 * - `paused_by_person`: 人がレビューを一時停止にした
 * - `resume_needed`: 人が止めたのではない一時停止だが、人が「再開」を押すまで続かない
 * - `answer_needed`: レビューが、質問への答えを待っている
 * - `held`: 更新の準備のために、新しい作業の開始を止めている(`FactoryHold`)。人が頼み直したときの待ち(`askedWaitOf`)だけが言う
 */
export type PullRequestWaitCause = (typeof OWN_CAUSES)[number] | StartBlocker;

// 止めているものごとの、解く側。着手できない理由を足したときの漏れも、型が断る。
// ひとりでに解ける待ちと、別の実行か見張りが解く待ちだけを、ファクトリーにする。
// 拡張リポジトリを取り込めないことは、通信の一時的な失敗と見分けられないので、人とは言わない。
// レビューの指摘の扱い待ち(`review_undecided`)は、人が片づける下書きか未送信のレビューがある間も、人とは言わない。指摘を渡せる期間が過ぎれば、ひとりでに終わるため。
const CAUSE_ACTORS = {
  repository_unavailable: "person",
  finding_off: "person",
  finding_review_off: "person",
  finding_label_gone: "person",
  finding_label_unverified: "factory",
  auto_run_off: "person",
  review_undecided: "factory",
  usage_limited: "factory",
  usage_threshold: "factory",
  paused_by_person: "person",
  resume_needed: "person",
  answer_needed: "person",
  held: "factory",
  no_product: "person",
  no_repository: "person",
  repository_not_chosen: "person",
  scheduled: "factory",
  missing_config: "person",
  invalid_config: "person",
  config_present: "person",
  setup_in_progress: "factory",
  extension_unavailable: "factory",
  extension_invalid: "person",
  investigation_backlog: "person",
  predecessor_unmerged: "factory",
  ci_running: "factory",
  repository_busy: "factory",
  pull_request_busy: "factory",
  not_found: "person",
  owner_outside: "person",
  no_push: "person",
  archived: "person",
} as const satisfies Record<PullRequestWaitCause, WaitActor>;

/** 止めているものと、それを解く側。 */
export type PullRequestWaitStop = {
  readonly cause: PullRequestWaitCause;
  readonly actor: WaitActor;
};

/**
 * 確認待ちの PR が待っているもの。
 *
 * `cause` は、止めているもの。枠か結果を待つだけなら null。
 * `actor` は、次に動くはずの側で、必ず進むことは約束しない。
 * `factory` でも、`handoff_undecided` は、判断を書けない間、進まない。その間は、レビューの項目が人の出番になる。
 */
export type PullRequestWait = {
  readonly reason: PullRequestWaitReason;
  readonly cause: PullRequestWaitCause | null;
  readonly actor: WaitActor;
};

// 理由ごとの、止めているものがないときの動く側と、レビューの結果を待つ段階として言えるか。
// 段階の理由は、すべて同じ名前の段階にする。型が、段階を足したときの漏れも断る。
const TRAITS: {
  readonly [Reason in PullRequestWaitReason]: {
    readonly actor: WaitActor;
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
  // 止めているものを読まない呼ぶ側だけが、止めているもののないまま、この理由になる。始まるとは言えないので、人とする。
  review_blocked: { actor: "person", stage: null },
  // 止めているものがなければ、人が「再開」を押したか答えた後か、ひとりでに再開するもので、枠を待つだけである。
  review_paused: { actor: "factory", stage: null },
  review_awaiting_input: { actor: "factory", stage: null },
  rereview_undecided: { actor: "factory", stage: null },
  handoff_undecided: { actor: "factory", stage: null },
  review_post_pending: { actor: "factory", stage: null },
  change_request_queued: { actor: "factory", stage: null },
  change_request_blocked: { actor: "person", stage: null },
};

// 指摘の修正の待ちのうち、利用の理由で止まっているもの。
const FIX_WAIT_CAUSES: Partial<Record<FindingFixWait, PullRequestWaitCause>> = {
  fix_usage_threshold: "usage_threshold",
  fix_usage_limit: "usage_limited",
};

/**
 * PR のいちばん新しいレビューの項目の材料。
 *
 * 関数の材料は、`judgePullRequestWait` が、答えに要るときだけ呼ぶ。記録の読みを増やさないため。
 */
type ReviewWaitFacts = {
  readonly status: WorkItemStatus;
  /**
   * 着手待ち、一時停止、入力待ちの項目を、止めているもの。枠を待つだけなら空。
   *
   * 段階だけを読む呼ぶ側は、空を返す。段階は、`queue` だけで決まる。
   */
  readonly causes: () => readonly PullRequestWaitCause[];
  /** 着手待ちの項目の材料。 */
  readonly queue: {
    /** レビューの結果を待つ段階として言える待ちか。待てば始まっても、長く待つことのあるもの(開始日時など)は偽にする。 */
    readonly startsByItself: () => boolean;
    /** 再レビューを待っているか。 */
    readonly rereview: () => boolean;
  };
  /** 確認待ちの項目の、いちばん新しい実行の指摘が待っているもの(`FindingFixProgress.waitOf`)。 */
  readonly findingFixWait: () => FindingFixWait | null;
  /**
   * 段階で言えない、ファクトリーがまだ片づけていないもの。null は、呼ぶ側が読まないことを表し、待たないとする。
   *
   * 判断の2つは `findingFixWait` より広いので、1つにまとめない。
   */
  readonly unsettled: {
    /** 修正の後の再レビューの判断を、項目のどれかの実行が待っているか。 */
    readonly rereview: () => boolean;
    /** いちばん新しい実行の指摘を渡すかの判断を、待っているか(`FindingFixProgress.handoffUndecided`)。 */
    readonly handoff: () => boolean;
    /** 指摘のないレビューの、GitHub への投稿が片づくのを待っているか(`CleanReviewCompletion.postPending`)。 */
    readonly post: () => boolean;
  } | null;
};

/** `judgePullRequestWait` の材料。 */
type PullRequestWaitFacts = {
  /** その PR のレビューの項目。なければ null。 */
  readonly review: ReviewWaitFacts | null;
  /**
   * PR の項目に並んでいる修正依頼。並んでいないか、呼ぶ側が読まなければ null。
   *
   * `stop` は、止めているもの(`waitStopOf`)。枠を待つだけなら null。
   */
  readonly changeRequest: { readonly stop: PullRequestWaitStop | null } | null;
};

/**
 * 止めているものが重なるときに、言うものを1つ選ぶ。
 *
 * 人が解くものを先にする。同じ側どうしなら、並びの先のものにする。
 *
 * @param causes 止めているもの。
 * @returns 言うものと、解く側。止めているものがなければ null。
 */
export function waitStopOf(
  causes: readonly PullRequestWaitCause[],
): PullRequestWaitStop | null {
  const cause =
    causes.find((each) => CAUSE_ACTORS[each] === "person") ?? causes[0];
  return cause === undefined ? null : { cause, actor: CAUSE_ACTORS[cause] };
}

function waitFor(
  reason: PullRequestWaitReason,
  stop: PullRequestWaitStop | null = null,
): PullRequestWait {
  return {
    reason,
    cause: stop?.cause ?? null,
    actor: stop?.actor ?? TRAITS[reason].actor,
  };
}

// 確認待ちのレビューの、段階で言えない待ち。
function unsettledWait({ unsettled }: ReviewWaitFacts): PullRequestWait | null {
  if (unsettled === null) return null;
  if (unsettled.rereview()) return waitFor("rereview_undecided");
  if (unsettled.handoff()) return waitFor("handoff_undecided");
  return unsettled.post() ? waitFor("review_post_pending") : null;
}

// レビューの項目が待っているもの。
// 保留と失敗の間は、人が動かすまでレビューも判断も進まないので、待たずに PR を確かめてもらう。
function reviewWait(review: ReviewWaitFacts): PullRequestWait | null {
  switch (review.status) {
    case "running":
      return waitFor("reviewing");
    case "todo": {
      const stop = waitStopOf(review.causes());
      if (stop?.actor === "person" || !review.queue.startsByItself()) {
        return waitFor("review_blocked", stop);
      }
      return waitFor(
        review.queue.rereview() ? "rereview_pending" : "review_queued",
        stop,
      );
    }
    case "paused":
      return waitFor("review_paused", waitStopOf(review.causes()));
    case "awaiting_input":
      return waitFor("review_awaiting_input", waitStopOf(review.causes()));
    case "reported": {
      const wait = review.findingFixWait();
      if (wait === null) return unsettledWait(review);
      const cause = FIX_WAIT_CAUSES[wait];
      return waitFor(wait, cause === undefined ? null : waitStopOf([cause]));
    }
    case "in_review":
      return review.unsettled?.rereview() === true
        ? waitFor("rereview_undecided")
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

function changeRequestWait({
  stop,
}: NonNullable<PullRequestWaitFacts["changeRequest"]>): PullRequestWait {
  return waitFor(
    stop?.actor === "person"
      ? "change_request_blocked"
      : "change_request_queued",
    stop,
  );
}

/**
 * 確認待ちの PR が、レビューと修正依頼の何を待ち、何が止めていて、誰が動けば進むかを決める。
 *
 * 次の2つの読みが、この1つの判定を使う。
 * - PR の待ち(`PullRequestWaits.waitOf`): 項目の詳細の `pullRequestWait` と、人が確かめられる PR の一覧(`get-factory.ts` の `checkablePullRequests`)。一覧は、待つものがあれば、理由と動く側によらず挙げない
 * - レビューの結果の待ち(`FindingFixProgress.reviewResultWaitOf`): ファクトリーが動いてレビューの結果が出る理由だけを、待ちとする(`reviewResultStageOf`)。修正依頼と、止めているものは読まない
 *
 * いくつも待っているときは、人が動くものを先に言う。ファクトリーの待ちを先に言うと、人が動くまで進まないことが隠れるため。
 * 同じ側どうしなら、レビューの待ちを、修正依頼の待ちより先に言う。確認待ちのレビューでは、いちばん新しい実行の待ちを先に言う。
 * CI は見ない。待ちの読みが、CI の材料を持たないためである。
 *
 * @param facts 記録から読んだ材料。
 * @returns 待っているもの。待つものがなければ null。
 */
export function judgePullRequestWait(
  facts: PullRequestWaitFacts,
): PullRequestWait | null {
  const review = facts.review === null ? null : reviewWait(facts.review);
  const request =
    facts.changeRequest === null
      ? null
      : changeRequestWait(facts.changeRequest);
  if (review === null) return request;
  return review.actor === "factory" && request?.actor === "person"
    ? request
    : review;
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
