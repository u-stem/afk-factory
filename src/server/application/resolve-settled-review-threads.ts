import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { GithubReplies } from "@/server/application/ports/github-replies";
import type {
  ReviewThreadResolveStore,
  ReviewThreadResolveTarget,
} from "@/server/application/ports/review-thread-resolve-store";
import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import { canRetryResolve } from "@/server/domain/github-reply";
import { REVIEW_POST_WINDOW_MS } from "@/server/domain/review-post";

/**
 * 1回の回の値。GitHub に書いた数は、レビューの投稿の回のほかの段と、合わせて数える。
 * `onlyRequested` は、「レビューの投稿」が切れていて、人が頼んだレビューの後始末だけを流す回か。
 */
export type ResolveRound = {
  writes: number;
  readonly onlyRequested: boolean;
};

/**
 * 1回分の解決を流す関数。続け方を返す。
 *
 * - `go`: 回を続ける。解決できなかったことは、回を止めない
 * - `backoff`: 回数の上限に当たったので、回を終える
 * - `full`: 書く数の上限に達したので、残りは次の回に回す
 */
export type ResolveSettledReviewThreads = (
  round: ResolveRound,
) => Promise<"go" | "backoff" | "full">;

/**
 * 再レビューが片づいたと判断した、前のレビューの指摘のスレッドを、GitHub で解決するユースケースを作る。
 *
 * 前のレビューの指摘が、直った、質問が解けた、取り下げた、見送りに同意した、のどれかだと、再レビューが言ったとき(`settledPreviousFindings`)に、その指摘の行のコメントのスレッドを解決する。
 * 直っていない指摘と、見送りに同意しない指摘と、結果を書かなかった指摘は、開いたままにする。返信は書かない。
 * 解決するのは、次をすべて満たすスレッドだけである(`ReviewThreadResolveStore.listTargets`)。
 * - 再レビューを、GitHub に送った。下書きは、あなたが送ったと読み戻した後である。送る前には、何もしない
 * - スレッドの最初のコメントが、前のレビューが書いた、その指摘の行のコメントである。記録に結べない指摘は、飛ばす
 * - 再レビューを送ってから、`REVIEW_POST_WINDOW_MS` を過ぎていない
 * - 「PR のレビュー」が入っている。「レビューの投稿」が切れている間は、人が頼んだレビューだけを流す
 * 解決するかは、対象の PR が、自分の PR か、ほかの人の PR か、フォークの PR かによらない。決めるのは、再レビューを送ったか、だけである。
 * スレッドに、人の返信があっても、解決する。再レビューが、返信を読んで、判断したためである。返信を書いた後に、人が書いた返信は、また数える(`isReplyCandidate`)。
 * 返信したスレッドを解決する、修正の実行の解決(`createPostGithubReplies`)は、人の返信があれば解決しない。直したという、確かめていない主張だからである。ここは、確かめた結果である。
 * PR の先頭が、レビューの後に動いていても、解決する。判断は、レビューした版についてのもので、解決は、開き直せるためである。
 *
 * 対象は、毎回の回で、保存した記録から決め直す。サーバーを起こし直しても、続きから進む。
 * 解決済みのスレッドは、書かずに、そう記録する。スレッドが消えていれば(`gone`)、消えたと記録する。
 * 読み切れなかった PR のスレッドで、見つからないものは、次の回に回す。
 * 解決できなかったときは、解決の決まり(`canRetryResolve`)で、間を空けて、数回まで試し直す。回数の上限に当たったら、回を終える。
 * 結果が分からなかった(`unknown`)解決は、次の回に、スレッドが解決済みなら、ファクトリーが解決したと記録する。同じ解決を重ねても、何も変わらないためである。
 * 失敗は、レビューの投稿の結果も、回も、止めない。
 * ログには、固定の文と、PR の場所と、区分だけを書く。
 *
 * @param deps 設定、解決の記録の保存先、PR のコメントを読む ports、解決する ports、時刻と待ちの ports。
 *   `log` は、英語の1行を渡す。
 * @returns 1回分を流す関数。回の値(`ResolveRound`)を渡す。
 */
export function createResolveSettledReviewThreads(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: ReviewThreadResolveStore;
  readonly comments: Pick<GithubComments, "readPullRequest">;
  readonly replies: Pick<GithubReplies, "resolveThread">;
  readonly clock: Clock;
  /** 続けて書く2つの間の待ち。ミリ秒を渡す。 */
  readonly pause: (ms: number) => Promise<void>;
  readonly log: (message: string) => void;
}): ResolveSettledReviewThreads {
  // 1つの PR の、解決する対象を、すべて進める。`first` は、その PR の対象の1つ目。
  async function resolveOf(
    first: ReviewThreadResolveTarget,
    targets: readonly ReviewThreadResolveTarget[],
    round: ResolveRound,
  ): Promise<"go" | "backoff" | "full"> {
    const where = `${first.repository}#${first.number}`;
    const answer = await deps.comments.readPullRequest(
      first.repository,
      first.number,
    );
    if (!answer.ok) {
      deps.log(
        `Could not read the pull request ${where} to resolve the threads of the previous review (${answer.failure})`,
      );
      return answer.failure === "gh_rate_limited" ? "backoff" : "go";
    }
    const snapshot = answer.value;
    if (snapshot === null || snapshot.pullRequest.id !== first.pullRequestId) {
      for (const target of targets) {
        deps.store.skipResolve(
          target,
          "pull_request_unreadable",
          deps.clock.now(),
        );
      }
      return "go";
    }
    for (const target of targets) {
      // スレッドは、最初のコメントの ID で見つける。返信のコメントが同じ ID を持つことはないが、最初のコメントであることも確かめる。
      const thread =
        snapshot.comments.find(
          (comment) =>
            comment.kind === "review_comment" &&
            comment.id === target.commentNodeId &&
            comment.thread?.rootId === target.commentNodeId,
        )?.thread ?? undefined;
      if (thread === undefined) {
        // 読み切れていないときは、スレッドがないとは言えない。次の回に読み直す。
        if (!snapshot.truncated) {
          deps.store.completeResolve(target, "thread_gone", deps.clock.now());
        }
        continue;
      }
      if (thread.resolved) {
        // 結果が分からなかった解決の後に、スレッドが解決済みなら、その解決が届いたとみなして、ファクトリーが解決したと記録する。
        deps.store.completeResolve(
          target,
          target.resolve?.reason === "unknown_outcome"
            ? null
            : "already_resolved",
          deps.clock.now(),
        );
        continue;
      }
      // 待つ間に、設定が切れたかもしれない。
      if (!deps.settings.get().pullRequestReview) return "go";
      if (round.writes >= MAX_WRITES_PER_ROUND) return "full";
      if (round.writes > 0) await deps.pause(WRITE_PAUSE_MS);
      round.writes += 1;
      const resolved = await deps.replies.resolveThread({
        threadId: thread.id,
      });
      const at = deps.clock.now();
      if (resolved.ok) {
        deps.store.completeResolve(target, null, at);
        deps.log(`Resolved a thread of the previous review on ${where}`);
        continue;
      }
      if (resolved.outcome === "gone") {
        deps.store.completeResolve(target, "thread_gone", at);
        continue;
      }
      deps.store.failResolve(
        target,
        resolved.outcome === "unknown" ? "unknown_outcome" : resolved.outcome,
        at,
      );
      if (resolved.outcome === "rate_limited") {
        deps.log(
          `Stopped posting to GitHub for a while: a rate limit on resolving a thread of the previous review on ${where}`,
        );
        return "backoff";
      }
      deps.log(
        `Could not resolve a thread of the previous review on ${where}: ${resolved.outcome}`,
      );
    }
    return "go";
  }

  return async (round) => {
    if (!deps.settings.get().pullRequestReview) return "go";
    const now = deps.clock.now();
    const targets = deps.store
      .listTargets(now.getTime() - REVIEW_POST_WINDOW_MS, (reviewId) => {
        deps.log(
          `Left out the review ${reviewId} from resolving threads: a stored row is not valid`,
        );
      })
      // 「レビューの投稿」が切れている間は、人が頼んだレビューのものだけを流す。
      .filter(
        (target) =>
          (!round.onlyRequested || target.requested) &&
          (target.resolve === null || canRetryResolve(target.resolve, now)),
      );
    // PR ごとに、1回読んで、その PR の対象を進める。並びは、対象が出た順にする。
    const groups = new Map<
      string,
      { first: ReviewThreadResolveTarget; targets: ReviewThreadResolveTarget[] }
    >();
    for (const target of targets) {
      const group = groups.get(target.pullRequestId);
      if (group === undefined) {
        groups.set(target.pullRequestId, { first: target, targets: [target] });
      } else {
        group.targets.push(target);
      }
    }
    for (const { first, targets: group } of groups.values()) {
      // 1つの PR の例外で、ほかの PR の解決を止めない。例外の文は、ログに書かない。
      const next = await resolveOf(first, group, round).catch(
        (): "go" | "backoff" | "full" => {
          deps.log(
            `Failed to resolve the threads of the previous review on ${first.repository}#${first.number}; going on with the next pull request`,
          );
          return "go";
        },
      );
      if (next !== "go") return next;
    }
    return "go";
  };
}
