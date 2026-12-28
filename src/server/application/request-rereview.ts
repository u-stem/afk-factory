import { judgeRereviewPullRequest } from "@/server/application/judge-rereview-pull-request";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  FixRereviewStore,
  SkippedRereview,
} from "@/server/application/ports/fix-rereview-store";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  type FixRereviewRefusal,
  type FixRereviewWait,
  judgeSkippedRereview,
} from "@/server/domain/finding-fix-rereview";

/**
 * 「もう一度レビューする」を断った理由。どれも、何も変えていない。
 *
 * - `not_found`: タスクがない(削除したタスクを含む)
 * - `not_rereviewable`: 今は頼めない。再レビューを省いて完了にしたままのタスクでないか、PR の今のレビューでない
 * - `rereview_settings_off`: 「PR のレビュー」か「指摘の自動修正」が切れている
 * - `pull_request_not_open`: PR が閉じられたか、マージされたか、GitHub が返さない
 * - `head_moved`: PR の先頭が、修正の実行が push したコミットから、ファクトリーの衝突の解消のほかで動いた
 * - `pull_request_approved`: PR が承認済みである
 * - `auto_merge_enabled`: PR に自動マージが設定されている
 * - `label_missing`: レビューを頼んだラベルが、PR にない
 * - `label_not_yours`: ラベルを付けたのが、利用者でない
 * - `label_unverified`: ラベルを付けた人を、確かめられない
 * - `read_failed`: GitHub で PR を読めなかった
 */
type RequestRereviewRefusal =
  | "not_found"
  | "not_rereviewable"
  | "rereview_settings_off"
  | "pull_request_not_open"
  | "head_moved"
  | "pull_request_approved"
  | "auto_merge_enabled"
  | "label_missing"
  | "label_not_yours"
  | "label_unverified"
  | "read_failed";

type RequestRereviewResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: RequestRereviewRefusal };

export type RequestRereview = (id: string) => Promise<RequestRereviewResult>;

// 自動の再レビューと同じ確かめの答えごとの、断る理由。記録だけの確かめが先に見る答えは、今は頼めないとまとめる。
const REFUSALS: Readonly<
  Record<FixRereviewRefusal | FixRereviewWait, RequestRereviewRefusal>
> = {
  before_fix_rereview: "not_rereviewable",
  review_closed: "not_rereviewable",
  review_superseded: "not_rereviewable",
  origin_ended: "not_rereviewable",
  window_expired: "not_rereviewable",
  setting_off: "rereview_settings_off",
  wait: "rereview_settings_off",
  pull_request_unreadable: "pull_request_not_open",
  pull_request_closed: "pull_request_not_open",
  label_missing: "label_missing",
  label_not_yours: "label_not_yours",
  wait_label_unverified: "label_unverified",
  head_moved: "head_moved",
  approved: "pull_request_approved",
  auto_merge: "auto_merge_enabled",
  wait_state_unreadable: "read_failed",
};

/**
 * 省いて完了にした再レビューを、人が「もう一度レビューする」で頼むユースケースを作る。
 *
 * 始まる再レビューは、省かなかったときに自動で始まるもの(きっかけ `fix`)と同じである。同意の延ばし方と方式は、再レビューの準備が、同じ記録から決める。
 *
 * 次の順に確かめる。外れたら、何も書かずに理由を返す。
 * 1. タスクが、再レビューを省いて完了にしたままで、PR の今のレビューで、2つの設定が入っている(`judgeSkippedRereview`)
 * 2. GitHub で PR を読み直し、読む間に動いたかもしれないので、1 をもう一度確かめる。ここから書き込みまで、await を挟まない
 * 3. 読み直した PR が、自動の再レビューと同じ確かめを通る(`judgeRereviewPullRequest`)
 * 重ねて頼んでも、始まるのは1回だけである。先の頼みがタスクを着手待ちに戻すので、後の頼みは 2 で断られる。
 *
 * @param deps 設定、再レビューの判断の保存先、タスク、実行、プロダクト、GitHub から PR を読む ports、PR の状態を読む ports、時刻。`onMayStart` は、始めた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。
 * @returns タスクの ID を受けて、再レビューを始めたら成功を、始めなければ理由を返す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createRequestRereview(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: Pick<FixRereviewStore, "findSkipped" | "restart">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listConflictResolutions">;
  readonly products: Pick<ProductRepository, "listIntakeProducts">;
  readonly github: Pick<GithubReviewPullRequests, "readPullRequest">;
  readonly pullRequests: Pick<PullRequestHost, "state">;
  readonly clock: Clock;
  readonly onMayStart: () => void;
  readonly log: (message: string) => void;
}): RequestRereview {
  // 記録だけの確かめ。頼めれば候補を、頼めなければ理由を返す。
  function check(id: string): SkippedRereview | RequestRereviewRefusal {
    if (deps.workItems.findById(id) === undefined) return "not_found";
    const skipped = deps.store.findSkipped(id);
    if (skipped === undefined) return "not_rereviewable";
    const refused = judgeSkippedRereview({
      settings: deps.settings.get(),
      currentReview: skipped.currentReview,
    });
    if (refused === null) return skipped;
    return refused === "settings_off"
      ? "rereview_settings_off"
      : "not_rereviewable";
  }

  return async (id) => {
    const first = check(id);
    if (typeof first === "string") return { ok: false, reason: first };
    const judged = await judgeRereviewPullRequest(deps, first);

    // ここから書き込みまで、await を挟まない。
    // 記録の理由を先に返す。待つ間に消えたタスクは、プロダクトを引けず、ラベルがないと答えてしまうためである。
    const fresh = check(id);
    if (typeof fresh === "string") return { ok: false, reason: fresh };
    if (judged.kind !== "judged") {
      return {
        ok: false,
        reason:
          judged.kind === "review_off"
            ? "rereview_settings_off"
            : "read_failed",
      };
    }
    if (judged.answer !== null) {
      return { ok: false, reason: REFUSALS[judged.answer] };
    }
    const result = deps.store.restart({
      reviewRunId: fresh.reviewRunId,
      fixRunId: fresh.fixRun.id,
      reviewItemId: fresh.reviewItemId,
      pullRequestId: fresh.pullRequest.id,
      at: deps.clock.now(),
    });
    if (result !== "started") return { ok: false, reason: "not_rereviewable" };
    const { repository, number } = fresh.pullRequest;
    deps.log(
      `Started a re-review of the pull request ${repository}#${number} that a person asked for after it was skipped`,
    );
    deps.onMayStart();
    return { ok: true };
  };
}
