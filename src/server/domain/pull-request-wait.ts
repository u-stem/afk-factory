import type {
  FindingFixWait,
  ReviewResultStage,
} from "@/server/domain/finding-fix-status";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 確認待ちの PR が、何かを待っている理由。
 *
 * - `ReviewResultStage` の値: 動いているか、枠か解ける待ちだけが残るレビュー、指摘の受け渡しと修正、再レビューを待っている
 * - `review_blocked`: 着手待ちのレビューが、止めているものが解けるまで始まらない。何が止めているかは `cause` が言う
 * - `review_paused`: レビューが一時停止で、続きを待っている
 * - `review_awaiting_input`: レビューが、質問への答えか、答えた後の続きを待っている
 * - `rereview_undecided`: 修正が push された後の、再レビューを始めるかの判断が、まだ書かれていない。いちばん新しい実行の待ち(`rereview_pending`)では言えないもの
 * - `handoff_undecided`: 指摘を渡すかの判断が、まだ書かれていない。記録からは待てば渡せると言えないもの(言えるものは `handoff_pending`)。ラベルを付けた人を確かめられない、GitHub に問い合わせられないなどで、書かれないまま続くこともある
 * - `review_post_pending`: 指摘のないレビューの、GitHub への投稿が片づくのを待っている
 * - `change_request_queued`: 修正依頼が並んでいて、人が何もしなくても始まる
 * - `change_request_blocked`: 修正依頼が並んでいるが、人が解かないと始まらない
 * - `ci_repairing`: CI の失敗を、ファクトリーが扱っている。原因を確かめているか、流し直し(人によるものも含む)の結果か、始められるのを待っている
 * - `ci_failed`: CI が落ちていて、人が動かないと進まない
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
  | "change_request_blocked"
  | "ci_repairing"
  | "ci_failed";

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
  "update_pending",
] as const;

/**
 * レビューか修正依頼を、止めているもの。
 *
 * - `StartBlocker` の値: 着手待ちのレビューに着手できない理由。`PlacementWait` の値(`repository_busy` など)は、修正依頼も止める
 * - `repository_unavailable`: 修正依頼のタスクに、リポジトリを使ってはいけない印がある
 * - `finding_off`、`finding_review_off`: 指摘だけの依頼が、設定の「指摘の自動修正」か「PR のレビュー」が切れているので始まらない
 * - `finding_label_gone`: 指摘だけの依頼の、レビューを頼んだラベルが外されたなどで、付いていない
 * - `finding_label_unverified`: 指摘だけの依頼の、ラベルの確かめが、まだ済んでいない
 * - `auto_run_off`: 自動進行が切れている
 * - `review_undecided`: ファクトリーが並べた衝突の解消か、落ちた CI の修正が、レビューの指摘の扱いが決まるのを待っている
 * - `usage_limited`、`usage_threshold`: 利用の上限に達しているか、使用率が新しく着手しない値以上である
 * - `paused_by_person`: 人がレビューを一時停止にした
 * - `resume_needed`: 人が止めたのではない一時停止だが、人が「再開」を押すまで続かない
 * - `answer_needed`: レビューが、質問への答えを待っている
 * - `held`: 更新の準備のために、新しい作業の開始を止めている(`FactoryHold`)
 * - `update_pending`: 自動の更新を予約できるので、動いている実行が終わるまで、新しい作業を始めない(`canReserveAutomatic`)
 */
export type PullRequestWaitCause = (typeof OWN_CAUSES)[number] | StartBlocker;

// 止めているものごとの、解く側。着手できない理由を足したときの漏れも、型が断る。
// ひとりでに解ける待ちと、別の実行か見張りが解く待ちだけを、ファクトリーにする。
// 拡張リポジトリは、使ってはいけないとき(`extension_denied`)だけを人とする。取り込めないこと(`extension_unavailable`)は、通信の一時的な失敗が多く、待てば解けるため。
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
  update_pending: "factory",
  no_product: "person",
  no_repository: "person",
  repository_not_chosen: "person",
  scheduled: "factory",
  missing_config: "person",
  invalid_config: "person",
  config_present: "person",
  setup_in_progress: "factory",
  extension_denied: "person",
  extension_unavailable: "factory",
  extension_invalid: "person",
  investigation_backlog: "person",
  predecessor_unmerged: "factory",
  ci_running: "factory",
  repository_unsynced: "factory",
  repository_busy: "factory",
  pull_request_busy: "factory",
  docker_busy: "factory",
  docker_not_ready: "person",
  docker_login_missing: "person",
  docker_github_login: "person",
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
 * `factory` でも、`handoff_undecided` は、判断を書けない間、進まない。その間は、レビューのタスクが人の出番になる。
 */
export type PullRequestWait = {
  readonly reason: PullRequestWaitReason;
  readonly cause: PullRequestWaitCause | null;
  readonly actor: WaitActor;
};

/** 修正依頼と CI の待ちを除いた、レビューの側の待ちの理由。 */
type ReviewSideReason = Exclude<
  PullRequestWaitReason,
  | "change_request_queued"
  | "change_request_blocked"
  | "ci_repairing"
  | "ci_failed"
>;

/**
 * 確認待ちの PR が、人が何もしなくてもファクトリーが進めるので、人の出番でないときの、待っているもの。
 *
 * `reviewNumber` は、待っているレビューのタスクの番号。修正依頼か、CI の失敗の扱いを待つときは null。
 */
export type FactoryWait =
  | { readonly reason: ReviewSideReason; readonly reviewNumber: number }
  | {
      readonly reason: "change_request_queued" | "ci_repairing";
      readonly reviewNumber: null;
    };

// 理由ごとの、止めているものがないときの動く側。
const REASON_ACTORS = {
  reviewing: "factory",
  review_queued: "factory",
  handoff_pending: "factory",
  fix_queued: "factory",
  fix_update_hold: "factory",
  fix_update_pending: "factory",
  fix_usage_threshold: "factory",
  fix_usage_limit: "factory",
  fix_running: "factory",
  rereview_pending: "factory",
  // この理由になるときは、いつも止めているものがある。もしなければ、始まるとは言えないので、人とする。
  review_blocked: "person",
  // 止めているものがなければ、人が「再開」を押したか答えた後か、ひとりでに再開するもので、枠を待つだけである。
  review_paused: "factory",
  review_awaiting_input: "factory",
  rereview_undecided: "factory",
  handoff_undecided: "factory",
  review_post_pending: "factory",
  change_request_queued: "factory",
  change_request_blocked: "person",
  ci_repairing: "factory",
  ci_failed: "person",
} as const satisfies Record<PullRequestWaitReason, WaitActor>;

// 指摘の修正の待ちのうち、ファクトリー全体の理由で止まっているもの。
const FIX_WAIT_CAUSES: Partial<Record<FindingFixWait, PullRequestWaitCause>> = {
  fix_update_hold: "held",
  fix_update_pending: "update_pending",
  fix_usage_threshold: "usage_threshold",
  fix_usage_limit: "usage_limited",
};

/**
 * PR のいちばん新しいレビューのタスクの材料。
 *
 * 関数の材料は、`judgePullRequestWait` が、答えに要るときだけ呼ぶ。記録の読みを増やさないため。
 */
type ReviewWaitFacts = {
  readonly status: WorkItemStatus;
  /**
   * 着手待ち、一時停止、入力待ちのタスクを、止めているもの。枠を待つだけなら空。
   */
  readonly causes: () => readonly PullRequestWaitCause[];
  /** 着手待ちのタスクの材料。 */
  readonly queue: {
    /** 止めているものがないか、着手の確かめが解けるのを待つだけか。待てば始まっても、長く待つことのあるもの(開始日時など)は偽にする。 */
    readonly startsByItself: () => boolean;
    /** 再レビューを待っているか。 */
    readonly rereview: () => boolean;
  };
  /** 確認待ちのタスクの、いちばん新しい実行の指摘が待っているもの(`FindingFixProgress.waitOf`)。 */
  readonly findingFixWait: () => FindingFixWait | null;
  /**
   * `findingFixWait` で言えない、ファクトリーがまだ片づけていないもの。
   *
   * 判断の2つは `findingFixWait` より広いので、1つにまとめない。
   */
  readonly unsettled: {
    /** 修正の後の再レビューの判断を、タスクのどれかの実行が待っているか。 */
    readonly rereview: () => boolean;
    /** いちばん新しい実行の指摘を渡すかの判断を、待っているか(`FindingFixProgress.handoffUndecided`)。 */
    readonly handoff: () => boolean;
    /** 指摘のないレビューの、GitHub への投稿が片づくのを待っているか(`CleanReviewCompletion.postPending`)。 */
    readonly post: () => boolean;
  };
};

/** `judgePullRequestWait` の材料。 */
type PullRequestWaitFacts = {
  /** その PR のレビューのタスク。なければ null。 */
  readonly review: ReviewWaitFacts | null;
  /**
   * PR のタスクに並んでいる修正依頼。並んでいなければ null。
   *
   * `stop` は、止めているもの(`waitStopOf`)。枠を待つだけなら null。
   */
  readonly changeRequest: { readonly stop: PullRequestWaitStop | null } | null;
  /** まだ片づいていない CI の失敗について、次に動く側(`ciRepairActor`)。失敗がなければ null。 */
  readonly ciFailure: WaitActor | null;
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
    actor: stop?.actor ?? REASON_ACTORS[reason],
  };
}

// 確認待ちのレビューの、`findingFixWait` で言えない待ち。
function unsettledWait({ unsettled }: ReviewWaitFacts): PullRequestWait | null {
  if (unsettled.rereview()) return waitFor("rereview_undecided");
  if (unsettled.handoff()) return waitFor("handoff_undecided");
  return unsettled.post() ? waitFor("review_post_pending") : null;
}

// レビューのタスクが待っているもの。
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
      return review.unsettled.rereview() ? waitFor("rereview_undecided") : null;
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
 * 確認待ちの PR が、レビューと修正依頼と CI の失敗の扱いの何を待ち、何が止めていて、誰が動けば進むかを決める。
 *
 * 次の2つの読みが、この1つの判定を使う。
 * - PR の待ち(`PullRequestWaits.waitOf`): タスクの詳細の `pullRequestWait` と、人が確かめられる PR の一覧(`get-factory.ts` の `checkablePullRequests`)。一覧は、待つものがあれば、理由と動く側によらず挙げない
 * - 人の出番から外す待ち(`PullRequestWaits.factoryWaitOf`): この答えから、`factoryWaitOf` が決める
 *
 * いくつも待っているときは、人が動くものを先に言う。ファクトリーの待ちを先に言うと、人が動くまで進まないことが隠れるため。
 * 同じ側どうしなら、レビューの待ちを、修正依頼の待ちより先に言う。ただし、着手待ちのレビューが開始日時を待つときは、先に起きる修正依頼の待ちを言う。確認待ちのレビューでは、いちばん新しい実行の待ちを先に言う。
 * CI は、落ちたことの記録があるときだけ見る。記録のない PR の、動いている CI の終わりは、待つものに数えない。
 * 人が動かないと進まない CI の失敗は、ファクトリーが進めるレビューの待ちより先に言う。ただし、ひとりでに始まる修正依頼が並んでいれば、言わない。修正が先頭を替え、CI が動き直すためである。
 * ファクトリーが扱っている CI の失敗は、ほかに待つものがないときだけ言う。扱いが、ほかの待ちの後に始まるためである。
 *
 * @param facts 記録から読んだ材料。
 * @returns 待っているもの。待つものがなければ null。
 */
export function judgePullRequestWait(
  facts: PullRequestWaitFacts,
): PullRequestWait | null {
  const wait = workWait(facts);
  const { changeRequest, ciFailure } = facts;
  const fixComes =
    changeRequest !== null && changeRequest.stop?.actor !== "person";
  if (ciFailure === null || wait?.actor === "person" || fixComes) return wait;
  return ciFailure === "person"
    ? waitFor("ci_failed")
    : (wait ?? waitFor("ci_repairing"));
}

// レビューと修正依頼の待ちのうち、言うもの。
function workWait(facts: PullRequestWaitFacts): PullRequestWait | null {
  const review = facts.review === null ? null : reviewWait(facts.review);
  const request =
    facts.changeRequest === null
      ? null
      : changeRequestWait(facts.changeRequest);
  if (review === null || request === null) return review ?? request;
  return review.actor === "factory" &&
    (request.actor === "person" || review.cause === "scheduled")
    ? request
    : review;
}

/**
 * 確認待ちの PR を、人の出番から外すかを決める。
 *
 * 一覧と `afktory list` の区切りと、「おかえり」の「あなたの番」は、この答えだけで決める。
 * 次のときは、ファクトリーが動く待ちでも、人の出番に残す。
 * - 着手待ちのレビューが、開始日時を待つ。1年近く先のこともあり、その間 PR が隠れるため
 * - PR に、人が動かす衝突がある。ただし、人が頼んだ修正依頼がひとりでに始まるときは、人はもう頼み終えているので外す
 * CI の終わりだけを待つ PR は、待つものがない(`judgePullRequestWait`)ので、人の出番に残る。
 *
 * @param wait `judgePullRequestWait` の答え。
 * @param facts `reviewNumber` は、待ちを決めたレビューのタスクの番号。レビューがなければ null。
 *   `heldByConflict` は、人が動かす衝突があり、ひとりでに始まる人の修正依頼がないか。答えに要るときだけ呼ぶ。
 * @returns 待っているものとレビューの番号。人の出番なら null。
 */
export function factoryWaitOf(
  wait: PullRequestWait | null,
  facts: {
    readonly reviewNumber: number | null;
    readonly heldByConflict: () => boolean;
  },
): FactoryWait | null {
  if (wait === null || wait.actor === "person") return null;
  if (wait.cause === "scheduled" || facts.heldByConflict()) return null;
  const { reason } = wait;
  if (reason === "change_request_queued" || reason === "ci_repairing") {
    return { reason, reviewNumber: null };
  }
  // 人が解く依頼の待ちと、レビューのないレビューの待ちは起きない。型を絞るためだけに見る。
  return reason === "change_request_blocked" ||
    reason === "ci_failed" ||
    facts.reviewNumber === null
    ? null
    : { reason, reviewNumber: facts.reviewNumber };
}
