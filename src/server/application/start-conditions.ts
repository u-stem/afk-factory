import { usageLimitEndsMs } from "@/server/application/paused-runs";
import type {
  FactoryStatus,
  LoginStatus,
} from "@/server/application/ports/factory-status";
import type { Run } from "@/server/application/ports/run-repository";
import {
  type ChangeRequestEntryKind,
  someEntryAnswers,
} from "@/server/domain/change-request";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { activeUsageLimitEndMs } from "@/server/domain/usage-limit";
import { blockingUsageWindow } from "@/server/domain/usage-window";

type RecordedRateLimit = ReturnType<FactoryStatus["lastRateLimit"]>;

/**
 * エージェントを動かすことを控える、利用の理由を決める。
 *
 * 再開は、新しい作業ではなく、進めていた作業の続きなので、使用率では控えない。
 * 修正依頼も、人が自分で頼んだ作業(`human`)なので、使用率では控えない。
 * 利用の上限は、最後の知らせと、利用の上限で一時停止した実行の両方から見る。起こし直してメモリの知らせが消えても、解除まで控えるため。
 * 始めても、同じ上限ですぐ止まるため、人の作業も控える。
 *
 * @param input `rateLimit` は最後に記録した利用の上限の知らせ。`paused` は生きている一時停止の実行。
 *   `human` は、人が頼んだ作業か。`now` は今の時刻。
 * @returns 控える理由。控えなければ undefined。
 */
export function usageIdle(input: {
  readonly rateLimit: RecordedRateLimit;
  readonly settings: FactorySettings;
  readonly paused: readonly Run[];
  readonly human: boolean;
  readonly now: Date;
}): "usage_limited" | "usage_threshold" | undefined {
  const { rateLimit, settings, paused, human, now } = input;
  if (
    activeUsageLimitEndMs(
      usageLimitEndsMs(rateLimit, paused),
      now.getTime(),
    ) !== null
  ) {
    return "usage_limited";
  }
  const windows = rateLimit?.info.windows ?? [];
  if (!human && blockingUsageWindow(windows, settings, now) !== undefined) {
    return "usage_threshold";
  }
  return undefined;
}

/**
 * 人が頼んでいない作業(GitHub のコメントだけの依頼と、ファクトリーが並べた衝突の解消の依頼と、ファクトリーのレビューの指摘の依頼)を、今、始められるかを決める。
 *
 * 着手の確かめと、人の出番の判断(`pull_request_conflicting`)が、この1つの決めを使う。
 * 自動進行が切れているか、使用率が新しく着手しない値以上か、利用の上限に達している間は、始められない。
 *
 * @param input `rateLimit` は最後に記録した利用の上限の知らせ。`paused` は生きている一時停止の実行。`now` は今の時刻。
 * @returns 始められない理由。始められれば undefined。
 */
export function automatedWorkIdle(input: {
  readonly rateLimit: RecordedRateLimit;
  readonly settings: FactorySettings;
  readonly paused: readonly Run[];
  readonly now: Date;
}): "auto_run_off" | "usage_limited" | "usage_threshold" | undefined {
  if (!input.settings.autoRun) return "auto_run_off";
  return usageIdle({ ...input, human: false });
}

/**
 * 作業項目を始めない、ファクトリーの中の理由を、ログインを読む前に決める。
 *
 * 人が頼んだ作業は、自動進行が切れていても進める。「再開」を押された実行は、利用者が続けると決めたため。
 * 枠が使われている間は、人が頼んだ作業も、次の作業も始めない。
 *
 * @param input `autoRun` は自動進行が入っているか。`humanWork` は人が頼んだ作業があるか。`slotTaken` は実行の枠が使われているか。
 * @returns 始めない理由。控えなければ undefined。
 */
export function factoryGateIdle(input: {
  readonly autoRun: boolean;
  readonly humanWork: boolean;
  readonly slotTaken: boolean;
}): "auto_run_off" | "busy" | undefined {
  if (!input.autoRun && !input.humanWork) return "auto_run_off";
  if (input.slotTaken) return "busy";
  return undefined;
}

/**
 * 何かが動いている間に、ファクトリーが出す、着手しない理由を決める。
 *
 * 枠が全部使われているときの答え(`factoryGateIdle`)と同じである。自動進行の理由が先で、なければ `busy` である。
 * ただし、自動の更新を予約できるために控えているときは、`busy` ではなく `update_pending` にする。
 * 枠が埋まっているだけのときと見分けて、着手待ちの項目が始まらない理由を、人が読み取れるようにするため。
 * 着手できる作業がないときは、`busy` のままにする。待つものがないのに控えていると出すと、何かが止められていると読めるため。
 * 枠が空いていて、同時に進める実行が2つ以上でも、動いている間は、この理由だけを出す。
 * 前の回の別の理由(使用率、確認待ちの上限など)が、実行の途中に画面へ出ないようにするため。
 *
 * @param input `autoRun` は自動進行が入っているか。`humanWork` は人が頼んだ作業があるか。
 *   `updatePending` は、自動の更新を予約できるので、新しい作業を始めないか(`canReserveAutomatic`)。
 *   `workWaiting` は、始められる作業(着手待ちの項目か、人が頼んだ作業)があるか。
 * @returns 着手しない理由。
 */
export function idleWhileRunning(input: {
  readonly autoRun: boolean;
  readonly humanWork: boolean;
  readonly updatePending: boolean;
  readonly workWaiting: boolean;
}): "auto_run_off" | "busy" | "update_pending" {
  if (!input.autoRun && !input.humanWork) return "auto_run_off";
  return input.updatePending && input.workWaiting ? "update_pending" : "busy";
}

/**
 * エージェントのログインの状態から、作業項目を始めない理由を決める。
 *
 * @param input `login` は読んだログインの状態。読めなかったときは undefined。`now` は今の時刻。
 * @returns 始めない理由。ログインしていて、期限が切れていなければ undefined。
 */
export function loginIdle(input: {
  readonly login: LoginStatus | undefined;
  readonly now: Date;
}): "not_logged_in" | "login_expired" | undefined {
  const { login, now } = input;
  // 読めないログインでは着手できないので、ログインしていないときと同じに扱う。
  if (login === undefined || !login.loggedIn) return "not_logged_in";
  if (login.expiresAt !== null && login.expiresAt.getTime() <= now.getTime()) {
    return "login_expired";
  }
  return undefined;
}

/** 利用の理由。 */
type UsageReason = NonNullable<ReturnType<typeof usageIdle>>;

/** 人が頼んだ作業を始めるかの決め。`automatic` は、人が頼んだ作業がないので、着手待ちの項目の決めに進む。 */
export type HumanWorkRoute =
  | { readonly route: "human_work" }
  | { readonly route: "idle"; readonly reason: UsageReason }
  | { readonly route: "automatic" };

/**
 * 人が頼んだ作業を始めるか、利用の理由で控えるか、着手待ちの項目の決めに進むかを決める。
 *
 * 人が頼んだ作業(`humanWork`)と、自動で始められる修正依頼(`automatedRevisionWaiting`)は、PR の確認待ちの上限を数えずに、先に始める。
 * 利用の理由があれば、始めずにその理由を返す。
 *
 * @param input `humanWork` は人が頼んだ作業があるか。`automatedRevisionWaiting` は、人が頼んでいない修正依頼が、今始められるか。`usage` は `usageIdle` の答え。
 * @returns 人の作業を始める決めか、利用の理由で控える決めか、着手待ちの項目へ進む決め。
 */
export function humanWorkRoute(input: {
  readonly humanWork: boolean;
  readonly automatedRevisionWaiting: boolean;
  readonly usage: ReturnType<typeof usageIdle>;
}): HumanWorkRoute {
  if (!input.humanWork && !input.automatedRevisionWaiting) {
    return { route: "automatic" };
  }
  return input.usage === undefined
    ? { route: "human_work" }
    : { route: "idle", reason: input.usage };
}

/** 着手待ちの項目を始めるかの決め。`candidates` の `backlogFull` は、PR の確認待ちが上限に達しているか。 */
export type AutomaticRoute =
  | { readonly route: "idle"; readonly reason: UsageReason | "review_backlog" }
  | { readonly route: "candidates"; readonly backlogFull: boolean };

/**
 * 着手待ちの項目を始めるか、PR の確認待ちの上限と利用の理由で控えるかを決める。
 *
 * 人の確認を待つものは、PR、答えを待っている入力待ちの止まり、承認を待つ要件か設計の門の3つで、合わせて上限に数える。
 * 調査とレビューは PR を作らないので、上限に達していても、着手するものがあれば先へ進む。そのときは、候補をそれだけに絞る(`backlogFull`)。
 *
 * @param input `openPullRequests`、`unansweredInputs`、`gateReviews` は、人の確認を待つ数。`reviewBacklogLimit` はその上限。`usage` は `usageIdle` の答え。
 *   `resultFlowToStart` は、着手する調査かレビューがあるかを返す関数。全件を読むので、上限に達したときだけ呼ぶ。
 * @returns 控える理由(上限が先)か、候補に進む決め。
 */
export function automaticStartRoute(input: {
  readonly openPullRequests: number;
  readonly unansweredInputs: number;
  readonly gateReviews: number;
  readonly reviewBacklogLimit: number;
  readonly resultFlowToStart: () => boolean;
  readonly usage: ReturnType<typeof usageIdle>;
}): AutomaticRoute {
  const backlogFull =
    input.openPullRequests + input.unansweredInputs + input.gateReviews >=
    input.reviewBacklogLimit;
  if (backlogFull && !input.resultFlowToStart()) {
    return { route: "idle", reason: "review_backlog" };
  }
  if (input.usage !== undefined) return { route: "idle", reason: input.usage };
  return { route: "candidates", backlogFull };
}

/**
 * 並んでいる修正依頼が、今の状態で始まるかを答える。
 *
 * 項目にリポジトリを使ってはいけない印があれば、どの依頼も始まらない。着手の確かめが、依頼の種類より先に断るため。
 * 印がなければ、自動進行にも使用率にもよらず始まる中身(`startsWithoutAutoRun`)を持つ依頼は、そのとおりに始まる。
 * 利用の上限が解けるのを待つ間も、人が頼んだ作業なので、始まるものとして数える。
 * 持たない依頼(GitHub のコメントだけの依頼と、ファクトリーが並べた依頼と、レビューの指摘の依頼)は、人が頼んでいない作業を始められる(`automatedWorkIdle`)ときだけ始まる。
 * 人の出番(`pull_request_conflicting`)と、詳細の衝突の知らせが、同じ答えを使う。レビューの指摘の扱いを待つ間(`ReviewResolutionHold`)は、ここでは見ない。詳細だけが、足して見る。
 *
 * @param input `entries` は依頼の中身。`automatedIdle` は `automatedWorkIdle` の答え。`accessBlocked` は、項目にリポジトリを使ってはいけない印があるか。
 */
export function queuedRequestWillStart(input: {
  readonly entries: readonly { readonly kind: ChangeRequestEntryKind }[];
  readonly automatedIdle: ReturnType<typeof automatedWorkIdle>;
  readonly accessBlocked: boolean;
}): boolean {
  // リポジトリを使ってはいけない項目は、人が頼んだ依頼も始まらない。着手の確かめが、先に断る。
  if (input.accessBlocked) return false;
  if (someEntryAnswers("startsWithoutAutoRun", input.entries)) return true;
  return input.automatedIdle === undefined;
}
