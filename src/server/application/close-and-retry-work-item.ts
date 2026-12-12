import type { Clock } from "@/server/application/ports/clock";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RetryWorkItem } from "@/server/application/retry-work-item";
import type { CloseReason } from "@/server/domain/run";

/**
 * 閉じてやり直せなかった理由。
 *
 * - `close_failed`: gh が終わりを返し、PR を閉じなかった。何も変えていない
 * - `close_unconfirmed`: gh が終わりを返さなかった。GitHub が閉じた後かもしれない。項目は変えていない
 * - `closed_not_finished`: PR は閉じたが、項目を中止にできなかった。項目は、次の PR の取り込みが追いつく
 */
type CloseAndRetryRefusal =
  | "not_found"
  | "not_closable"
  | "pr_changed"
  | "conflict"
  | "close_failed"
  | "close_unconfirmed"
  | "closed_not_finished"
  | "not_retryable";

type CloseAndRetryWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: CloseAndRetryRefusal };

export type CloseAndRetryWorkItem = (
  id: string,
  input: { readonly closeReason: CloseReason; readonly prNumber: number },
) => Promise<CloseAndRetryWorkItemResult>;

const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const NOT_CLOSABLE = { ok: false, reason: "not_closable" } as const;
const PR_CHANGED = { ok: false, reason: "pr_changed" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;
const CLOSE_FAILED = { ok: false, reason: "close_failed" } as const;
const CLOSE_UNCONFIRMED = { ok: false, reason: "close_unconfirmed" } as const;
const CLOSED_NOT_FINISHED = {
  ok: false,
  reason: "closed_not_finished",
} as const;
const NOT_RETRYABLE = { ok: false, reason: "not_retryable" } as const;

/**
 * 確認待ちの作業項目の PR を閉じ、最初からやり直すユースケースを作る。
 *
 * ファクトリーが PR を閉じる、ただ1つの場面である。人が選んだときだけ、このユースケースが動く。マージも、コメントも、ブランチの削除もしない。
 * 人が確かめた PR の番号を受け取り、PR を作った実行の番号と違えば、GitHub に触れずに `pr_changed` を返す。
 * 前のやり直しの後に、新しい実行が開いた PR(確かめていない PR)を、古い画面や繰り返した呼び出しが閉じないため。
 * 次の3つを、この順に行う。
 * 1. PR が開いていることを確かめ、`close` で閉じる。閉じられなければ、何も変えず `close_failed` を返す。
 *    gh が終わりを返さなかったとき(時間切れなど)は、GitHub が閉じた後かもしれないので、`close_unconfirmed` を返す。項目は変えない。
 * 2. 項目を中止にする。PR を閉じた人の操作なので、履歴の行は、同期の取り込みと同じ理由(`pr_closed`)で、人(`human`)が移したものとして残す。
 *    PR を作った実行に、閉じた理由を書く。並んでいる修正依頼を取り下げる。どれも1つのトランザクションで書く(`finish`)。
 * 3. 中止の項目に対する「やり直す」(`retry`)を行う。作業のフォルダの片付けと、待機中に戻すのは、そちらが行う。
 * 3 が失敗しても、項目は中止のまま、閉じた理由とともに残る。普通の「やり直す」で、続きを行える。この失敗は `not_retryable` で知らせる。
 * 1 と 2 の間にサーバーが止まったときは、PR は閉じていて、項目は確認待ちのまま残る。次の PR の取り込みが、閉じた PR として中止にする。閉じた理由は、画面で選べる。
 * 項目の種別は問わない。やり直し(`retry`)が、初期設定の項目も受けるため。
 * 状態の読みと、閉じるのと、それぞれの await に、項目の状態が動き得る。並んでいた修正依頼が自動で始まると、項目は確認待ちを離れる。
 * - PR を閉じる直前に、PR を作った実行が同じで、項目が確認待ちのままかを読み直す。違えば、閉じずに `conflict` を返す。修正の実行の下で、PR を閉じないため。
 * - 閉じた後にも、同じ読み直しをする。同じなら中止にする(`finish`)。
 * - 閉じた後に、項目が、同期の取り込みによって、この PR の終わり(`pr_closed`)で中止になっていたときは、人が選んだ閉じた理由を、その実行に書く。
 *   すでに理由があれば、上書きしない。そのあと、通常の流れと同じく、やり直す(3)。
 * - 閉じた後に、それ以外の形で項目が終わっていない(修正の実行が始まって進行中か一時停止、など)ときは、`closed_not_finished` を返す。
 *   PR は閉じている。項目は、次の PR の取り込みが追いつく。閉じた理由は、画面の「状況」タブで選べる。
 * 読み直しから書き込みまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 負けた側は、作業のフォルダも、ブランチも消さない。
 * 項目を中止にした後の await は、`retry` の中の worktree の片付けだけである。
 *
 * @param deps 作業項目と実行の保存先、PR の ports、やり直す関数、時刻の ports、失敗を記録する関数。
 *   `retry` は、`createRetryWorkItem` が作ったもの。重ねて書かず、そのまま使う。
 *   `onError` は、PR を閉じられなかった理由と、やり直しが投げた例外を記録する。
 * @returns 項目がなければ `not_found` を、確認待ちでないか PR を作った実行がなければ `not_closable` を、PR の番号が確かめたものと違えば `pr_changed` を、PR が開いていないか閉じる前に項目が動いていれば `conflict` を、PR を閉じられなければ `close_failed` か `close_unconfirmed` を、閉じた後に項目を終えられなければ `closed_not_finished` を、閉じた後にやり直せなければ `not_retryable` を、できたら成功を返す関数。
 */
export function createCloseAndRetryWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "findById" | "closedPullRequestRunIds" | "update"
  >;
  readonly pullRequests: Pick<PullRequestHost, "state" | "close">;
  readonly retry: RetryWorkItem;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): CloseAndRetryWorkItem {
  // 新しい順に並ぶので、項目ごとに最初の実行が、PR を作った実行である(修正依頼と同じ)。
  const originOf = (id: string) =>
    deps.runs.listInReview().find((run) => run.workItemId === id);

  // 中止にした後は、やり直せなくても、項目も閉じた理由も残す。人が、普通の「やり直す」で続ける。
  const retryAfterFinish = async (id: string) => {
    try {
      const retried = await deps.retry(id, "human");
      return retried.ok ? ({ ok: true } as const) : retried;
    } catch (error) {
      deps.onError(error);
      return NOT_RETRYABLE;
    }
  };

  return async (id, input) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return NOT_FOUND;
    if (item.status !== "in_review") return NOT_CLOSABLE;
    const origin = originOf(id);
    if (origin === undefined || origin.prNumber === null) return NOT_CLOSABLE;
    const { prNumber } = origin;
    if (prNumber !== input.prNumber) return PR_CHANGED;

    const state = (await deps.pullRequests.state(origin.repository, prNumber))
      ?.state;
    // 閉じ済みとマージ済みを、成功とみなさない。画面が読み直し、取り込みの普通の流れに任せる。
    if (state === "merged" || state === "closed") return CONFLICT;
    // 読めないときは、開いているか分からない。閉じずに、失敗として返す。
    if (state === undefined) return closeFailed(deps, id, prNumber, undefined);
    // 状態を読む間に、修正依頼が自動で始まったかもしれない。閉じる直前に読み直し、閉じずに断る。
    if (originOf(id)?.id !== origin.id) return CONFLICT;
    const closed = await deps.pullRequests.close({
      fullName: origin.repository,
      number: prNumber,
    });
    if (!closed.ok) {
      return closeFailed(deps, id, prNumber, closed.detail, closed.unconfirmed);
    }

    // ここから書き終えるまで、await を挟まない。閉じている間に、取り込みが先に終えたか、項目が動いたときは、中止にしない。
    if (originOf(id)?.id === origin.id) {
      const finished = deps.workItems.finish(id, "in_review", "canceled", {
        at: deps.clock.now(),
        actor: "human",
        reason: "pr_closed",
        runId: origin.id,
        run: { closeReason: input.closeReason },
        withdrawRequests: true,
      });
      if (finished) return retryAfterFinish(id);
    }
    // 取り込みが、閉じている間に、この PR の終わりとして項目を中止にしていれば、人が選んだ理由を足して、やり直しに進む。
    if (!canceledByPullRequestOf(deps, id, origin.id)) {
      return CLOSED_NOT_FINISHED;
    }
    // 理由が既にあれば、上書きしない。
    if (deps.runs.findById(origin.id)?.closeReason === null) {
      deps.runs.update(origin.id, { closeReason: input.closeReason });
    }
    return retryAfterFinish(id);
  };
}

// 項目が、`runId` の PR の終わり(`pr_closed`)で、中止になっているか。
function canceledByPullRequestOf(
  deps: {
    readonly workItems: Pick<WorkItemRepository, "findById">;
    readonly runs: Pick<RunRepository, "closedPullRequestRunIds">;
  },
  id: string,
  runId: string,
): boolean {
  return (
    deps.workItems.findById(id)?.status === "canceled" &&
    deps.runs.closedPullRequestRunIds(id).has(runId)
  );
}

// 閉じられなかったことを記録し、失敗を返す。`detail` が undefined なら、状態を読めなかった。
// `unconfirmed` が真なら、gh が終わりを返さなかったので、閉じたかどうか分からない。
function closeFailed(
  deps: { readonly onError: (error: unknown) => void },
  id: string,
  prNumber: number,
  detail: string | undefined,
  unconfirmed = false,
): typeof CLOSE_FAILED | typeof CLOSE_UNCONFIRMED {
  deps.onError(
    new Error(
      `Failed to close pull request #${prNumber} of item ${id}: ${detail ?? "its state could not be read"}`,
    ),
  );
  return unconfirmed ? CLOSE_UNCONFIRMED : CLOSE_FAILED;
}
