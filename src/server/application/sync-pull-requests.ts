import type { FinishReviewItemsOfPullRequest } from "@/server/application/finish-review-items-of-pull-request";
import { CountedFailure } from "@/server/application/loggable-error";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type {
  PullRequestHost,
  PullRequestMergeable,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type {
  InReviewRun,
  RevisingRun,
  Run,
  RunChanges,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import type { PullRequestCi } from "@/server/application/pull-request-ci";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import type { QueryBackoff } from "@/server/application/query-backoff";
import type { QueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import type { RecordCiResult } from "@/server/application/record-ci-result";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { RunControl } from "@/server/application/run-control";
import { workTreePath } from "@/server/application/run-paths";
import type { StartBlocks } from "@/server/application/start-blocks";
import {
  commitSignatureOf,
  countHumanCommits,
} from "@/server/domain/commit-signature";
import { waitsForPostMergeCi } from "@/server/domain/post-merge";
import { pullRequestRunId, workTreeOwnerId } from "@/server/domain/run";
import { isSetupKind } from "@/server/domain/work-item";

export type SyncPullRequests = () => Promise<void>;

type SyncPullRequestsDeps = {
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "listRevising" | "findById" | "listByWorkItem"
  >;
  /** 修正の実行の流れを止める。止められない区間(push の途中)の修正の実行は、その回は扱わない。 */
  readonly control: Pick<RunControl, "canStop" | "stop" | "isActive">;
  readonly workItems: Pick<WorkItemRepository, "finish" | "setStatus">;
  /** タスクが PR の終わりで完了か中止になった直後に、その PR のレビューのタスクを終わらせる。 */
  readonly finishReviews: FinishReviewItemsOfPullRequest;
  /** 設定のファイルの確かめの記憶。着手の確かめと同じものを渡す。 */
  readonly configs: Pick<RepositoryConfigs, "forget">;
  /** 着手できない印の置き場。着手の確かめと同じものを渡す。 */
  readonly blocks: Pick<StartBlocks, "clearConfig">;
  /** 初期設定の PR がマージされた後に呼ぶ。設定のファイルを待っていたタスクに、次の間隔を待たずに着手するため。 */
  readonly onMayStart: () => void;
  readonly pullRequests: Pick<PullRequestHost, "states">;
  /** 衝突している PR の印の置き場。確認待ちのタスクの PR を読むたびに、付け外しする。 */
  readonly conflicts: Pick<PullRequestConflicts, "set" | "retain">;
  /** 確認待ちの PR の先頭のコミットと、その CI の進み具合の置き場。確認待ちのタスクの PR を読むたびに書く。 */
  readonly ci: Pick<PullRequestCi, "set" | "retain">;
  /** 衝突の印を付けた確認待ちのタスクに、衝突の解消の依頼を、ファクトリーが並べる。印を付けた直後に、同じ回の中で呼ぶ。 */
  readonly autoResolution: QueueAutoConflictResolution;
  /** 確認待ちの PR の先頭のコミットの、CI の失敗か、通ったことを記録する。進み具合を書いた直後に、同じ回の中で呼ぶ。 */
  readonly recordCi: RecordCiResult;
  /** 回数の上限に当たったときに、問い合わせを控える時刻。CI の失敗の見張りと同じものを渡す。 */
  readonly backoff: QueryBackoff;
  readonly git: Pick<GitWorkspace, "pullRequestCommits" | "removeWorktree">;
  /** 複製に触る git を、ほかの git(着手の確かめ、片付け)と1つずつ流す錠。 */
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  /** 消せなかった worktree を、後で片付ける予定。 */
  readonly cleanups: Pick<RunCleanupRepository, "schedule">;
  /** 完了か中止になった時刻を読む。 */
  readonly clock: Clock;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** 回数の上限に当たって、取り込みを控えるときに、1回だけ記録する。 */
  readonly log: (message: string) => void;
  /** 取り込みを止めない失敗を記録する。人のコミットを数えられなかったときと、worktree を消せなかったときに使う。 */
  readonly onError: (error: unknown) => void;
};

/**
 * 確認待ちの PR の状態を取り込むユースケースを作る。
 *
 * マージされた PR のタスクは、実装の流れで、マージのコミットを記録できたものは、そのコミットの CI を待つ状態(`merge_checking`)に、ほかは完了にする。
 * マージせずに閉じた PR のタスクは中止にする。どちらでも worktree を片付ける。
 * CI を待つタスクは、マージの後の見張り(`createWatchMergedPullRequests`)が、CI が決まったときに完了にする。初期設定のタスクと、マージのコミットを記録できなかったマージは、待てないので、すぐ完了にする。
 * マージされた PR は、完了にする前に、origin の PR の参照を読んで、人が足したコミットの数を数える(`countHumanCommits`)。
 * 数は、完了への移り変わりと同じトランザクションで、実行に書く。複製に触るので、git の順番待ち(`gitTurn`)の中で読む。
 * 数えられなければ、数を書かずに完了にする。PR の結果をタスクに出すことを優先するため。
 * 閉じた PR では数えない。
 * マージのコミットの SHA も、同じトランザクションで、実行に書く。マージの後の見張りが読む。gh が答えなければ、書かず、完了にする。
 * 修正の実行が進行中か一時停止のタスクも、同じく読む。PR は開いたままで、実行が終わるまで確認待ちには戻らないため。
 * 修正の実行の間に PR が終わったときは、1つのトランザクションで、実行を中止にし、タスクを完了か中止にする。
 * 履歴の理由は、確認待ちのときと同じ(`pr_merged`、`pr_closed`)で、PR を作った実行に結ぶ。そのあと、動いている流れを止める。
 * 修正の実行が止められない区間(push の途中)にいれば、何も変えない。確認待ちへ戻った後の、次の回に扱う。
 * タスクが完了か中止になったとき、CI を待つ状態に移ったときは、並んでいる修正依頼も取り下げる。始められないため。
 * 同じ PR のレビューのタスクも、すぐ終わらせる(`createFinishReviewItemsOfPullRequest`)。5分ごとのレビューの見張りを待たないため。
 * タスクを終えられなかったとき(読んだ後に、タスクが動いている)は、worktree もブランチも消さない。
 * 確認待ちの「やり直す」(`createCloseAndRetryWorkItem`)が、PR を閉じて先にタスクを終え、やり直した後でも、新しい実行の worktree を消さないため。
 * 確認待ちの「中止」(`createCloseAndCancelWorkItem`)が先にタスクを終えたときも、同じように何もしない。
 * worktree を消せなければ、片付けの予定に残し、次の片付けの回にまた試す。
 * 初期設定のタスクの PR がマージされたときは、完了にした後に、そのリポジトリの設定のファイルの印(ないものと壊れているもの)を外し、設定のファイルの確かめの記憶を忘れ、着手の確かめを頼む。
 * 設定のファイルがない記憶と印のまま、確かめ直しの間隔を待たず、そのリポジトリの着手待ちのタスクを始められるようにするため。
 * 完了か中止にした時刻を、終わった時刻として書く。PR が閉じた時刻ではなく、取り込んだ時刻である。CI を待つ状態に移った時刻は、マージを取り込んだ時刻として、状態の履歴に残る。
 * 開いている PR と、読めなかった PR のタスクは変えない。読めなかった PR は、次の回にまた読む。
 * 削除の印を付けたタスクの PR も読む。PR は GitHub に残っていて、タスクは30日の間は元に戻せるため。
 * 確認待ちのタスクの開いている PR が、取り込み先のブランチと衝突していれば印を付け、していなければ外す(`conflicts`)。
 * GitHub が計算を終えていない間(`unknown`)と、読めなかったときは、前の値のままにする。push の直後に印を外さないため。
 * 確認待ちのタスクの開いている PR は、印を付け外しした直後に、同じ回の中で、衝突の解消の依頼を並べるかを決める(`autoResolution`)。
 * 印を付けてから並べるまでの間に、await を挟まない。印が付いて、並べる依頼がまだない時が、画面に見えないようにするため。
 * 修正の実行が動いているタスクには、並べない。
 * 印は、PR を作った実行に付ける。PR を閉じてやり直したタスクは、新しい実行の PR を読むので、閉じた PR の印は引き継がない。
 * 修正の実行が動いている間も、同じ PR の印は残す。衝突の解消も載せなかった修正は、既定のブランチを取り込まず、衝突が解けないため。この間は、付け外しはしない。
 * 衝突の解消の実行は、push の後に、印を自分で外す(`run-work-item-revise.ts` の公開)。
 * 回の終わりに、PR が終わったタスクと、確認待ちでも修正の最中でもなくなったタスクと、PR が替わったタスクの印を外す。
 * 確認待ちのタスクの開いている PR の、先頭のコミットと、その CI の進み具合も書く(`ci`)。CI を読めなかったときは、同じ先頭なら前の値のままにし、先頭が替わっていれば終わっていないものとする。捨てるのは、衝突の印と同じ回の終わりである。修正の実行が動いているタスクの記録も捨てる。修正が push した後に、前の先頭の CI で、確かめられるとしないため。記録には、読む PR を決めた時刻を書く。控える間と、取り込みの間隔の間に修正が終わったときは、ファクトリーの状態が、この時刻と修正の実行の開始を比べて、記録を使わない。
 * CI が終わっていれば、その先頭の失敗か、通ったことも記録する(`recordCi`)。
 * PR の状態は、リポジトリごとに、1回の問い合わせで読む(`PullRequestHost.states`)。リポジトリを1つ読んだら、そのタスクを取り込み、次のリポジトリへ進む。
 * 読めなかった PR は、この回は分からないものとして、何も変えない。閉じたものとは扱わない。
 * 回数の上限に当たったら、読めた分のタスクを取り込み、残りのタスクとリポジトリは、分からないものとして扱う。次の回から、`RATE_LIMIT_BACKOFF_MS` の間は、回ごと飛ばし、記録は1回だけにする。控える時刻は、CI の失敗の見張りと共有する(`backoff`)。
 *
 * @param deps ports と、git の順番待ちと、実行の場所の置き場。
 * @returns 確認待ちと、修正の実行が動いているタスクの実行を順に調べ、終わるまで待つ関数。
 */
export function createSyncPullRequests(
  deps: SyncPullRequestsDeps,
): SyncPullRequests {
  return async () => {
    // 読む PR を決めた時刻。CI の記録に、読んだ時刻として書く。読む間に始まった修正の実行より前に読んだものとするため。
    const listedAtMs = deps.clock.now().getTime();
    // 控えている間は、回ごと飛ばす。PR の状態は、すべて「この回は分からない」ものとして、何も変えず、印も外さない。
    if (listedAtMs < deps.backoff.untilMs()) return;
    // 衝突の印を残す、PR を作った実行。この回に PR を見て、終わっていないもの(読めなかったものと、修正の最中のものを含む)。
    const retained = new Set<string>();
    // CI の記録を残す、PR を作った実行。修正の最中の実行は含めない。修正が push すると先頭が変わるので、前の先頭の記録で、確かめられる PR に挙げないため。
    const ciRetained = new Set<string>();
    let limited = false;
    // リポジトリを1つ読んだら、そのリポジトリのタスクを取り込み、次のリポジトリを読む。
    // 先にすべてを読むと、前のタスクの取り込み(git の順番待ち、worktree の片付け)の間に、後のタスクの状態が古くなるため。
    for (const [repository, group] of groupByRepository(
      pullRequestsToSync(deps),
    )) {
      let states: ReadonlyMap<number, PullRequestStatus> = new Map();
      if (!limited) {
        const answer = await readStates(deps, repository, group);
        states = answer.states;
        if (answer.rateLimited) {
          limited = true;
          deps.backoff.set(deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS);
          deps.log(
            `GitHub rate limit reached while reading pull requests of ${repository}; skip the sync of pull requests for ${RATE_LIMIT_BACKOFF_MS / 60_000} minutes`,
          );
        }
      }
      for (const { run, revision } of group) {
        const status =
          run.prNumber === null ? undefined : states.get(run.prNumber);
        if (await syncRun(deps, run, revision, status, listedAtMs)) {
          retained.add(run.id);
          if (revision === undefined) ciRetained.add(run.id);
        }
      }
    }
    // PR が終わったか替わったタスクと、確認待ちにも修正の最中にもないタスクの印を外す。
    deps.conflicts.retain(retained);
    deps.ci.retain(ciRetained);
  };
}

// 取り込む PR の実行。`run` は PR を作った実行で、`revision` は、タスクが進行中か一時停止のときに動いている、修正の実行。
type SyncTarget = {
  readonly run: InReviewRun;
  readonly revision: RevisingRun | undefined;
};

// この回に取り込む実行を、確認待ちのタスク、修正の実行が動いているタスクの順に集める。
function pullRequestsToSync(deps: SyncPullRequestsDeps): SyncTarget[] {
  const targets: SyncTarget[] = [];
  const seen = new Set<string>();
  for (const run of deps.runs.listInReview()) {
    // 新しい順に並ぶので、タスクごとに最新の実行だけを見る。
    // 前の実行の PR は、閉じてからやり直したものなので、今の状態を決めない。
    if (seen.has(run.workItemId)) continue;
    seen.add(run.workItemId);
    targets.push({ run, revision: undefined });
  }
  for (const revision of deps.runs.listRevising()) {
    if (seen.has(revision.workItemId)) continue;
    seen.add(revision.workItemId);
    // PR の結果は、PR を作った実行に残す。修正の実行は、PR と worktree をその実行から写している。
    const origin = deps.runs.findById(pullRequestRunId(revision));
    if (origin === undefined) continue;
    targets.push({
      run: { ...origin, workItemKind: revision.workItemKind },
      revision,
    });
  }
  return targets;
}

// 実行を、リポジトリごとに分ける。リポジトリは、初めて出た順に並べ、リポジトリの中は、集めた順のままにする。
function groupByRepository(
  targets: readonly SyncTarget[],
): Map<string, SyncTarget[]> {
  const groups = new Map<string, SyncTarget[]>();
  for (const target of targets) {
    const group = groups.get(target.run.repository) ?? [];
    group.push(target);
    groups.set(target.run.repository, group);
  }
  return groups;
}

// 1つのリポジトリの PR の状態を、1回の問い合わせで読む。PR のない実行だけなら、問い合わせない。
// 読めなかった PR は、答えに入れない。
// 回数の上限に当たったら、読めた分を返し、`rateLimited` を真にする。上限はトークンに掛かるので、呼ぶ側は、残りのリポジトリを問い合わせない。
function readStates(
  deps: SyncPullRequestsDeps,
  repository: string,
  group: readonly SyncTarget[],
) {
  const numbers = new Set<number>();
  for (const { run } of group) {
    if (run.prNumber !== null) numbers.add(run.prNumber);
  }
  return numbers.size === 0
    ? Promise.resolve({
        states: new Map<number, PullRequestStatus>(),
        rateLimited: false,
      })
    : deps.pullRequests.states(repository, [...numbers]);
}

// 動いている修正の実行を中止にする、実行の変更。人の中止(`revisionCancelChange`)と同じ列を書く。
function canceledRevision(now: Date): RunChanges {
  return {
    result: "canceled",
    finishedAt: now,
    pauseReason: null,
    pausedAt: null,
    resumeAt: null,
    resumeRequestedAt: null,
  };
}

// `run` は PR を作った実行。`revision` は、タスクが進行中か一時停止のときに動いている、修正の実行。
// `status` は、まとめて読んだ PR の状態。読めなかったときは undefined。
// PR がまだ終わっていないか、読めなかったときは true を返す。PR がないか、終わっているときは false を返す。
async function syncRun(
  deps: SyncPullRequestsDeps,
  run: InReviewRun,
  revision: RevisingRun | undefined,
  status: PullRequestStatus | undefined,
  listedAtMs: number,
): Promise<boolean> {
  const { prNumber } = run;
  if (prNumber === null) return false;
  // 修正の実行だけが動いているタスクは、確認待ちに戻るまで印を持たない。
  if (revision === undefined && status?.state === "open") {
    markConflict(deps.conflicts, run.id, status.mergeable);
    if (status.headSha !== null) {
      deps.ci.set(run.id, status.headSha, status.ci, listedAtMs, status);
      deps.recordCi(run, status.headSha, status);
    }
    deps.autoResolution(run, status);
  }
  if (status === undefined || status.state === "open") return true;
  await finishEndedRun(deps, run, revision, prNumber, status);
  return false;
}

// 開いている PR の衝突の有無を、印に写す。
// GitHub は、push の直後などに、計算を終えるまで `unknown` を返す。そのときは、前の値のままにする。
function markConflict(
  conflicts: SyncPullRequestsDeps["conflicts"],
  originRunId: string,
  mergeable: PullRequestMergeable,
): void {
  if (mergeable === "unknown") return;
  conflicts.set(originRunId, mergeable === "conflicting");
}

// 終わった PR を、タスクの完了か中止に取り込み、worktree を片付ける。
async function finishEndedRun(
  deps: SyncPullRequestsDeps,
  run: InReviewRun,
  revision: RevisingRun | undefined,
  prNumber: number,
  status: Exclude<PullRequestStatus, { readonly state: "open" }>,
): Promise<void> {
  // push の途中は止められない。ここで書くと、push した後に、タスクを完了にして実行を中止にする。確認待ちへ戻った後の回に扱う。
  if (revision !== undefined && !deps.control.canStop(revision.id)) return;
  const merged = status.state === "merged";
  // マージのコミットは、マージの後の監視のために残す。読めなかったマージは、書かず、監視しない。
  const mergeCommitSha =
    status.state === "merged" ? status.mergeCommitSha : undefined;
  // worktree を片付ける前に数える。
  const humanCommitCount = merged
    ? await deps.gitTurn(() => countOnPullRequest(deps, run, prNumber))
    : null;
  // 読んだ後に await を挟んでいるので、修正の実行の今の様子を読み直す。この後、書いて止めるまで、await を挟まない。
  const current =
    revision === undefined ? undefined : deps.runs.findById(revision.id);
  if (
    revision !== undefined &&
    ((current?.result !== "running" && current?.result !== "paused") ||
      !deps.control.canStop(revision.id))
  ) {
    return;
  }
  const now = deps.clock.now();
  const from = current === undefined ? "in_review" : statusOf(current);
  const change: StatusChange = {
    at: now,
    actor: "factory",
    reason: merged ? "pr_merged" : "pr_closed",
    runId: run.id,
    ...(humanCommitCount === null && mergeCommitSha === undefined
      ? {}
      : {
          run: {
            ...(humanCommitCount === null ? {} : { humanCommitCount }),
            ...(mergeCommitSha === undefined ? {} : { mergeCommitSha }),
          },
        }),
    ...(current === undefined
      ? {}
      : { otherRun: { id: current.id, changes: canceledRevision(now) } }),
    withdrawRequests: true,
  };
  // マージのコミットの CI を待つタスクは、完了にせず、待つ状態に移す。完了にするのは、マージの後の見張りである。
  const finished = waitsForPostMergeCi(run.workItemKind, mergeCommitSha)
    ? deps.workItems.setStatus(run.workItemId, from, "merge_checking", change)
    : deps.workItems.finish(
        run.workItemId,
        from,
        merged ? "done" : "canceled",
        change,
      );
  // 状態を移せなかったときは、worktree もブランチも消さない。
  // 読んでから移すまでの間に、タスクが動いている。確認待ちから修正の実行が始まっていれば、その流れが使っている。
  if (!finished) return;
  // この PR のレビューのタスクも、見張りの回を待たずに終わらせる。失敗しても、タスクの完了と中止は戻さない。
  deps.finishReviews(run, status.state);
  if (revision !== undefined) deps.control.stop(revision.id);
  // 初期設定の PR がマージされて、設定のファイルが入った。待っていたタスクが、すぐ着手できるようにする。
  // タスクが消えていても行う。PR はマージされていて、設定のファイルはもう入っているため。
  if (merged && isSetupKind(run.workItemKind)) {
    deps.blocks.clearConfig(run.repository);
    deps.configs.forget(run.repository);
    deps.onMayStart();
  }
  // 止めた流れが、git の手順の途中のことがある。同じ worktree を重ねて触らないよう、流れが終わった後の片付けに任せる。
  if (revision !== undefined && deps.control.isActive(revision.id)) {
    deps.cleanups.schedule({
      runId: workTreeOwnerId(run),
      repository: run.repository,
      branch: run.branch,
      removeRunFolder: false,
      dueAtMs: now.getTime(),
    });
    return;
  }
  // 状態は先に移す。worktree を消せなくても、PR の結果はタスクに出すため。
  try {
    await deps.git.removeWorktree(
      run.repository,
      workTreePath(deps.dirs, workTreeOwnerId(run)),
      run.branch,
    );
  } catch (error) {
    deps.cleanups.schedule({
      runId: workTreeOwnerId(run),
      repository: run.repository,
      branch: run.branch,
      removeRunFolder: false,
      dueAtMs: deps.clock.now().getTime(),
    });
    deps.onError(error);
  }
}

// 動いている修正の実行がいるときの、タスクの状態。実行の結果と同じトランザクションで移しているので、一致する。
function statusOf(revision: Run): "running" | "paused" {
  return revision.result === "paused" ? "paused" : "running";
}

// origin の PR の参照を読み、着手のコミットより後の、人のコミットを数える。数えられなければ null を返す。
// `pullRequestCommits` は例外を投げない約束だが、思わぬ例外でも、状態の移り変わりを止めないために受け止める。
async function countOnPullRequest(
  deps: SyncPullRequestsDeps,
  run: Run,
  prNumber: number,
): Promise<number | null> {
  // PR を作った実行は準備を終えているので、着手のコミットを持つ。持たない行は、数える起点がない。
  if (run.startSha === null) return null;
  try {
    const read = await deps.git.pullRequestCommits(
      run.repository,
      prNumber,
      run.startSha,
    );
    if (!read.ok) {
      deps.onError(
        new CountedFailure(
          `Failed to read pull request #${prNumber} of run ${run.id}: ${read.detail}`,
        ),
      );
      return null;
    }
    // 設定の署名は、実行のたびに変わりうる。前の実行のコミットを人のものに数えないよう、タスクのすべての実行の署名で見分ける。
    const signatures = deps.runs
      .listByWorkItem(run.workItemId)
      .map(commitSignatureOf);
    return countHumanCommits(read.commits, signatures);
  } catch (error) {
    deps.onError(error);
    return null;
  }
}
