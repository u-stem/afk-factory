import {
  type ClosePullRequestInput,
  type CloseRefusal,
  createCloseWorkItemPullRequest,
} from "@/server/application/close-work-item-pull-request";
import type { FactoryHold } from "@/server/application/factory-hold";
import type { FinishReviewItemsOfPullRequest } from "@/server/application/finish-review-items-of-pull-request";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RetryWorkItem } from "@/server/application/retry-work-item";
import type { DecisionEntry } from "@/server/domain/decision-entry";

/**
 * 閉じてやり直せなかった理由。
 *
 * `not_retryable` 以外は、PR を閉じて中止にするまでの理由で、`CloseRefusal` にある。
 * `not_retryable` は、PR を閉じてタスクを中止にした後に、やり直せなかった。タスクは中止のまま残る。
 */
type CloseAndRetryRefusal = CloseRefusal | "not_retryable";

type CloseAndRetryWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: CloseAndRetryRefusal };

export type CloseAndRetryWorkItem = (
  id: string,
  input: ClosePullRequestInput,
) => Promise<CloseAndRetryWorkItemResult>;

const NOT_RETRYABLE = { ok: false, reason: "not_retryable" } as const;

/**
 * 確認待ちのタスクの PR を閉じ、最初からやり直すユースケースを作る。
 *
 * 次の2つを、この順に行う。
 * 1. PR を閉じ、タスクを中止にする(`createCloseWorkItemPullRequest`)。守る条件と、競合したときの扱いは、そちらにある。
 * 2. 中止のタスクに対する「やり直す」(`retry`)を行う。作業のフォルダの片付けと、着手待ちに戻すのは、そちらが行う。
 * 2 が失敗しても、タスクは中止のまま、閉じた理由とともに残る。普通の「やり直す」で、続きを行える。この失敗は `not_retryable` で知らせる。
 * タスクの種別は問わない。やり直し(`retry`)が、初期設定のタスクも受けるため。
 * タスクを中止にした後の await は、`retry` の中の worktree の片付けだけである。
 *
 * @param deps タスクと実行の保存先、PR の ports、やり直す関数、時刻の ports、失敗を記録する関数。
 *   `retry` は、`createRetryWorkItem` が作ったもの。重ねて書かず、そのまま使う。
 *   `onError` は、PR を閉じられなかった理由と、やり直しが投げた例外を記録する。
 * @returns 閉じて中止にするまでに断られれば、その理由を、閉じた後にやり直せなければ `not_retryable` を、できたら成功を返す関数。
 */
export function createCloseAndRetryWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "findById" | "closedPullRequestRunIds" | "update"
  >;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly pullRequests: Pick<PullRequestHost, "state" | "close">;
  /** 新しい作業の開始を止めているか。止めている間は、PR を閉じない(`createCloseWorkItemPullRequest`)。 */
  readonly hold: Pick<FactoryHold, "active">;
  readonly finishReviews: FinishReviewItemsOfPullRequest;
  readonly retry: RetryWorkItem;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): CloseAndRetryWorkItem {
  const closeWorkItemPullRequest = createCloseWorkItemPullRequest(deps);

  // 中止にした後は、やり直せなくても、タスクも閉じた理由も残す。人が、普通の「やり直す」で続ける。
  // MCP からのやり直しは、作業の流れを選び直させない(`retry-work-item.ts`)。閉じる操作を挟んでも、同じにする。
  const retryAfterFinish = async (id: string, entry: DecisionEntry) => {
    try {
      const retried = await deps.retry(id, entry === "mcp" ? "mcp" : "human");
      if (retried.ok) return { ok: true } as const;
      // 確認待ちのタスクは、サブタスクに分けた親でないので、この断りは来ない。来ても、やり直せなかったことにする。
      return retried.reason === "split_not_retryable"
        ? NOT_RETRYABLE
        : ({ ok: false, reason: retried.reason } as const);
    } catch (error) {
      deps.onError(error);
      return NOT_RETRYABLE;
    }
  };

  return async (id, input) => {
    const closed = await closeWorkItemPullRequest(id, input);
    return closed.ok ? retryAfterFinish(id, input.entry) : closed;
  };
}
