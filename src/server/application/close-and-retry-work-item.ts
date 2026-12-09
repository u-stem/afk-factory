import type { Clock } from "@/server/application/ports/clock";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RetryWorkItem } from "@/server/application/retry-work-item";
import type { CloseReason } from "@/server/domain/run";

/** 閉じてやり直せなかった理由。 */
export type CloseAndRetryRefusal =
  "not_found" | "not_closable" | "conflict" | "close_failed" | "not_retryable";

type CloseAndRetryWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: CloseAndRetryRefusal };

export type CloseAndRetryWorkItem = (
  id: string,
  input: { readonly closeReason: CloseReason },
) => Promise<CloseAndRetryWorkItemResult>;

const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const NOT_CLOSABLE = { ok: false, reason: "not_closable" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;
const CLOSE_FAILED = { ok: false, reason: "close_failed" } as const;
const NOT_RETRYABLE = { ok: false, reason: "not_retryable" } as const;

/**
 * 確認待ちの作業項目の PR を閉じ、最初からやり直すユースケースを作る。
 *
 * ファクトリーが PR を閉じる、ただ1つの場面である。人が選んだときだけ、このユースケースが動く。マージも、コメントも、ブランチの削除もしない。
 * 次の3つを、この順に行う。
 * 1. PR が開いていることを確かめ、`close` で閉じる。閉じられなければ、何も変えず `close_failed` を返す。
 * 2. 項目を中止にする。PR を閉じた人の操作なので、履歴の行は、同期の取り込みと同じ理由(`pr_closed`)で、人(`human`)が移したものとして残す。
 *    PR を作った実行に、閉じた理由を書く。並んでいる修正依頼を取り下げる。どれも1つのトランザクションで書く(`finish`)。
 * 3. 中止の項目に対する「やり直す」(`retry`)を行う。作業のフォルダの片付けと、待機中に戻すのは、そちらが行う。
 * 3 が失敗しても、項目は中止のまま、閉じた理由とともに残る。普通の「やり直す」で、続きを行える。この失敗は `not_retryable` で知らせる。
 * 1 と 2 の間にサーバーが止まったときは、PR は閉じていて、項目は確認待ちのまま残る。次の PR の取り込みが、閉じた PR として中止にする。閉じた理由は、画面で選べる。
 * 項目の種別は問わない。やり直し(`retry`)が、初期設定の項目も受けるため。
 * 同期の取り込みと、同じ項目を同時に終えようとしても、状態を移せるのは片方だけである(`finish` が、確認待ちのときだけ書く)。
 * 負けた側は、作業のフォルダも、ブランチも消さない。このユースケースが負けたときは、`conflict` を返し、やり直さない。
 * 閉じている間の await に、項目の状態が動き得るので、閉じた後に PR を作った実行を読み直し、同じ実行のときだけ中止にする。
 * 項目を中止にした後の await は、`retry` の中の worktree の片付けだけである。
 *
 * @param deps 作業項目と実行の保存先、PR の ports、やり直す関数、時刻の ports、失敗を記録する関数。
 *   `retry` は、`createRetryWorkItem` が作ったもの。重ねて書かず、そのまま使う。
 *   `onError` は、PR を閉じられなかった理由と、やり直しが投げた例外を記録する。
 * @returns 項目がなければ `not_found` を、確認待ちでないか PR を作った実行がなければ `not_closable` を、PR が開いていないか項目が動いていれば `conflict` を、PR を閉じられなければ `close_failed` を、閉じた後にやり直せなければ `not_retryable` を、できたら成功を返す関数。
 */
export function createCloseAndRetryWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<RunRepository, "listInReview">;
  readonly pullRequests: Pick<PullRequestHost, "state" | "close">;
  readonly retry: RetryWorkItem;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): CloseAndRetryWorkItem {
  // 新しい順に並ぶので、項目ごとに最初の実行が、PR を作った実行である(修正依頼と同じ)。
  const originOf = (id: string) =>
    deps.runs.listInReview().find((run) => run.workItemId === id);

  return async (id, input) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return NOT_FOUND;
    if (item.status !== "in_review") return NOT_CLOSABLE;
    const origin = originOf(id);
    if (origin === undefined || origin.prNumber === null) return NOT_CLOSABLE;
    const { prNumber } = origin;

    const state = await deps.pullRequests.state(origin.repository, prNumber);
    // 閉じ済みとマージ済みを、成功とみなさない。画面が読み直し、取り込みの普通の流れに任せる。
    if (state === "merged" || state === "closed") return CONFLICT;
    // 読めないときは、開いているか分からない。閉じずに、失敗として返す。
    if (state === undefined) return closeFailed(deps, id, prNumber, undefined);
    const closed = await deps.pullRequests.close({
      fullName: origin.repository,
      number: prNumber,
    });
    if (!closed.ok) return closeFailed(deps, id, prNumber, closed.detail);

    // ここから中止にするまで、await を挟まない。閉じている間に、取り込みが先に終えたか、項目が動いたときは、書かない。
    if (originOf(id)?.id !== origin.id) return CONFLICT;
    const finished = deps.workItems.finish(id, "in_review", "canceled", {
      at: deps.clock.now(),
      actor: "human",
      reason: "pr_closed",
      runId: origin.id,
      run: { closeReason: input.closeReason },
      withdrawRequests: true,
    });
    if (!finished) return CONFLICT;

    // 中止にした後は、やり直せなくても、項目も閉じた理由も残す。人が、普通の「やり直す」で続ける。
    try {
      const retried = await deps.retry(id);
      return retried.ok ? { ok: true } : retried;
    } catch (error) {
      deps.onError(error);
      return NOT_RETRYABLE;
    }
  };
}

// 閉じられなかったことを記録し、失敗を返す。`detail` が undefined なら、状態を読めなかった。
function closeFailed(
  deps: { readonly onError: (error: unknown) => void },
  id: string,
  prNumber: number,
  detail: string | undefined,
): typeof CLOSE_FAILED {
  deps.onError(
    new Error(
      `Failed to close pull request #${prNumber} of item ${id}: ${detail ?? "its state could not be read"}`,
    ),
  );
  return CLOSE_FAILED;
}
