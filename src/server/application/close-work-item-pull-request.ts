import type { FactoryHold } from "@/server/application/factory-hold";
import type { FinishReviewItemsOfPullRequest } from "@/server/application/finish-review-items-of-pull-request";
import { CountedFailure } from "@/server/application/loggable-error";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type {
  InReviewRun,
  RunChanges,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { someEntryAnswers } from "@/server/domain/change-request";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { CloseReason } from "@/server/domain/run";

/**
 * PR を閉じてタスクを中止にできなかった理由。
 *
 * - `close_failed`: gh が終わりを返し、PR を閉じなかった。何も変えていない
 * - `close_unconfirmed`: gh が終わりを返さなかった。GitHub が閉じた後かもしれない。タスクは変えていない
 * - `closed_not_finished`: PR は閉じたが、タスクを中止にできなかった。タスクは、次の PR の取り込みが追いつく
 * - `factory_held`: 新しい作業の開始を止めている(更新の準備)。GitHub に書く操作なので、何も変えず、PR も閉じない
 * - `change_request_waiting`: MCP の入口からの操作で、人か GitHub の依頼が並んでいる。閉じると取り下げるので、何も変えず、PR も閉じない
 * - `pull_request_approved`、`auto_merge_enabled`: MCP の入口からの操作で、PR が承認されているか、自動マージが入っている。マージすると決めたものなので、何も変えず、PR も閉じない
 */
export type CloseRefusal =
  | "not_found"
  | "not_closable"
  | "pr_changed"
  | "conflict"
  | "close_failed"
  | "close_unconfirmed"
  | "closed_not_finished"
  | "factory_held"
  | "change_request_waiting"
  | "pull_request_approved"
  | "auto_merge_enabled";

type CloseWorkItemPullRequestResult =
  | {
      readonly ok: true;
      readonly origin: InReviewRun;
      /**
       * タスクを中止にしたのが、このユースケース自身か。
       *
       * 偽なら、PR の取り込みが先に中止にした。取り込みが、作業のフォルダの片付けも行う。
       */
      readonly finishedByThis: boolean;
    }
  | { readonly ok: false; readonly reason: CloseRefusal };

/** PR を閉じるときに受ける値。 */
export type ClosePullRequestInput = {
  readonly closeReason: CloseReason;
  /** 呼んだ側が確かめた PR の番号。 */
  readonly prNumber: number;
  /** 閉じると決めた入口。PR を作った実行に残す。 */
  readonly entry: DecisionEntry;
};

export type CloseWorkItemPullRequest = (
  id: string,
  input: ClosePullRequestInput,
) => Promise<CloseWorkItemPullRequestResult>;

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
const FACTORY_HELD = { ok: false, reason: "factory_held" } as const;
const REQUEST_WAITING = {
  ok: false,
  reason: "change_request_waiting",
} as const;
const APPROVED = { ok: false, reason: "pull_request_approved" } as const;
const AUTO_MERGE = { ok: false, reason: "auto_merge_enabled" } as const;

type CloseDeps = {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "findById" | "closedPullRequestRunIds" | "update"
  >;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly pullRequests: Pick<PullRequestHost, "state" | "close">;
  /** 新しい作業の開始を止めているか。止めている間は、PR を閉じない。 */
  readonly hold: Pick<FactoryHold, "active">;
  /** タスクを中止にした直後に、閉じた PR のレビューのタスクを終わらせる。 */
  readonly finishReviews: FinishReviewItemsOfPullRequest;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
};

/**
 * 確認待ちのタスクの PR を閉じ、タスクを中止にするユースケースを作る。
 *
 * 「中止」(`createCloseAndCancelWorkItem`)と「やり直す」(`createCloseAndRetryWorkItem`)が、どちらも使う。
 * ファクトリーが PR を閉じる、この2つの場面の、共通の前半である。人か、任せたエージェントが選んだときだけ動く。マージも、コメントも、ブランチの削除もしない。
 * 呼んだ側が確かめた PR の番号を受け取り、PR を作った実行の番号と違えば、GitHub に触れずに `pr_changed` を返す。
 * 前のやり直しの後に、新しい実行が開いた PR(確かめていない PR)を、古い画面や繰り返した呼び出しが閉じないため。
 * 次の2つを、この順に行う。
 * 1. PR が開いていることを確かめ、`close` で閉じる。閉じられなければ、何も変えず `close_failed` を返す。
 *    gh が終わりを返さなかったとき(時間切れなど)は、GitHub が閉じた後かもしれないので、`close_unconfirmed` を返す。タスクは変えない。
 * 2. タスクを中止にする。PR を閉じると決めた操作なので、履歴の行は、同期の取り込みと同じ理由(`pr_closed`)で、人(`human`)が移したものとして残す。任せたエージェントの操作も同じで、どちらかは、実行の閉じた入口が持つ。
 *    PR を作った実行に、閉じた理由と、閉じた入口を書く。並んでいる修正依頼を取り下げる。どれも1つのトランザクションで書く(`finish`)。
 * 1 と 2 の間にサーバーが止まったときは、PR は閉じていて、タスクは確認待ちのまま残る。次の PR の取り込みが、閉じた PR として中止にする。閉じた理由は、画面で選べる。
 * タスクを中止にしたら、閉じた PR のレビューのタスクも、その場で終わらせる(`createFinishReviewItemsOfPullRequest`)。5分ごとのレビューの見張りを待たないため。
 * 「やり直す」でも同じである。閉じた PR のレビューのタスクは終わり、やり直しで作る新しい PR とは結ばない。
 * MCP の入口(`entry` が `mcp`)からは、人か GitHub の依頼が並んでいる間は、閉じずに `change_request_waiting` を返す(`keepsPullRequestOpen`)。
 * 閉じると、並んでいる依頼を取り下げるためである。確かめは、始めるときと、閉じる直前の2回行う。閉じている間に来た依頼は、取り下げる。
 * MCP の入口からは、承認された PR は `pull_request_approved` を、自動マージの入った PR は `auto_merge_enabled` を返して、閉じない。どちらかを読めなければ `close_failed` を返す。
 * 読むのは、PR が開いているかを確かめる読みと同じで、足さない。
 * 新しい作業の開始を止めている間(`hold`)は、何も読まず、何も変えず、PR も閉じずに `factory_held` を返す。
 * PR を閉じるのは、GitHub への書き込みだからである。更新の前の確かめが、書き込みの途中を見落とさないよう、閉じる直前にも確かめる。
 * タスクの種別は問わない。
 * 状態の読みと、閉じるのと、それぞれの await に、タスクの状態が動き得る。並んでいた修正依頼が自動で始まると、タスクは確認待ちを離れる。
 * - PR を閉じる直前に、PR を作った実行が同じで、タスクが確認待ちのままかを読み直す。違えば、閉じずに `conflict` を返す。修正の実行の下で、PR を閉じないため。
 * - 閉じた後にも、同じ読み直しをする。同じなら中止にする(`finish`)。
 * - 閉じた後に、タスクが、同期の取り込みによって、この PR の終わり(`pr_closed`)で中止になっていたときは、渡された閉じた理由を、その実行に書く。
 *   すでに理由か入口があれば、上書きしない。そのあと、通常の流れと同じく、成功を返す。
 * - 閉じた後に、それ以外の形でタスクが終わっていない(修正の実行が始まって進行中か一時停止、など)ときは、`closed_not_finished` を返す。
 *   PR は閉じている。タスクは、次の PR の取り込みが追いつく。閉じた理由は、画面の「状況」タブで選べる。閉じた入口だけは、ここで書く。
 * 読み直しから書き込みまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 負けた側は、作業のフォルダも、ブランチも消さない。
 * 作業のフォルダの片付けは、呼んだ側が行う。ただし、取り込みが先に中止にしたとき(`finishedByThis` が偽)は、取り込みが片付けるので、行わない。
 *
 * @param deps タスクと実行と修正依頼の保存先、PR の ports、時刻の ports、失敗を記録する関数。
 *   `onError` は、PR を閉じられなかった理由を記録する。
 * @returns 新しい作業の開始を止めていれば `factory_held` を、タスクがなければ `not_found` を、確認待ちでないか PR を作った実行がなければ `not_closable` を、PR の番号が確かめたものと違えば `pr_changed` を、MCP からで、落としてはいけない依頼が並んでいれば `change_request_waiting` を、MCP からで、承認されているか自動マージが入っていれば `pull_request_approved` か `auto_merge_enabled` を、PR が開いていないか閉じる前にタスクが動いていれば `conflict` を、PR を閉じられなければ `close_failed` か `close_unconfirmed` を、閉じた後にタスクを終えられなければ `closed_not_finished` を返す関数。
 *   タスクが中止になれば、PR を作った実行と、中止にしたのが自分かを、成功とともに返す。
 */
export function createCloseWorkItemPullRequest(
  deps: CloseDeps,
): CloseWorkItemPullRequest {
  // 新しい順に並ぶので、タスクごとに最初の実行が、PR を作った実行である(修正依頼と同じ)。
  const originOf = (id: string) =>
    deps.runs.listInReview().find((run) => run.workItemId === id);

  return async (id, input) => {
    const judged = judgeTarget(deps, originOf(id), id, input);
    if (!judged.ok) return judged;
    const { origin, prNumber } = judged;

    const status = await deps.pullRequests.state(origin.repository, prNumber);
    // 読めないときは、開いているか分からない。閉じずに、失敗として返す。
    if (status === undefined) return closeFailed(deps, id, prNumber, undefined);
    // 閉じ済みとマージ済みを、成功とみなさない。画面が読み直し、取り込みの普通の流れに任せる。
    if (status.state !== "open") return CONFLICT;
    // 状態を読む間に、修正依頼が自動で始まったかもしれない。閉じる直前に読み直し、閉じずに断る。
    if (originOf(id)?.id !== origin.id) return CONFLICT;
    // 状態を読む間に、止める頼みが来たかもしれない。書き込みの直前にも確かめる。
    if (deps.hold.active()) return FACTORY_HELD;
    // 状態を読む間に、依頼が来たかもしれない。
    const refused =
      droppedRequestRefusal(deps, id, input.entry) ??
      mergeChoiceRefusal(deps, id, prNumber, status, input.entry);
    if (refused !== undefined) return refused;
    const closed = await deps.pullRequests.close({
      fullName: origin.repository,
      number: prNumber,
    });
    if (!closed.ok) {
      return closeFailed(deps, id, prNumber, closed.detail, closed.unconfirmed);
    }

    // ここから書き終えるまで、await を挟まない。閉じている間に、取り込みが先に終えたか、タスクが動いたときは、中止にしない。
    const finished =
      originOf(id)?.id === origin.id && finishAsClosed(deps, origin, input);
    return finished
      ? { ok: true, origin, finishedByThis: true }
      : leaveToSync(deps, origin, input);
  };
}

// 閉じる前の、記録だけで決める確かめ。閉じてよければ、PR を作った実行と、その PR の番号を返す。
function judgeTarget(
  deps: Pick<CloseDeps, "workItems" | "changeRequests" | "hold">,
  origin: InReviewRun | undefined,
  id: string,
  input: ClosePullRequestInput,
):
  | {
      readonly ok: true;
      readonly origin: InReviewRun;
      readonly prNumber: number;
    }
  | { readonly ok: false; readonly reason: CloseRefusal } {
  if (deps.hold.active()) return FACTORY_HELD;
  const item = deps.workItems.findById(id);
  if (item === undefined) return NOT_FOUND;
  if (item.status !== "in_review") return NOT_CLOSABLE;
  if (origin === undefined || origin.prNumber === null) return NOT_CLOSABLE;
  if (origin.prNumber !== input.prNumber) return PR_CHANGED;
  return (
    droppedRequestRefusal(deps, id, input.entry) ?? {
      ok: true,
      origin,
      prNumber: origin.prNumber,
    }
  );
}

// PR を閉じると、並んでいる依頼は取り下げる。任せたエージェントには、人か GitHub が頼んだものを落とさせない。
// 画面と端末とデバイスからは、人が選ぶので、断らない。
function droppedRequestRefusal(
  deps: Pick<CloseDeps, "changeRequests">,
  id: string,
  entry: DecisionEntry,
): typeof REQUEST_WAITING | undefined {
  if (entry !== "mcp") return undefined;
  const queued = deps.changeRequests.findQueued(id);
  return someEntryAnswers("keepsPullRequestOpen", queued?.entries ?? [])
    ? REQUEST_WAITING
    : undefined;
}

// 承認された PR と、自動マージを入れた PR は、任せたエージェントには閉じさせない。マージすると決めたものを、取り消さないため。
// どちらかを読めなかったときは、状態を読めなかったときと同じく、閉じない。
// 画面と端末とデバイスからは、人が選ぶので、断らない。
function mergeChoiceRefusal(
  deps: Pick<CloseDeps, "onError">,
  id: string,
  prNumber: number,
  { approved, autoMerge }: Extract<PullRequestStatus, { state: "open" }>,
  entry: DecisionEntry,
) {
  if (entry !== "mcp") return undefined;
  if (approved === null || autoMerge === null) {
    return closeFailed(
      deps,
      id,
      prNumber,
      "its approval and auto-merge could not be read",
    );
  }
  if (approved) return APPROVED;
  return autoMerge ? AUTO_MERGE : undefined;
}

// 閉じたタスクを中止にして、閉じた理由と入口を残す。確認待ちを離れていれば、何も書かず偽を返す。
function finishAsClosed(
  deps: Pick<CloseDeps, "workItems" | "clock" | "finishReviews">,
  origin: InReviewRun,
  input: ClosePullRequestInput,
): boolean {
  const finished = deps.workItems.finish(
    origin.workItemId,
    "in_review",
    "canceled",
    {
      at: deps.clock.now(),
      actor: "human",
      reason: "pr_closed",
      runId: origin.id,
      run: { closeReason: input.closeReason, closeEntry: input.entry },
      withdrawRequests: true,
    },
  );
  // 閉じた PR のレビューのタスクも、見張りの回を待たずに終わらせる。取り込みが先に中止にしたときは、取り込みが終わらせる。
  if (finished) deps.finishReviews(origin, "closed");
  return finished;
}

// このユースケースが中止にできなかったときの扱い。取り込みが、閉じている間に、この PR の終わりとしてタスクを中止にしていれば、理由と入口を足して、成功とする。
function leaveToSync(
  deps: Pick<CloseDeps, "workItems" | "runs">,
  origin: InReviewRun,
  input: ClosePullRequestInput,
): CloseWorkItemPullRequestResult {
  if (!canceledByPullRequestOf(deps, origin.workItemId, origin.id)) {
    // タスクは終えられなくても、PR を閉じたのはこの操作なので、入口は残す。
    recordCloseOf(deps.runs, origin.id, { entry: input.entry });
    return CLOSED_NOT_FINISHED;
  }
  recordCloseOf(deps.runs, origin.id, input);
  return { ok: true, origin, finishedByThis: false };
}

// このユースケースが中止にできなかった実行に、閉じたことの記録を足す。理由と入口は、すでにあれば上書きしない。
// 入口は、重なったもう1つの閉じる操作が先に残すことがある。後から戻った側が閉じたとは限らない。
function recordCloseOf(
  runs: Pick<RunRepository, "findById" | "update">,
  runId: string,
  record: { readonly closeReason?: CloseReason; readonly entry: DecisionEntry },
): void {
  const run = runs.findById(runId);
  const changes: RunChanges = {
    ...(run?.closeReason === null && record.closeReason !== undefined
      ? { closeReason: record.closeReason }
      : {}),
    ...(run?.closeEntry === null ? { closeEntry: record.entry } : {}),
  };
  if (Object.keys(changes).length > 0) runs.update(runId, changes);
}

// タスクが、`runId` の PR の終わり(`pr_closed`)で、中止になっているか。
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
    new CountedFailure(
      `Failed to close pull request #${prNumber} of item ${id}: ${detail ?? "its state could not be read"}`,
    ),
  );
  return unconfirmed ? CLOSE_UNCONFIRMED : CLOSE_FAILED;
}
