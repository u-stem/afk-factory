import { readCommitClosingReadings } from "@/server/application/commit-closing-references";
import { confirmGithubConflict } from "@/server/application/confirm-github-conflict";
import {
  isJoinedResolution,
  mergedForCi,
  type OpenPullRequestStatus,
} from "@/server/application/join-conflict-resolution";
import type {
  MergeForResolution,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { pullRequestBase } from "@/server/application/pull-request-base";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import {
  type FailedCheckLog,
  reviewCiOf,
} from "@/server/application/review-ci";
import { workTreePath } from "@/server/application/run-paths";
import {
  captureRevision,
  postCaptureComment,
  prepareCaptureComment,
  revisionScreenScriptFor,
} from "@/server/application/run-work-item-capture-comment";
import {
  readChangeDiff,
  withDeletedLines,
} from "@/server/application/run-work-item-change-summary";
import {
  carriedClaimCheck,
  checkBodyClaims,
  forgetClaimCheck,
  saveClaimCheck,
} from "@/server/application/run-work-item-claim-check";
import { delegatedChangesConditionsOf } from "@/server/application/run-work-item-conditions";
import {
  changesBaseOf,
  type ConflictResolutionContext,
  type FailedPreparation,
  finishInReview,
  mergedCleanly,
  moveToInReview,
  type RunContext,
  RunFailure,
  type RunUsage,
  type RunWorkItemDeps,
  setPhase,
} from "@/server/application/run-work-item-context";
import type {
  PreparedRun,
  RunFlow,
  Workspace,
} from "@/server/application/run-work-item-flow";
import {
  failureChanges,
  pinnedExtension,
  readConfig,
} from "@/server/application/run-work-item-flow";
import { collectRevisedNameUses } from "@/server/application/run-work-item-name-uses";
import {
  prepareConflictedPlace,
  preparePlace,
} from "@/server/application/run-work-item-place";
import {
  type ConflictResolution,
  type EarlierBody,
  type EntryDecline,
  type PrBodySince,
  type RevisionMaterial,
  revisionPrompt,
} from "@/server/application/run-work-item-prompts";
import {
  checkBeforePush,
  ciFilePaths,
  confirmLaterResolutions,
  decideFlags,
  ensureVerifiedBranch,
  factoryClosingLines,
  factoryRecord,
  missingTemplatePath,
  type OpenPrePrFindings,
  openPrePrFindings,
  prePrFixRecord,
  proseBeforeRecord,
  type ProseNotice,
  publicText,
  readPushScope,
  readScansAndDependencies,
  refreshedLines,
  scanForLeaks,
  scanMergeCommitObject,
  scanPrText,
  withRecord,
  withRefreshedProse,
} from "@/server/application/run-work-item-publish";
import { settleInterruptedRecording } from "@/server/application/run-work-item-recording";
import {
  clearConflictReplies,
  hasCiFixDecline,
  recordCiFixDecline,
  recordConflictView,
  recordEntryReplies,
  recordPushedMergeReplies,
  unmergedReplyOf,
} from "@/server/application/run-work-item-replies";
import { collectFailedJobLogs } from "@/server/application/run-work-item-review-ci-logs";
import {
  dropOutdatedScreenshots,
  settleInterruptedScreenshots,
} from "@/server/application/run-work-item-screenshots";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import {
  leftBranch,
  type Verified,
  verifyWithFixes,
} from "@/server/application/run-work-item-verify";
import { findApprovedMeasure } from "@/server/application/split-parent-records";
import {
  asksOnlyToResolveConflict,
  asksToResolveConflict,
  type ChangeRequest,
  type ChangeRequestEntry,
  type ChangeRequestReplyKind,
  isAutoCiOnly,
  isCiEntryKind,
  isConflictEntryKind,
  isDelegatedEntryKind,
  isFindingOnly,
  isSeenByAsker,
  judgeNoCommitEnding,
  needsBaseForCi,
  type NoCommitEnding,
  PR_BODY_MAX_LENGTH,
  someEntryAnswers,
} from "@/server/domain/change-request";
import type { TreeChange } from "@/server/domain/ci-files";
import { ciDeclineReason } from "@/server/domain/ci-repair";
import { type CommitClosingRead } from "@/server/domain/closing-reference";
import { commitSignatureOf } from "@/server/domain/commit-signature";
import { findingDeclineReason } from "@/server/domain/finding-fix-eligibility";
import type { GitIdentity } from "@/server/domain/git-identity";
import { isSafeBranchName } from "@/server/domain/merge-commit";
import type { MergeConflict } from "@/server/domain/merge-conflict";
import { carriedOver } from "@/server/domain/pr-claim-check";
import type { LaterResolution } from "@/server/domain/pre-pr-review-fix";
import { changedTestFiles } from "@/server/domain/review-flags";
import { type RunLimit, workTreeOwnerId } from "@/server/domain/run";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";
import { toSingleLine } from "@/server/domain/untrusted-text";
import { followsPullRequest } from "@/server/domain/work-item";

// 修正の実行が、PR を作った実行から写した値。足すときに必ず写すので、なければ行が壊れている。
function pullRequestOf(run: Run): {
  readonly startSha: string;
  readonly prNumber: number;
} {
  if (run.startSha === null || run.prNumber === null) {
    throw new RunFailure(
      "agent_error",
      "the revision run does not have the start commit and the pull request of the run it revises",
    );
  }
  return { startSha: run.startSha, prNumber: run.prNumber };
}

// 先頭を確かめずに進む中身(`skipsHeadCheck`)を持たない依頼は、人が今頼んだものではなく、GitHub のコメントか、ファクトリーが並べた中身(衝突の解消、レビューの指摘)から始まる。
// その実行は、ファクトリーが最後に push したコミットの上でだけ始める。受け取りの後に、ほかの人が push したコードの上で、動かさないため。
// レビューの指摘の中身は、確かめを飛ばさない。さらに、レビューした版と同じかも確かめる。
// 落ちた CI の修正だけの依頼は、CI が落ちた先頭と同じかも確かめる。ほかの中身と並んでいれば、断らずに、CI の修正だけを見送らせる(`revisionAskOf`)。
// 記録がないとき(null)は、食い違いとして断る。依頼を探せないときも、打った中身がないものとして確かめる。
function rejectUntrustedHead(
  flow: RunFlow,
  originRunId: string,
  head: string,
): void {
  const { deps, run } = flow;
  const request = deps.changeRequests.findByRunId(run.id);
  if (
    request !== undefined &&
    someEntryAnswers("skipsHeadCheck", request.entries)
  ) {
    return;
  }
  const pushed = deps.runs.lastPushedSha(originRunId);
  if (pushed !== head) {
    throw new RunFailure(
      "head_changed",
      `the head of the branch ${run.branch} on origin (${head}) is not the commit the factory pushed last (${pushed ?? "unknown"})`,
    );
  }
  // レビューの指摘は、レビューした版の上でだけ直す。指摘の後に、ファクトリーが push していれば、指摘の場所と文は、古い。
  const moved = request?.entries.find(
    (entry) => entry.finding != null && entry.finding.reviewedHeadSha !== head,
  );
  if (moved?.finding != null) {
    throw new RunFailure(
      "head_changed",
      `the head of the branch ${run.branch} on origin (${head}) is not the commit the review looked at (${moved.finding.reviewedHeadSha})`,
    );
  }
  if (request === undefined || !isAutoCiOnly(request.entries)) return;
  const failed = request.entries[0]?.ci?.headSha;
  if (failed !== head) {
    throw new RunFailure(
      "head_changed",
      `the head of the branch ${run.branch} on origin (${head}) is not the commit whose CI failed (${failed ?? "unknown"})`,
    );
  }
}

// ファクトリーが並べた中身(衝突の解消 `auto_conflict` とレビューの指摘 `review_finding`)を持ち、人もエージェントも頼んでいない依頼か。答えを待つ相手がいない実行である。
// 落ちた CI の修正(`auto_ci`)は、それだけの依頼のときだけ数える。並んだ GitHub のコメントの依頼が、始まらなくなるのを防ぐため。CI の修正は、代わりに見送らせる(`revisionAskOf`)。
function isFactoryOnlyRequest(request: ChangeRequest): boolean {
  if (isAutoCiOnly(request.entries)) return true;
  return (
    someEntryAnswers(
      "isQueuedByFactory",
      request.entries.filter(({ kind }) => !isCiEntryKind(kind)),
    ) &&
    !someEntryAnswers("isHumanAsk", request.entries) &&
    !request.entries.some(({ kind }) => isDelegatedEntryKind(kind))
  );
}

// 承認と自動マージを確かめる依頼か。人が確認していない変更を、PR に載せうる実行である。
// ファクトリーが並べた中身か、MCP の入口からの中身を持ち、頼んだ人が中身を見ているとみなせない依頼(`isSeenByAsker`)が当たる。落ちた CI の修正だけの依頼も当たる。
function needsReviewStateCheck({ entries }: ChangeRequest): boolean {
  if (isAutoCiOnly(entries)) return true;
  return (
    someEntryAnswers("needsReviewCheck", entries) && !isSeenByAsker(entries)
  );
}

// 人が確かめていない中身を持つ依頼(`needsReviewStateCheck`)は、PR が承認済みでなく、自動マージもないときだけ、進めてよい。読めない値は、安全とは言えない。
// 並べた後に、人が承認するか、自動マージを設定すると、「古いレビューを取り消す」がない設定では、ファクトリーか、MCP で接続したエージェントが依頼した変更が、人の確認なしで載る。
// 並べるときに確かめた値は古くなるので、始めるときと push の前に、もう一度確かめる。
function rejectUnsafeReviewState(
  prNumber: number,
  request: ChangeRequest,
  status: {
    readonly approved: boolean | null;
    readonly autoMerge: boolean | null;
  },
  action:
    | "resolve the conflict"
    | "push the resolution"
    | "start the fix"
    | "push the fix",
): void {
  const problems = unsafeReviewProblems(status);
  if (problems.length === 0) return;
  throw new RunFailure(
    "review_state_unsafe",
    `the factory does not ${action} that ${askerOf(request)}, because pull request #${prNumber} ${problems.join(" and ")}`,
  );
}

// 承認と自動マージのために断る文で、だれが頼んだ依頼かを言う部分。
function askerOf({ entries }: ChangeRequest): string {
  if (!entries.some(({ kind }) => isDelegatedEntryKind(kind))) {
    return "it queued by itself";
  }
  return someEntryAnswers("isHumanAsk", entries)
    ? "an agent added to over MCP"
    : "only an agent asked for over MCP";
}

// 承認済みか、自動マージがあるか、どちらかを読めないときの、そのわけ。どれでもなければ空。
function unsafeReviewProblems(
  status: Pick<OpenPullRequestStatus, "approved" | "autoMerge">,
): string[] {
  const problems: string[] = [];
  if (status.approved === null) {
    problems.push("has an approval that could not be read");
  } else if (status.approved) {
    problems.push("is approved");
  }
  if (status.autoMerge === null) {
    problems.push("has an auto-merge setting that could not be read");
  } else if (status.autoMerge) {
    problems.push("has auto-merge set");
  }
  return problems;
}

// 準備のときの PR の状態を読む。読めないか、開いていなければ、準備の失敗にする。
async function readOpenPullRequest(
  flow: RunFlow,
  prNumber: number,
): Promise<OpenPullRequestStatus> {
  const { deps, run, stop } = flow;
  const status = await deps.pullRequests.state(run.repository, prNumber);
  stop.check();
  if (status === undefined) {
    throw new RunFailure(
      "setup_failed",
      `could not read the state of pull request #${prNumber}`,
    );
  }
  if (status.state !== "open") {
    throw new RunFailure(
      "setup_failed",
      `pull request #${prNumber} is no longer open (${status.state})`,
    );
  }
  return status;
}

// 人が今頼んでいない依頼(レビューの指摘、MCP からの依頼など)の実行を、エージェントを起こす前に、費用を払わずに止める確かめ。
// PR が開いていて、承認済みでなく、自動マージもないときだけ、進める。読めないときは、準備の失敗にする。
// 読んだ状態を返す。衝突の解消も載せるかを決めるときに、読み直さないため。
async function rejectUnsafeBeforeFix(
  flow: RunFlow,
  request: ChangeRequest,
): Promise<OpenPullRequestStatus> {
  const { prNumber } = pullRequestOf(flow.run);
  const status = await readOpenPullRequest(flow, prNumber);
  rejectUnsafeReviewState(prNumber, request, status, "start the fix");
  return status;
}

// 依頼が、衝突の解消の依頼(`conflict`)だけでできているか。ほかの中身(質問や直し)がなければ、取り込まなかったとき、エージェントを起こす用がない。
function asksOnlyToResolve(request: ChangeRequest | undefined): boolean {
  return request !== undefined && asksOnlyToResolveConflict(request.entries);
}

// 直したと答えたのに、コミットがなかったときの、失敗の詳細。
const FIX_WITHOUT_COMMIT_DETAIL =
  "the agent made no commits, but it replied that it fixed the request";

// 失敗の詳細に書く、GitHub が答えたブランチの名前の長さの上限(コードポイントの数)。
const BRANCH_DETAIL_MAX_LENGTH = 100;

/**
 * 準備のときの、PR のブランチと既定のブランチを合わせた結果。
 *
 * - `clean`: 手元では衝突がなく、取り込まない。PR のブランチの先頭のまま進める。`confirmed` は、GitHub の判断が決まったか。偽なら、読み直しの上限までに決まらなかった
 * - `merged`: マージのコミットの上で進める。`conflicts` が空なら、手元では衝突がないのに、GitHub が衝突と判断し続けた PR か、落ちた CI の修正のための取り込みである
 */
type PreparedMerge =
  | { readonly kind: "clean"; readonly confirmed: boolean }
  | {
      readonly kind: "merged";
      readonly mergeCommit: string;
      readonly conflicts: readonly MergeConflict[];
      readonly identity: GitIdentity;
    };

// git の失敗を、準備の失敗にして投げる。止めた後の失敗は、止めた側が書くので、先に確かめる。
function setupFailure(flow: RunFlow, subject: string, error: unknown): never {
  flow.stop.check();
  throw new RunFailure("setup_failed", `${subject}: ${String(error)}`, {
    cause: error,
  });
}

// 頼まれていない解消をやめた理由を、ログに残す。例外から始まった失敗だけを、内部エラーに数える。
// 解消できない種類の衝突や古い git などの、設計どおりの見送りは、故障ではないので数えない。
function logWithoutResolution(
  deps: Pick<RunWorkItemDeps, "log" | "logError">,
  message: string,
  failure: RunFailure,
): void {
  if (failure.cause === undefined) deps.log(`${message} ${failure.message}`);
  else deps.logError(message, failure);
}

// 衝突の解消の実行の、準備の確かめと、自動のマージ。エージェントを起こす前に、費用を払わずに失敗にできるものは、ここで失敗にする。
// 1. サーバーの git が、`git merge-tree --write-tree` を使えるか(2.38 以上)。使えなければ `setup_failed`
// 2. PR が開いていて、取り込み先が既定のブランチか。人が確かめていない中身を持つ依頼(`needsReviewStateCheck`)は、承認も自動マージもないことも確かめる。違うか読めなければ `review_state_unsafe`。取り込み先が違うか読めなければ、`conflict_unsupported`。既定のブランチの先頭(T)は、PR の取り込み先の先頭ではなくなる
// 3. PR のブランチの先頭(P)と、準備の fetch の結果の既定のブランチの先頭(T)を、自動でマージする。解消できない衝突は `conflict_unsupported`
// 4. マージしたときは、きれいなマージのコミットを作るために要る値を確かめる。利用者の git の名前とメールアドレスと、2つのブランチの名前。足りなければ `setup_failed`
//    設定のファイルはエージェントも書けるので、エージェントを起こす前に読み、その値を持ち回る。
// 3 で衝突がなければ、GitHub がまだ衝突と判断しているかを確かめ直す(`confirmGithubConflict`)。衝突と言い続けるときだけ、4 へ進む。古いだけか、確かめられなければ、取り込まない。
// 落ちた CI の修正のための取り込み(`forCi`)は、衝突の有無によらず要るので、確かめ直さずに、4 へ進む。
// どの git も、複製のオブジェクトだけを借りる、参照のない一時のリポジトリで、SHA だけで動かす。
// `known` は、呼ぶ側が既に読んだ PR の状態。あれば、2 で読み直さない。
async function mergeForPreparation(
  flow: RunFlow,
  { synced, head, request }: RevisionStart & { request: ChangeRequest },
  known?: OpenPullRequestStatus,
  forCi = false,
): Promise<PreparedMerge> {
  const { deps, run, stop } = flow;
  const { prNumber } = pullRequestOf(run);
  let supported: boolean;
  try {
    supported = await deps.git.supportsMergeResolution();
  } catch (error) {
    return setupFailure(flow, "could not read the version of git", error);
  }
  stop.check();
  if (!supported) {
    throw new RunFailure(
      "setup_failed",
      "resolving a conflict needs git 2.38 or newer (git merge-tree --write-tree), and the git of the server is older",
    );
  }
  const status = known ?? (await readOpenPullRequest(flow, prNumber));
  if (needsReviewStateCheck(request)) {
    rejectUnsafeReviewState(prNumber, request, status, "resolve the conflict");
  }
  if (status.baseRefName !== synced.defaultBranch) {
    const base =
      status.baseRefName === null
        ? "unknown"
        : toSingleLine(status.baseRefName, BRANCH_DETAIL_MAX_LENGTH);
    throw new RunFailure(
      "conflict_unsupported",
      `pull request #${prNumber} does not merge into the default branch ${toSingleLine(synced.defaultBranch, BRANCH_DETAIL_MAX_LENGTH)} (it merges into ${base}), so the tip of the default branch is not what it conflicts with`,
    );
  }
  let merged: MergeForResolution;
  try {
    merged = await deps.git.mergeForResolution(
      run.repository,
      head,
      synced.sha,
    );
  } catch (error) {
    return setupFailure(flow, "could not merge the default branch", error);
  }
  stop.check();
  if (merged.kind === "unsupported") {
    throw new RunFailure(
      "conflict_unsupported",
      `the conflicts cannot be resolved by the factory: ${merged.reasons.join(", ")}`,
    );
  }
  if (merged.kind === "clean" && !forCi) {
    const view = await confirmGithubConflict(deps, stop, {
      repository: run.repository,
      prNumber,
      head,
      target: synced.sha,
      first: status,
    });
    if (view !== "conflicting") {
      return { kind: "clean", confirmed: view === "stale" };
    }
  }
  return {
    kind: "merged",
    mergeCommit: merged.mergeCommit,
    conflicts: merged.kind === "clean" ? [] : merged.conflicts,
    identity: await readMergeAuthor(flow, synced.defaultBranch),
  };
}

// push の前に作るきれいなマージのコミットに要る値を確かめ、作者を読む。
async function readMergeAuthor(
  { deps, run, stop }: RunFlow,
  defaultBranch: string,
): Promise<GitIdentity> {
  // コミットの題には、2つのブランチの名前が入る。形に合わなければ、エージェントを起こす前に断る。
  for (const name of [defaultBranch, run.branch]) {
    if (!isSafeBranchName(name)) {
      throw new RunFailure(
        "setup_failed",
        `the branch name ${toSingleLine(name, BRANCH_DETAIL_MAX_LENGTH)} cannot be written in the merge commit of a conflict resolution`,
      );
    }
  }
  let identity: GitIdentity;
  try {
    identity = await deps.git.readIdentity();
  } catch (error) {
    stop.check();
    // 利用者の git に名前とメールアドレスがないだけのことが多い。故障と数えないよう、元の例外を付けない。
    throw new RunFailure(
      "setup_failed",
      `could not read the git name and email of the user: ${String(error)}`,
    );
  }
  stop.check();
  return identity;
}

/** 準備で fetch した後に決まっている、修正の実行の出発点。 */
type RevisionStart = {
  /** PR を作った実行の ID。 */
  readonly originRunId: string;
  /** 既定のブランチの名前と先頭。 */
  readonly synced: { readonly defaultBranch: string; readonly sha: string };
  /** PR のブランチの先頭。 */
  readonly head: string;
  /** 実行を始めた修正依頼。探せなければ undefined。 */
  readonly request: ChangeRequest | undefined;
};

// 頼まれた衝突の解消の、準備のマージを行う。マージに進むと決めたら、前の準備が書いた、マージしなかったときの答えを消す。
// この後の準備が失敗しても、古い答えを残さないよう、決めた直後に消す。
async function mergeOrKeepHead(
  flow: RunFlow,
  start: RevisionStart & { request: ChangeRequest },
): Promise<PreparedMerge> {
  const merge = await mergeForPreparation(flow, start);
  if (merge.kind === "merged") clearConflictReplies(flow.deps, start.request);
  return merge;
}

// 衝突の解消を頼まない依頼に、衝突の解消も載せてよければ(`joinableStatus`)、準備のマージを行う。載せなければ undefined。
// 載せられないと分かったとき(解消できない種類の衝突、古い git、読めない作者、使えないブランチの名前)は、失敗にせず、ログに残して、依頼だけを直す。
// 頼まれていない解消のために、人の依頼の直しを失わないためである。衝突の印は残るので、次の PR の取り込みが、解消を並べるか知らせる。
// 止めた合図は、`RunFailure` ではないので、受け止めない。
async function joinResolution(
  flow: RunFlow,
  start: RevisionStart & { request: ChangeRequest },
  known: OpenPullRequestStatus | undefined,
): Promise<PreparedMerge | undefined> {
  const { deps, run, stop } = flow;
  const status = await deps.joinableStatus(stop, {
    run,
    itemKind: flow.item.kind,
    originRunId: start.originRunId,
    prNumber: pullRequestOf(run).prNumber,
    head: start.head,
    known,
  });
  if (status === undefined) return undefined;
  try {
    return await mergeForPreparation(flow, start, status);
  } catch (error) {
    if (!(error instanceof RunFailure)) throw error;
    logWithoutResolution(
      deps,
      `Run ${run.id} goes on without resolving the conflict of the pull request:`,
      error,
    );
    return undefined;
  }
}

/** 準備の取り込みの結果。 */
type RevisionMerge = {
  /** 合わせた結果。合わせないと決めたときは undefined。 */
  readonly merge: PreparedMerge | undefined;
  /** 取り込む前に読んだ、落ちた CI のログ。読んでいなければ持たない。 */
  readonly ciLogs?: readonly FailedCheckLog[];
};

// 原因が既定のブランチとの組み合わせの、落ちた CI の修正のために、既定のブランチを取り込む。衝突がなくても取り込む。
// 直してよいかの確かめとログの読み出しは、取り込む前に済ませる。直さない失敗のために、頼まれていない取り込みを載せないため。
// CI の修正だけの依頼は、直してよくないか、ログを読めないか、取り込めなければ、準備の失敗にする。
// ほかの中身と並んだ依頼は、失敗にせず、取り込まない。CI の修正だけを見送らせる(`entryDeclinesOf`)。
// CI の修正を直してよくないときは undefined を返す。CI の修正がないものとして、取り込みを決めるため。
async function mergeForCi(
  flow: RunFlow,
  start: RevisionStart & { request: ChangeRequest },
): Promise<RevisionMerge | undefined> {
  const { deps, run, stop } = flow;
  const { head, request } = start;
  if (isAutoCiOnly(request.entries)) {
    const known = await rejectUnsafeBeforeFix(flow, request);
    const ciLogs = await readFailedCiLogs(flow, head);
    if (ciLogs === undefined) throw noCiLogs();
    return {
      merge: await mergeForPreparation(flow, start, known, true),
      ciLogs,
    };
  }
  const status = await deps.pullRequests.state(
    run.repository,
    pullRequestOf(run).prNumber,
  );
  stop.check();
  if (
    status?.state !== "open" ||
    ciDeclineReason({
      autoRun: deps.settings.get().autoRun,
      failedHeadSha: head,
      head,
      approved: status.approved,
      autoMerge: status.autoMerge,
    }) !== undefined
  ) {
    return undefined;
  }
  const asksResolution = asksToResolveConflict(request.entries);
  const ciLogs = await readFailedCiLogs(flow, head);
  if (ciLogs === undefined) {
    return asksResolution ? undefined : { merge: undefined };
  }
  try {
    const merge = await mergeForPreparation(flow, start, status, true);
    clearConflictReplies(deps, request);
    return { merge, ciLogs };
  } catch (error) {
    if (asksResolution || !(error instanceof RunFailure)) throw error;
    logWithoutResolution(
      deps,
      `Run ${run.id} goes on without fixing the failed CI, because the default branch could not be merged:`,
      error,
    );
    return { merge: undefined };
  }
}

// PR のブランチの先頭と既定のブランチの先頭を、合わせるかを決めて、合わせる。
// 落ちた CI の修正が取り込みを要るなら、先にそれを試す(`mergeForCi`)。
// 衝突の解消を頼まれていれば、必ず試す(`mergeOrKeepHead`)。頼まれていなければ、載せてよいときだけ試す(`joinResolution`)。
// 依頼を探せないときは、何も頼まれていないものとして、合わせない。
async function mergeForRevision(
  flow: RunFlow,
  start: RevisionStart,
): Promise<RevisionMerge> {
  const { request } = start;
  if (request === undefined) return { merge: undefined };
  if (needsBaseForCi(request.entries, start.head)) {
    const merged = await mergeForCi(flow, { ...start, request });
    if (merged !== undefined) return merged;
  }
  if (asksToResolveConflict(request.entries)) {
    return {
      merge: followsPullRequest(flow.item.kind)
        ? await mergeOrKeepHead(flow, { ...start, request })
        : undefined,
    };
  }
  // 人が今頼んでいない依頼(レビューの指摘、落ちた CI の修正、MCP からの依頼)は、PR の状態を先に確かめる。衝突の解消を含む依頼は、マージの準備が、同じ確かめをする。
  const known = needsReviewStateCheck(request)
    ? await rejectUnsafeBeforeFix(flow, request)
    : undefined;
  return { merge: await joinResolution(flow, { ...start, request }, known) };
}

/**
 * 修正の実行の PR の基点を決める(`pullRequestBase`)。git が失敗したら、準備の失敗にする。
 *
 * 準備と再開は、同じ入力で呼ぶ。この PR の修正の実行が記録した、既定のブランチの先頭は、ここで引く。
 *
 * @param deps ports。
 * @param run 修正の実行。
 * @param originRunId PR を作った実行の ID。
 * @param startSha PR を作った実行の着手のコミット。
 * @param targetSha 準備のときに知った、既定のブランチの先頭。知らなければ null。
 * @param head PR のブランチの先頭。始めたときのもの。知らなければ null。
 * @returns PR の基点のコミット。
 */
export async function prepareBase(
  deps: RunWorkItemDeps,
  run: Run,
  originRunId: string,
  startSha: string,
  targetSha: string | null,
  head: string | null,
): Promise<string> {
  try {
    return await pullRequestBase(
      deps.git,
      run.repository,
      startSha,
      targetSha,
      head,
      deps.runs.targetShas(originRunId),
    );
  } catch (error) {
    throw new RunFailure(
      "setup_failed",
      `could not find the base of the pull request in the branch ${run.branch}: ${String(error)}`,
      { cause: error },
    );
  }
}

/**
 * 修正の実行の準備をする。エージェントを起こす前に行い、費用を払わずに失敗にできるものは、ここで失敗にする。
 *
 * 衝突の解消の依頼(`conflict`)を含む依頼は、3 と 4 の間で、既定のブランチの先頭と自動でマージする(`mergeForPreparation`)。
 * 衝突がなく、GitHub の値が古いだけか、GitHub の判断を確かめられなければ、マージせず、ふつうの修正の実行と同じに進める。
 * 衝突が解消できる種類か、衝突がないのに GitHub が衝突と判断し続けるなら、ファクトリーが作ったマージのコミット(M0)を、
 * 以降の「PR のブランチの先頭」として扱う(PR の基点、worktree、範囲の起点、`conflict_head_sha`)。`setup` は、マージした木で流す。
 * 解消できない衝突、git の版が古いこと、PR の取り込み先が既定のブランチでないことは、エージェントを起こさずに失敗にする。
 *
 * 衝突の解消を頼まない依頼でも、ファクトリーが自分で解消を並べてよい条件に当てはまれば、同じマージを行い、衝突の解消も載せる(`joinableStatus`)。
 * 解消のための実行と push が、もう1回要らないようにするため。載せたことは、依頼の中身には足さず、`conflict_head_sha` だけに残る。
 * 載せたマージが作れないときと、マージの上で準備が通らないとき(`failsOnlyJoined`)は、失敗にせず、PR のブランチの先頭に戻して、依頼だけを直す。
 *
 * 落ちた CI の修正の原因が、既定のブランチとの組み合わせのときは、衝突がなくても、同じマージを行う(`mergeForCi`)。
 *
 * 次の順に進める。
 * 1. 複製を最新にし、その fetch の結果から、origin の PR のブランチの先頭を受け取る。ブランチがないか、着手のコミットがその先祖でなければ、`branch_diverged` にする
 * 2. 依頼が画面と CLI で打った中身を持たないときは、先頭が、ファクトリーが最後に push したコミットと同じかを確かめる。違うか、記録がなければ、`head_changed` にする
 * 3. PR の基点を決める(`pullRequestBase`)。設定は、そこから読む。拡張も、そこから読む(`openSession`)
 * 4. PR を作った実行の worktree を、PR のブランチの先頭に揃える。消されていれば、複製から作り直す
 * 5. 先頭を、この実行の範囲の起点(`base_sha`)として書く
 * 6. `setup` のコマンドを流し直す。人のコミットが、ロックファイルを変えたかもしれないため。衝突の印が残った木で通らなければ、失敗にせず、エージェントに渡す(`prepareConflictedPlace`)
 *
 * 揃える前の worktree の状態は、見ない。前の修正の実行が残したコミットも、コミットしていない変更も捨てる。
 *
 * @param flow 実行の流れ。実行は、修正の実行。
 * @param originRunId PR を作った実行の ID。ファクトリーが最後に push したコミットを引くのに使う。
 * @param open 準備の値から、セッションを開く関数。拡張を、PR の基点から読む。載せた解消をやめてやり直すときは、2回呼ぶ。
 * @returns `open` の戻り値。
 */
export async function prepareRevision<Opened>(
  flow: RunFlow,
  originRunId: string,
  open: (prepared: PreparedRun) => Promise<Opened>,
): Promise<Opened> {
  const { deps, run, stop } = flow;
  // 止めた後に始まった流れ(開発中の評価し直しの後など)は、何も書かずに抜ける。
  stop.check();
  setPhase({ deps, run }, "preparing");
  const { startSha } = pullRequestOf(run);
  // 先頭は、sync の fetch の結果から受け取る。複製の中の参照は、残ったプロセスが書き換えられるので読まない。
  const synced = await deps.git.sync(run.repository, run.branch);
  stop.check();
  if (!synced.ok) throw new RunFailure("setup_failed", synced.detail);
  const head = synced.branchHead;
  if (head === undefined) {
    throw new RunFailure(
      "branch_diverged",
      `the branch ${run.branch} is gone from origin`,
    );
  }
  const descends = await deps.git.isAncestor(run.repository, startSha, head);
  stop.check();
  if (!descends) {
    throw new RunFailure(
      "branch_diverged",
      `the branch ${run.branch} on origin (${head}) does not contain the commit the pull request started from (${startSha})`,
    );
  }
  rejectUntrustedHead(flow, originRunId, head);
  const request = deps.changeRequests.findByRunId(run.id);
  const start: RevisionStart = { originRunId, synced, head, request };
  // 取り込まないと決めたとき(`clean` と undefined)は、PR のブランチの先頭のまま進める。
  const { merge, ciLogs } = await mergeForRevision(flow, start);
  // マージが衝突なしで済み、GitHub が今も衝突と判断しているとは言えないので、印を外す。GitHub の値は、古いことがある。
  // 衝突と判断し続けた PR(`merged`)の印は、push の後に外す。
  // 人が、「頼む」と「もうない」を繰り返さないため。外した後に、GitHub がまだ衝突と答えれば、次の PR の取り込みが、また付ける。
  if (merge?.kind === "clean") {
    deps.pullRequestConflicts.set(originRunId, false);
  }
  // 動いた時間を続けて数えるために、`setup` をやり直しても、同じものを使う。
  const usage = createRunUsage(deps, {
    run,
    settings: flow.settings,
    worktree: workTreePath(deps.dirs, workTreeOwnerId(run)),
    place: flow.place,
    stop,
  });
  const prepareOn = async (chosen: PreparedMerge | undefined) => {
    const prepared = {
      ...(await prepareTree(flow, start, chosen, usage)),
      ciLogs,
    };
    const failedPreparation = await prepareCommands(
      flow,
      start,
      chosen,
      usage,
      prepared.config,
    );
    answerUnmerged(deps, request, chosen);
    return open({ ...prepared, failedPreparation });
  };
  try {
    return await prepareOn(merge);
  } catch (error) {
    if (!failsOnlyJoined(error, start, merge)) throw error;
    logWithoutResolution(
      deps,
      `Run ${run.id} goes back to the head of the pull request, because the preparation failed on the merge of the default branch:`,
      error,
    );
    return prepareOn(undefined);
  }
}

// 揃えた木で、サービスと `setup` のコマンドを流す。衝突の印が残った木で通らなかったコマンドは、失敗にせずに返す。
async function prepareCommands(
  flow: RunFlow,
  start: RevisionStart,
  merge: PreparedMerge | undefined,
  usage: RunUsage,
  config: RepoConfig,
): Promise<readonly FailedPreparation[]> {
  // 衝突の解消の依頼だけで、取り込まなかったときは、エージェントを起こさない(`endsWithoutAgent`)。作業をしないので、`setup` も流さない。
  if (merge?.kind === "clean" && asksOnlyToResolve(start.request)) return [];
  const conflicted = merge?.kind === "merged" && merge.conflicts.length > 0;
  // 載せただけの解消は、失敗にして、PR のブランチの先頭に戻す(`failsOnlyJoined`)。
  if (conflicted && !canDropMerge(start, merge)) {
    return prepareConflictedPlace(flow, usage, config);
  }
  await preparePlace(flow, usage, config);
  return [];
}

// 既定のブランチの取り込みを、やめてもよいか。衝突の解消を頼まれておらず、取り込みが要る CI の修正だけの依頼でもないとき。
function canDropMerge(
  { request, head }: RevisionStart,
  merge: PreparedMerge | undefined,
): boolean {
  return (
    request !== undefined &&
    merge?.kind === "merged" &&
    !asksToResolveConflict(request.entries) &&
    (isJoinedResolution({ headSha: head }, request) ||
      !isAutoCiOnly(request.entries))
  );
}

// 準備の失敗が、頼まれていない解消を載せたためかもしれないか。真なら、PR のブランチの先頭に戻して、1回だけやり直す。
// 載せると、設定と拡張を既定のブランチの先頭から読むので、それが壊れていると失敗する。衝突の印がロックファイルや compose のファイルに入ると、`setup` と `services` も通らないことがある。
// どちらでも、頼まれていない解消のために、人の依頼の直しを失わないため。実行の上限と、止めた合図は、当たらない。
// 落ちた CI の修正のための取り込みは、ほかの中身と並んだ依頼だけが戻る。戻った実行は、CI の修正だけを見送らせる(`entryDeclinesOf`)。
function failsOnlyJoined(
  error: unknown,
  start: RevisionStart,
  merge: PreparedMerge | undefined,
): error is RunFailure {
  return (
    error instanceof RunFailure &&
    (error.kind === "setup_failed" ||
      error.kind === "services_failed" ||
      error.kind === "extension_mismatch" ||
      error.kind === "codex_unsupported") &&
    canDropMerge(start, merge)
  );
}

// 準備の結果。修正の実行は、設定を必ず読む。
type PreparedRevision = PreparedRun & { readonly config: RepoConfig };

// 決めた取り込み(`merge`)に合わせて、PR の基点、設定、作業のフォルダ、実行の行を揃える。`setup` は流さない。
// 取り込みをやめて PR のブランチの先頭へ戻すときも、`merge` を省いて呼び直す。前に揃えた値を、すべて書き直す。
async function prepareTree(
  flow: RunFlow,
  { originRunId, synced, head }: RevisionStart,
  merge: PreparedMerge | undefined,
  usage: RunUsage,
): Promise<PreparedRevision> {
  const { deps, run, stop } = flow;
  const { startSha } = pullRequestOf(run);
  // 範囲の起点。マージしたときは、ファクトリーが作ったマージのコミット(M0)。そうでなければ、PR のブランチの先頭。
  const start = merge?.kind === "merged" ? merge.mergeCommit : head;
  // PR の基点。着手のコミットの確かめ(上の `branch_diverged`)は、着手のコミットのまま行う。
  // M0 は、既定のブランチの先頭(T)を親に持つので、基点は T になる。T は、この実行が記録した先頭である。
  const prBase = await prepareBase(
    deps,
    run,
    originRunId,
    startSha,
    synced.sha,
    start,
  );
  stop.check();
  const config = await readConfig(flow, prBase);
  const worktree = workTreePath(deps.dirs, workTreeOwnerId(run));
  try {
    await deps.git.restoreWorktree(run.repository, worktree, run.branch, start);
  } catch (error) {
    throw new RunFailure(
      "setup_failed",
      `could not set the worktree of the branch ${run.branch} to ${start}: ${String(error)}`,
      { cause: error },
    );
  }
  stop.check();
  // 準備からやり直したときのために、マージしなかったときも、`conflict_head_sha` を書く(null)。前の準備が書いた値を残さない。
  const resolution: ConflictResolutionContext | null =
    merge?.kind === "merged"
      ? {
          headSha: head,
          targetSha: synced.sha,
          conflicts: merge.conflicts,
          identity: merge.identity,
        }
      : null;
  // マージしたときは、PR の取り込み先と確かめた、既定のブランチの名前も書く。きれいなマージのコミットの題に使う。
  // PR を作った実行から写した名前は、既定のブランチが付け替えられた後では、古いことがある。
  deps.runs.update(run.id, {
    baseSha: start,
    targetSha: synced.sha,
    conflictHeadSha: resolution?.headSha ?? null,
    ...(resolution === null ? {} : { defaultBranch: synced.defaultBranch }),
  });
  flow.workspace.current = { worktree, base: start };
  return {
    configSha: prBase,
    base: start,
    defaultBranch:
      resolution === null ? run.defaultBranch : synced.defaultBranch,
    worktree,
    config,
    extension: pinnedExtension(run),
    resolution,
    review: null,
    usage,
  };
}

// 取り込みのマージをしなかった準備が、GitHub の判断を確かめられたかを、衝突の解消の依頼の答えに残す。
// 準備の最後に書く。準備の途中で止まれば、準備からやり直して、判断も変わりうるため。
function answerUnmerged(
  deps: RunWorkItemDeps,
  request: ChangeRequest | undefined,
  merge: PreparedMerge | undefined,
): void {
  if (request === undefined || merge?.kind !== "clean") return;
  recordConflictView(deps, request, merge.confirmed);
}

/**
 * 修正の実行が、エージェントを起こさずに終わるかを答える。
 *
 * 衝突の解消の依頼だけで、準備のマージが衝突なしで済んだ(マージのコミットがない)実行である。
 * 直すものも、答える質問もないので、起こしても、費用を払うだけになる。
 *
 * @param context 準備を終えた、修正の実行。セッションを開く前でもよい。
 * @returns エージェントを起こさずに終えるなら true。
 */
export function endsWithoutAgent(
  context: Pick<RunContext, "deps" | "run" | "resolution">,
): boolean {
  return (
    context.resolution === null &&
    asksOnlyToResolve(context.deps.changeRequests.findByRunId(context.run.id))
  );
}

/**
 * 修正の実行が、エージェントに作業を頼まずに、検証から始まるかを答える。
 *
 * 衝突の解消の依頼だけで、衝突なしに取り込めた既定のブランチを push する実行である(`mergedCleanly`)。直すものがない。
 * 検証が通らずに直させた後に再開した実行は、セッションがあるので、続きを頼む。
 *
 * @param context 準備を終えた、修正の実行。
 * @returns 検証から始めるなら true。
 */
export function startsAtVerification(context: RunContext): boolean {
  return (
    mergedCleanly(context) &&
    context.usage.sessionId() === null &&
    asksOnlyToResolve(context.deps.changeRequests.findByRunId(context.run.id))
  );
}

/**
 * 取り込みのマージをしなかった衝突の解消の依頼を、エージェントを起こさずに、答えだけで終わらせる。PR は更新しない。
 *
 * 次の順に進める。
 * 1. すべての中身に、決まった文の `answer` を保存する(`unmergedReplyOf`)。GitHub の判断を確かめられなかったときは、衝突していなかったとは言わない
 * 2. 1つのトランザクションで、実行を成功にし、タスクを確認待ちへ戻す。理由は `request_answered`
 *
 * 費用も、動いた時間も、書かない(エージェントを起こしていない)。人の修正依頼には数えない(`request_answered`)。
 * 衝突の印は、準備が、取り込まないと決めたときに外している。
 * GitHub が衝突と判断し続けて、取り込みを push する実行は、ここを通らず、push の後に印を外す(`publishRevision`)。
 *
 * @param context 準備を終えた、修正の実行。`endsWithoutAgent` が true であること。
 */
export function finishConflictGone(context: RunContext): void {
  const { deps } = context;
  context.stop.check();
  deps.changeRequests.recordReplies(
    requestOf(context).entries.map(unmergedReplyOf),
    deps.clock.now(),
  );
  finishAnswered(context, "request_answered");
}

/** 修正の実行の最初の頼みに、始めるときの PR の状態から足すもの。 */
export type RevisionAsk = {
  /** 中身と同じ並びの、直さずに見送る理由。見送らせる必要のない中身は undefined。空なら、どれも見送らせない。 */
  readonly declines: readonly (EntryDecline | undefined)[];
  /** 落ちた CI の、失敗したチェックごとのログ。CI の修正を頼まないか、見送らせるなら空。 */
  readonly ciLogs: readonly FailedCheckLog[];
};

/**
 * 人の中身などと並んだ、レビューの指摘と落ちた CI の修正に、直さずに見送らせる理由を決め、直させる CI のログを読む。
 *
 * 指摘だけの依頼は、始める前と push の前の確かめが、断る(`rejectUntrustedHead`、`rejectUnsafeBeforeFix`、着手の確かめ)。
 * push の前の確かめだけは、例外がある。指摘をすべて見送り、頼まれていない衝突の解消だけが残ったときは、断らず、push せずに答えだけで終える(`endsBeforePush`)。
 * ほかの中身と並んだ依頼は、断らずに始める。人の中身は、人が頼んだ作業だからである。
 * 代わりに、指摘ごとに、直してよいかを決め(`findingDeclineReason`)、いけないものは、エージェントへの指示で見送らせる。
 * 決めるのは、設定、ラベル、先頭、PR の承認と自動マージである。着手の確かめと、同じ決めを使う。
 * 落ちた CI の修正も、同じに決める(`ciDeclineReason`)。それだけの依頼は、準備の確かめが断るので、ログだけを読む。
 * 見送らせるものを持たない依頼と、指摘だけか CI の修正だけの依頼は、PR の状態を読まずに、理由なしで返す。
 *
 * ログは、始めるときに読み直す。原因を分けたときのログは、保存していないため。既定のブランチを取り込んだ準備が読んでいれば、それを使う。
 * 読めるログが1つもなければ、CI の修正だけの依頼は、エージェントを起こさずに失敗にする。ほかの中身と並んでいれば、CI の修正だけを見送らせる。
 *
 * CI の修正を見送らせるかは、その中身の答えにも残す(`recordCiFixDecline`)。
 *
 * @param context 準備を終えた、修正の実行。
 * @returns 見送らせる理由と、渡すログ。
 */
export async function revisionAskOf(context: RunContext): Promise<RevisionAsk> {
  const { entries } = requestOf(context);
  const ask = await decideRevisionAsk(context, entries);
  entries.forEach((entry, index) => {
    if (!isCiEntryKind(entry.kind)) return;
    recordCiFixDecline(context.deps, entry, ask.declines[index] !== undefined);
  });
  return ask;
}

// 見送らせる理由と、渡すログを決める。何も保存しない。
async function decideRevisionAsk(
  context: RunContext,
  entries: readonly ChangeRequestEntry[],
): Promise<RevisionAsk> {
  const declines = await entryDeclinesOf(context);
  const ciEntry = entries.findIndex(({ kind }) => isCiEntryKind(kind));
  if (ciEntry < 0 || declines[ciEntry] !== undefined) {
    return { declines, ciLogs: [] };
  }
  const ciLogs =
    context.ciLogs ?? (await readFailedCiLogs(context, branchHeadOf(context)));
  if (ciLogs !== undefined) return { declines, ciLogs };
  if (isAutoCiOnly(entries)) throw noCiLogs();
  return {
    declines: entries.map((_entry, index) =>
      index === ciEntry
        ? { kind: "ci", reason: "log_unreadable" }
        : declines[index],
    ),
    ciLogs: [],
  };
}

const NOTHING_READ: RevisionAsk = { declines: [], ciLogs: [] };

// 落ちた CI のログを1つも読めなかったときの、準備の失敗。
function noCiLogs(): RunFailure {
  return new RunFailure(
    "setup_failed",
    "could not read any log of the failed CI jobs that the run was asked to fix",
  );
}

// PR のブランチの先頭。マージした実行の `base` はマージのコミットなので、衝突の解消の記録から読む。
function branchHeadOf(context: RunContext): string {
  return context.resolution?.headSha ?? context.base;
}

// PR のブランチの先頭(`head`)の、失敗したジョブのログを読む。読めたログが1つもなければ undefined。
// GitHub への問い合わせを控えている間は、読まない。回数の上限に当たったら、控える時刻を書く。
async function readFailedCiLogs(
  { deps, run, stop }: Pick<RunContext, "deps" | "run" | "stop">,
  head: string,
): Promise<readonly FailedCheckLog[] | undefined> {
  if (deps.clock.now().getTime() < deps.githubBackoff.untilMs()) {
    return undefined;
  }
  const { prNumber } = pullRequestOf(run);
  const backOffIfLimited = <T extends { readonly ok: boolean }>(
    answer: T & { readonly failure?: string },
  ): T => {
    if (answer.failure === "gh_rate_limited") {
      deps.githubBackoff.set(
        deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS,
      );
    }
    return answer;
  };
  const checks = backOffIfLimited(
    await deps.ciJobs.readHeadChecks(run.repository, prNumber),
  );
  stop.check();
  if (!checks.ok) return undefined;
  const ci = await collectFailedJobLogs(
    {
      readJobLog: async (repository, jobId) =>
        backOffIfLimited(await deps.jobLogs.readJobLog(repository, jobId)),
    },
    run.repository,
    reviewCiOf(checks.value ?? undefined, head),
  );
  stop.check();
  const logs = "logs" in ci ? ci.logs : undefined;
  return logs?.some(({ kind }) => kind === "read") === true ? logs : undefined;
}

// 中身ごとの、直さずに見送る理由。
// 組み合わせが原因の CI の修正は、既定のブランチを取り込んでいなければ、見送らせる。取り込まずに直しても、CI は通らないため。
async function entryDeclinesOf(
  context: RunContext,
): Promise<readonly (EntryDecline | undefined)[]> {
  const request = requestOf(context);
  if (
    isFindingOnly(request.entries) ||
    isAutoCiOnly(request.entries) ||
    !request.entries.some(
      (entry) => entry.finding != null || isCiEntryKind(entry.kind),
    )
  ) {
    return [];
  }
  const { deps, run } = context;
  const { prNumber } = pullRequestOf(run);
  const status = await deps.pullRequests.state(run.repository, prNumber);
  context.stop.check();
  const { reviewFindingFix, pullRequestReview, autoRun } = deps.settings.get();
  const state = {
    head: branchHeadOf(context),
    approved: status?.state === "open" ? status.approved : null,
    autoMerge: status?.state === "open" ? status.autoMerge : null,
  };
  // CI の修正のために取り込んだ準備は、直してよいことを、直前に確かめている(`mergeForCi`)。
  // 読み直せなかっただけなら、その判断を使う。見送らせると、取り込みだけが、ほかの依頼の直しに載るため。
  const trustsMerge = status === undefined && context.ciLogs !== undefined;
  const labelPresent = deps.findingHolds.labelOf(request.id) === "present";
  return request.entries.map((entry): EntryDecline | undefined => {
    if (isCiEntryKind(entry.kind)) {
      const reason =
        ciDeclineReason({
          ...state,
          ...(trustsMerge ? { approved: false, autoMerge: false } : {}),
          autoRun,
          failedHeadSha: entry.ci?.headSha,
        }) ??
        (entry.ci?.baseCombination === true && context.resolution === null
          ? "base_not_merged"
          : undefined);
      return reason && { kind: "ci", reason };
    }
    if (entry.finding == null) return undefined;
    const reason = findingDeclineReason({
      ...state,
      findingFixOn: reviewFindingFix,
      reviewOn: pullRequestReview,
      labelPresent,
      reviewedHeadSha: entry.finding.reviewedHeadSha,
    });
    return reason && { kind: "finding", reason };
  });
}

/**
 * 修正の実行で、最初に頼む仕事の文を作る。
 *
 * @param context 準備を終えた、修正の実行。
 * @param originRunId PR を作った実行の ID。本文の控えを引いて渡し、控えがあるかで、PR 前の指摘を確かめさせるかも決める。
 * @param ask 直さずに見送る理由と、落ちた CI のログ(`revisionAskOf`)。省くと、見送らせず、ログも渡さない。
 * @returns タスクと、始めた修正依頼を区切って渡す文。
 */
export async function revisionTask(
  context: RunContext,
  originRunId: string,
  ask: RevisionAsk = NOTHING_READ,
): Promise<string> {
  const request = requestOf(context);
  return revisionPrompt(
    context.item,
    request,
    context.configSha,
    () => context.deps.ids.generate(),
    conflictResolutionOf(context, request),
    ask.declines,
    await findingsToCheck(context, originRunId),
    {
      // 直す前の PR が変えた名前から集める。直しで変える名前は、まだ分からない。
      nameUses: await collectRevisedNameUses(context),
      ciLogs: ask.ciLogs,
      earlierBody: await earlierBodyOf(context, originRunId),
      screenScript: revisionScreenScriptFor(context),
      ...approvedConstraintsOf(context),
    },
  );
}

// 作業の前に渡す、ファクトリーが最後に書いた本文と、その後に変わったファイル。取り込んだ実行では、起点が取り込みのコミットなので、取り込んだ変更も入る。
// 控えがない PR は、本文を書き直させないので、渡さない。
async function earlierBodyOf(
  context: RunContext,
  originRunId: string,
): Promise<EarlierBody | undefined> {
  const current = context.deps.runs.prBodies(originRunId)[0];
  return current === undefined
    ? undefined
    : {
        current,
        since: await changedSinceBody(context, originRunId, context.base),
      };
}

// PR を作った流れの、人が承認した要件の、守る条件。設計で分けたサブタスクなら、親の守る条件も足す。要件がないか、承認していなければ空。
function approvedConstraintsOf({
  deps,
  run,
  item,
}: RunContext): Pick<
  RevisionMaterial,
  "constraints" | "inherited" | "delegatedChanges"
> {
  const { constraints, inherited = false } = findApprovedMeasure(
    deps,
    run,
    item.id,
  );
  const delegatedChanges = delegatedChangesConditionsOf(deps, run.id);
  return { constraints, inherited, delegatedChanges };
}

// 後の修正で解けたかを確かめる範囲の終わり。`head` は、検証した先頭(作業の前は、範囲の起点)である。
// 既定のブランチを取り込んだ実行では、取り込む前の PR の先頭にする。この実行のコミットは、1つのマージのコミットにまとめて push し(`commitToPush`)、PR に残らないため。
function resolvingEnd(context: RunContext, head: string): string {
  return context.resolution?.headSha ?? head;
}

// 作業の中で、後の修正で解けたかを確かめさせる PR 前の指摘。前の実行が解けたと確かめたものは、除く。
// 本文の控えがない PR は、本文を書き直させず、答えを受ける場がないので、頼まない。
// 控えは、確かめさせる指摘があるときだけ読む。
async function findingsToCheck(context: RunContext, originRunId: string) {
  const open = await openPrePrFindings(
    context,
    resolvingEnd(context, context.base),
  );
  const findings = open?.findings ?? [];
  return findings.length === 0 ||
    context.deps.runs.prBodies(originRunId).length === 0
    ? undefined
    : findings;
}

// 頼みの文に書く、衝突の扱い。衝突の解消の依頼を含まず、取り込んでもいなければ undefined。
// マージした実行(`resolution`がある)は、頼まれていない解消を載せたときも、衝突を解消させる。衝突なしに取り込めた実行は、直すものがないと伝える。
// 解消を頼まれて取り込まなかった実行は、GitHub の判断を確かめられなかったときも、解消する衝突がないものとして伝える。
function conflictResolutionOf(
  context: RunContext,
  request: ChangeRequest,
): ConflictResolution | undefined {
  if (context.resolution === null) {
    return asksToResolveConflict(request.entries)
      ? { state: "gone" }
      : undefined;
  }
  return mergedCleanly(context)
    ? { state: "merged_cleanly", base: context.base }
    : {
        state: "merged",
        base: context.base,
        conflicts: context.resolution.conflicts,
      };
}

// 修正の実行を始めた依頼。保存した答えも持つので、頼む前ではなく、使うたびに読む。
function requestOf(context: RunContext): ChangeRequest {
  const request = context.deps.changeRequests.findByRunId(context.run.id);
  if (request === undefined) {
    throw new RunFailure(
      "agent_error",
      "the change request that started the revision run is missing",
    );
  }
  return request;
}

/**
 * 修正の実行の、エージェントの作業の後を進める。検証し、依頼の中身ごとの答えを書かせて保存し、push する。
 *
 * 答えは、検証を通った後、秘密の値の走査と push の前に頼む(`recordEntryReplies`)。
 * 直しの後のコミットを、答えに反映させるため。走査か push で失敗しても、答えは残る。
 * 衝突なしに取り込めた実行の、衝突の解消の依頼の答えだけは、push の後に保存する(`recordPushedMergeReplies`)。push したと言う文だからである。
 * 答えか本文を書かせる起動が、実行の金額か時間の上限に達したときも、検証を通ったコミットは push する。答えは決まった文になり、本文は前のままにする。
 * 同じ呼び出しで、PR の本文のうち、エージェントが書いた文も、書き直させる。ファクトリーが前に書いた文(控え)を、PR を作った実行から引いて渡す。
 *
 * コミットがなく、作業ツリーが手つかずのときだけ、成功で終われる(`finishWithoutCommits`)。
 * 手つかずでなければ、コミットがないことは、これまでどおり `no_commits` の失敗である。
 * 衝突の解消の実行(衝突の印の入ったコミットの上で始めた実行)は、手つかずで終えても、成功にしない。衝突が残るため、`conflict_unresolved` の失敗にする。
 * 答えと見送りも、解消の代わりにならない。
 * 例外は、頼まれていない解消を載せた実行(`isJoinedResolution`)で、答えと見送りだけで終われる。
 * 衝突なしに取り込めた実行(`mergedCleanly`)は、コミットを足さなくても、取り込みのマージのコミットを検証して push する(`replyWithoutCommits`)。
 * 落ちた CI の修正のために取り込んだ実行だけは、取り込みで直ったと答えたときに限る。見送ったなら、push せずに終える。
 *
 * @param context 作業を終えた、修正の実行。
 * @param originRunId PR を作った実行の ID。本文の控えを引くのに使う。
 */
export async function reviseWork(
  context: RunContext,
  originRunId: string,
): Promise<void> {
  // 録画か撮影のコマンドの途中で止まった実行は、PR を作る実行と同じに、検証の前に片づける。コマンドが残した変更を、修正として扱わないため。
  await settleInterruptedRecording(context);
  await settleInterruptedScreenshots(context);
  // 落ちた CI の修正のために取り込み、何も足さなかった実行は、検証の前に答えを聞く。
  // 見送った失敗は、手元の検証でも落ちやすい。先に検証すると、見送ると決めた直しを、検証の直しとしてさせてしまうため。
  if (
    (await isMergeForCiOnly(context)) &&
    (await replyWithoutCommits(context)) === "ended"
  ) {
    return;
  }
  const verified = await verifyOrFinish(context, originRunId);
  if (verified === undefined) return;
  // ファクトリーが書いた本文(控え)は、書き直させる前に引く。人が書き換えていないかの確かめにも、同じ値を使う。
  // 先頭が新しい控えで、エージェントに渡す今の本文になる。
  const copies = context.deps.runs.prBodies(originRunId);
  // PR 前のレビューの指摘のうち、まだ解けていないものを、本文と並べて、後の修正で解けたかを答えさせる。前の実行が解けたと確かめたものは、答えがなくても記録に残す。
  const resolvingHead = resolvingEnd(context, verified.head);
  const open = await openPrePrFindings(context, resolvingHead);
  // 検証が、コミットのない実行を通すのは、衝突なしに取り込めた実行だけである。本文は書き直さない。
  if (verified.commits === "") {
    if ((await replyWithoutCommits(context)) === "ended") return;
    await publishRevision(context, verified, {
      originRunId,
      copies,
      prBody: undefined,
      limit: undefined,
      read: undefined,
      resolutions: open?.resolved ?? [],
    });
    return;
  }
  // PR ぜんたいの変更。本文に頼むテストの節と、公開(`publishRevision`)の印が、同じ一覧を使う。
  // 読めなかったときは、節を頼まずに答えを書かせる。答えは、公開の前に保存するので、ここで失敗にして、答えを失わないため。公開が、もう一度読む。
  const read = await tryReadRangeChanges(context, verified.head);
  const replied = await recordEntryReplies(context, requestOf(context), true, {
    current: copies[0] ?? null,
    since: await changedSinceBody(context, originRunId, verified.head),
    openFindings: open?.findings ?? [],
    changedTests:
      read === undefined
        ? []
        : changedTestFiles(withDeletedLines(read.changes, read.counted)),
  });
  if (endsWithoutCiFix(context, replied.kinds)) return;
  // 確かめた結果は、受けてすぐに残す。この後で止まるか失敗しても、次の実行が引き継げるようにするため。
  const resolutions = await keepLaterResolutions(
    context,
    originRunId,
    open,
    resolvingHead,
    replied.resolvedFindings,
  );
  await publishRevision(context, verified, {
    originRunId,
    copies,
    prBody: replied.prBody,
    limit: replied.limit,
    read,
    resolutions,
  });
}

// 落ちた CI の修正のために衝突なしに取り込み、エージェントが何も足さなかったか。
// ブランチを離れてコミットした実行は、手つかずに見えるので、当たらないものとする。検証が、先にブランチへ戻させる。
async function isMergeForCiOnly(context: RunContext): Promise<boolean> {
  return (
    mergedCleanly(context) &&
    mergedForCi(context.resolution, requestOf(context)) &&
    (await leftBranch(context)) === undefined &&
    (await untouched(context))
  );
}

// 作業を検証する。コミットがなく、手つかずなら、答えだけで終えて undefined を返す。
async function verifyOrFinish(
  context: RunContext,
  originRunId: string,
): Promise<Verified | undefined> {
  try {
    return await verifyWithFixes(context, {
      introduction: () => revisionTask(context, originRunId),
      // 控えがない PR は、本文を書き直させないので、頼まない。
      recheck: () => context.deps.runs.prBodies(originRunId).length > 0,
      // 検証の前に聞いた答え(取り込みだけで直った)は、直させると正しくなくなる。直しの途中で止まっても残らないよう、直させる前に消し、後で聞き直す。
      // ファクトリーが見送らせた CI の修正の答えは、直させても変わらないので、残す。
      beforeFix: () => {
        const request = requestOf(context);
        if (!mergedForCi(context.resolution, request)) return;
        context.deps.changeRequests.clearReplies(
          request.entries
            .filter((entry) => !hasCiFixDecline(entry))
            .map(({ id }) => id),
        );
      },
    });
  } catch (error) {
    if (
      error instanceof RunFailure &&
      error.kind === "no_commits" &&
      (await untouched(context))
    ) {
      // 衝突の解消の実行は、衝突の印の入ったコミット(M0)の上で始まる。何も足さずに終えるのは、衝突が残ったままである。
      // 答えや見送りで終えると、人には、頼みに答えたように見える。衝突の解消の依頼は、コミットで解消させるので、失敗にする。
      // 解消を頼まれていない実行(載せた解消と、落ちた CI の修正のための取り込み)は、答えだけを残して終える。衝突の印は残るので、次の PR の取り込みが、解消を並べるか知らせる。
      if (
        context.resolution !== null &&
        asksToResolveConflict(requestOf(context).entries)
      ) {
        throw new RunFailure(
          "conflict_unresolved",
          "the agent made no commits, so the conflicts of the merge are still in the branch",
        );
      }
      await finishWithoutCommits(context);
      return undefined;
    }
    throw error;
  }
}

// 後の修正で解けたという答えを確かめて残し、前の実行から引き継いだものと合わせて返す。
// push の前に残してよい。push しなかったコミットは、次の実行の並びにないので、使われない(`openPrePrFindings`)。
async function keepLaterResolutions(
  context: RunContext,
  originRunId: string,
  open: OpenPrePrFindings | undefined,
  head: string,
  answers: readonly LaterResolution[],
): Promise<readonly LaterResolution[]> {
  if (open === undefined) return [];
  const confirmed = await confirmLaterResolutions(context, open, head, answers);
  context.deps.prePrReviews.saveLaterResolutions(
    originRunId,
    open.reviewedHead,
    confirmed,
    context.deps.clock.now(),
  );
  return [...open.resolved, ...confirmed];
}

// 既定のブランチの取り込みだけを push する実行の、依頼の中身ごとの答えを保存する。
// 衝突の解消の依頼の答えは、push の後に保存する(`recordPushedMergeReplies`)。その依頼だけなら、ここでは何も頼まない。
// ほかの中身があれば、答えを書かせる。直したと答えた中身があれば、コミットがないのは食い違いなので、push せずに `no_commits` で失敗にする。
// 落ちた CI の修正のために取り込んだ実行では、CI の修正だけは、取り込みで直ったと答えてよい。
// その実行で、直したと答えた中身がなく、衝突の解消も頼まれていなければ、取り込みを push する理由がないので、答えだけで終え、`ended` を返す。
async function replyWithoutCommits(
  context: RunContext,
): Promise<"push" | "ended"> {
  const request = requestOf(context);
  const forCi = mergedForCi(context.resolution, request);
  const { kinds } = await recordEntryReplies(context, request, false);
  const claimsFix = request.entries.some(
    (entry, index) =>
      !isConflictEntryKind(entry.kind) &&
      !(forCi && isCiEntryKind(entry.kind)) &&
      kinds[index] === "fix",
  );
  if (claimsFix) throw new RunFailure("no_commits", FIX_WITHOUT_COMMIT_DETAIL);
  return endsWithoutCiFix(context, kinds) ? "ended" : "push";
}

// 落ちた CI の修正のために取り込んだ実行で、直したと答えた中身がなければ、push せずに、答えだけで終える。終えたら真。
// 衝突を解消したコミットがあっても、頼まれていない取り込みだけを push しないため。衝突の解消を頼まれていれば、push する。
function endsWithoutCiFix(
  context: RunContext,
  kinds: readonly ChangeRequestReplyKind[],
): boolean {
  const request = requestOf(context);
  const ending = judgeNoCommitEnding(kinds);
  if (
    ending === undefined ||
    !mergedForCi(context.resolution, request) ||
    asksToResolveConflict(request.entries)
  ) {
    return false;
  }
  // push しないので、答えだけで終えた実行と同じに、段階を実装で終える。
  setPhase(context, "implementing");
  finishAnswered(context, ending);
  return true;
}

// 作業ツリーが手つかずか。コミットがないと分かった後に、コミットしていない変更がなく、ブランチの先頭が範囲の起点のままかを見る。
// 検証が、HEAD が実行のブランチにあることを、先に確かめている。
async function untouched(context: RunContext): Promise<boolean> {
  const { git } = context.deps;
  const clean = await git.isClean(context.worktree);
  const head = await git.branchHead(
    context.run.repository,
    context.worktree,
    context.run.branch,
  );
  context.stop.check();
  return clean && head === context.base;
}

/**
 * コミットを足さなかった修正の実行を、答えだけで終わらせる。PR は更新しない。
 *
 * 次の順に進める。
 * 1. 依頼の中身ごとの答えを書かせて、保存する(`recordEntryReplies`)。形に沿った答えが得られなければ、`no_commits` で失敗にする。実行の上限に達したら、その失敗を投げる
 * 2. 答えの種類から、終わり方を決める(`judgeNoCommitEnding`)。直したと答えた中身があれば、コミットがないのは食い違いなので、`no_commits` で失敗にする
 * 3. 1つのトランザクションで、実行を成功にし、タスクを確認待ちへ戻す。理由は、すべて質問への答えなら `request_answered`、直さない中身があれば `request_declined`
 *
 * 秘密の値の走査も、push も、ファクトリーの記録の書き換えもしない。push するものがないため。
 * タスクが先に進行中から動かされていれば、実行だけを成功にする。
 *
 * @param context 作業を終えた、修正の実行。コミットも、コミットしていない変更もない。
 */
async function finishWithoutCommits(context: RunContext): Promise<void> {
  const { kinds } = await recordEntryReplies(
    context,
    requestOf(context),
    false,
  );
  const reason = judgeNoCommitEnding(kinds);
  if (reason === undefined) {
    throw new RunFailure("no_commits", FIX_WITHOUT_COMMIT_DETAIL);
  }
  finishAnswered(context, reason);
}

// 答えだけで終えた実行を、成功にして、タスクを確認待ちへ戻す。書き終えるまで await を挟まない。止めた後に、成功を書かないため。
// タスクが先に進行中から動かされていれば、実行だけを成功にする。
function finishAnswered(
  context: RunContext,
  reason: "request_answered" | "request_declined",
): void {
  context.stop.check();
  finishInReview(context, reason, context.deps.clock.now(), {
    result: "succeeded",
  });
}

// 書き直した本文を使わなかった理由。実行の失敗の詳細に残す。
const MERGE_ONLY_NOTE =
  "the pull request body was not updated: the run pushed only the merge of the default branch";
const NO_COPY_NOTE =
  "the pull request body was not updated: the factory has no copy of the body that it wrote";
const NO_BODY_NOTE =
  "the pull request body was not updated: the agent did not return a new body";
const ONLY_IMAGES_NOTE =
  "the pull request body was not updated: nothing was left of the new body without the references to the images";
// 書かせる起動が、実行の上限に達したとき。
const BODY_LIMIT_NOTES: Readonly<Record<RunLimit, string>> = {
  budget_exceeded:
    "the pull request body was not updated: the run used up the budget",
  time_exceeded:
    "the pull request body was not updated: the run used up the time limit",
};
const PROSE_EDITED_NOTE =
  "the pull request body was not updated: a person edited it after the factory wrote it";

// 書き直した本文を使うか。使うなら、ファクトリーが書いた文(`copies`)と、閉じる語を包んだ新しい文(`prose`)を持つ。
// 使わないなら、記録に書くわけ(`notice`)と、実行の失敗の詳細に残す文(`note`)を持つ。
type ProseDecision =
  | {
      readonly kind: "use";
      readonly copies: readonly string[];
      readonly prose: string;
    }
  | {
      readonly kind: "keep";
      readonly notice: ProseNotice;
      readonly note: string;
    };

// 書き直した本文を使うか決める。使うなら、走査にかけ、タスクの画像への参照を除き、閉じる語を包んだ文を返す(`publicText`)。
// 使えない理由は、取り込みだけを push する、控えがない、エージェントが返さなかった、上限を超えた、画像への参照を除くと空になった、の5つ。人が書き換えたかは、本文を読んだ後でないと分からないので、ここでは決めない。
// 走査で見つかれば `leak_found`、走査できなければ `leak_scan_failed` で失敗にする。`enterCritical` より前なので、走査の間も一時停止と中止を受ける。
async function readyProse(
  context: RunContext,
  body: {
    readonly copies: readonly string[];
    readonly prBody: string | undefined;
    readonly limit: RunLimit | undefined;
  },
  verified: Verified,
): Promise<ProseDecision> {
  const { copies, prBody, limit } = body;
  if (verified.commits === "") {
    return { kind: "keep", notice: "merge_only", note: MERGE_ONLY_NOTE };
  }
  if (copies.length === 0) {
    return { kind: "keep", notice: "no_copy", note: NO_COPY_NOTE };
  }
  if (prBody === undefined) {
    return {
      kind: "keep",
      notice: "no_body",
      note: limit === undefined ? NO_BODY_NOTE : BODY_LIMIT_NOTES[limit],
    };
  }
  if (prBody.length > PR_BODY_MAX_LENGTH) {
    return {
      kind: "keep",
      notice: "too_long",
      note: `the pull request body was not updated: the new body is ${prBody.length} characters, over the limit of ${PR_BODY_MAX_LENGTH}`,
    };
  }
  await scanPrText(context, { title: "", body: prBody });
  const prose = publicText(prBody);
  // タスクの画像への参照だけの本文は、除くと空になる。今の本文を、空の文で置き換えない。
  if (prose.trim() === "") {
    return { kind: "keep", notice: "only_images", note: ONLY_IMAGES_NOTE };
  }
  return { kind: "use", copies, prose };
}

/** PR ぜんたいの変更と、その行の数を添えた差分。 */
type RangeChanges = {
  readonly changes: readonly TreeChange[];
  readonly counted: readonly TreeDiffEntry[] | undefined;
};

// PR ぜんたいの変更(`changesBaseOf` から検証した HEAD まで)と、行の数を添えた差分を読む。変更を読めなければ、例外を投げる。
// 既定のブランチを取り込んだ実行でも、起点が取り込んだ先頭なので、取り込んだだけの変更は入らない。
async function readRangeChanges(
  context: RunContext,
  head: string,
): Promise<RangeChanges> {
  const changes = await context.deps.git.changesSince(
    context.run.repository,
    changesBaseOf(context),
    head,
  );
  return { changes, counted: await readChangeDiff(context, head) };
}

// 今の本文を書いた実行が push したコミットから、この実行の先頭(`head`)までに変わったファイルを読む。取り込んだ変更と、間に入った人のコミットも入る。
// 作業の前は範囲の起点まで、本文を書かせるときは検証した先頭までを読む。
// 時点が分からないか、差分を読めないときは undefined にする。答えは公開の前に保存するので、ここで失敗にして、答えを失わないため。
async function changedSinceBody(
  context: RunContext,
  originRunId: string,
  head: string,
): Promise<PrBodySince | undefined> {
  const { deps, run } = context;
  const written = deps.runs.prBodyHead(originRunId);
  if (written === null) return undefined;
  try {
    const changes = await deps.git.treeDiff(run.repository, written, head);
    return {
      head: written.slice(0, SHORT_SHA_LENGTH),
      paths: changes.map((change) => change.path),
    };
  } catch (error) {
    deps.logError(
      `Failed to read the changes since the body of run ${run.id}:`,
      error,
    );
    return undefined;
  }
}

// `readRangeChanges` の、失敗しない版。読めなければ、ログに残して undefined を返す。
async function tryReadRangeChanges(
  context: RunContext,
  head: string,
): Promise<RangeChanges | undefined> {
  try {
    return await readRangeChanges(context, head);
  } catch (error) {
    context.deps.logError(
      `Failed to read the changes of run ${context.run.id} before the replies:`,
      error,
    );
    return undefined;
  }
}

/**
 * 修正の実行の作業を、同じ PR に push して、確認待ちへ戻す。
 *
 * PR を作る実行の `publish` とは別の手順である。PR の題は、変えない。PR に書くコメントは、録画と画像を貼るものだけである。
 * 本文は、1回の書き換えで、次のものを変える(`withRefreshedProse`、`withRecord`)。
 * - 末尾の、ファクトリーの記録の折りたたみ
 * - 記録の前の文の閉じる語の包み
 * - 記録の前の、エージェントが書いた文。エージェントが書き直した本文を返し、人が書き換えていないときだけ、置き換える
 *
 * 書き直した本文を使わないとき(取り込みだけを push した、返さなかった、上限を超えた、控えがない、人が書き換えた)は、文は前のまま残し、そのことを実行の失敗の詳細に残す。実行は成功にする。
 * 書き直した本文は、PR を作るときと同じに、秘密の値の走査にかけ、閉じる語を包む。走査で見つかれば `leak_found`、走査できなければ `leak_scan_failed` にする。
 *
 * 次の順に進める。
 * 1. 範囲の起点(`base_sha`)の後から検証した HEAD までを、秘密の値の走査にかける。見つかれば `leak_found`、走査できなければ `leak_scan_failed`
 * 2. push の向き先を確かめ、範囲の起点の後の差分が CI のファイルに触れるときは、実行を一時停止にする(`publish` と同じ決まり)
 * 3. PR がまだ開いているかを確かめる。開いていなければ `publish_failed`。人が今頼んでいない依頼(`needsReviewStateCheck`)は、承認も自動マージもないことも確かめる。違うか読めなければ `review_state_unsafe`
 *    - 頼まれていない衝突の解消か、落ちた CI の修正のための取り込みだけを push するところなら、違うか読めないときに、push せず、答えだけで成功にする(`endsBeforePush`)
 * 4. 書き直した本文を使えるかを決め、使えるなら走査にかける
 * 5. ブランチと作業ツリーが、検証した時から変わっていないかを確かめる
 *    - 設定に `recording.comment` があれば、その後に、直した後の画面を録って撮り(`captureRevision`)、3 の確かめをもう一度行う
 * 6. 検証したコミットを push する。強制はしない。通らなければ `publish_failed`
 *    - 注意が必要な変更の印と、変更の要約は、5 の後の push の直前に決める。コミットの閉じる語の参照も、そこで読む
 *    - 衝突なしに取り込めた実行(`mergedCleanly`)は、通った直後に、衝突の解消の依頼の答えを保存する
 * 7. 本文を書き換える。記録は、`changesBaseOf` から HEAD までの変更で書く。書き換えられなくても、実行は成功にする
 *    - 文を置き換えるつもりのときは、書く前に、その文を控えとして実行に書く。書かなかったと分かったときは、消す
 *    - 文を置き換えなかったときは、記録に、そのわけの1行を書く(`proseNoticeLine`)
 *    - その後に、録画と画像を、PR のコメントに貼る(`postCaptureComment`)。貼れなくても、実行は成功にする
 * 8. 1つのトランザクションで、実行を成功にし、タスクを確認待ちへ戻す。理由は `pr_updated` で、頼まれていない衝突の解消だけを push したときは、答えの終わり方である(`publishedReason`)
 *
 * 本文の書き換え(7)は、タスクを確認待ちへ戻す(8)より前に済む。確認待ちへ戻った後に始まる再レビューが、書き換えた後の本文を読むため。
 *
 * @param context 検証を通った、修正の実行。
 * @param verified 検証の結果。
 * @param body 本文の書き直し。`resolutions` は、後の修正で解けたと確かめた PR 前の指摘で、前の実行から引き継いだものを含む。なければ空。`originRunId` は PR を作った実行の ID、`copies` はファクトリーが書いた文(新しい順。なければ空)、`prBody` はエージェントが返した、書き直した本文(返さなければ undefined)、`limit` は書かせる起動が達した上限(達しなければ undefined)、`read` は答えを頼む前に読んだ、PR ぜんたいの変更(`changesBaseOf` から検証した HEAD まで。注意が必要な変更の印を決める)。読めなかったときは undefined で、公開が読み直す。
 */
async function publishRevision(
  context: RunContext,
  verified: Verified,
  body: {
    readonly originRunId: string;
    readonly copies: readonly string[];
    readonly prBody: string | undefined;
    readonly limit: RunLimit | undefined;
    readonly read: RangeChanges | undefined;
    readonly resolutions: readonly LaterResolution[];
  },
): Promise<void> {
  const { deps, run } = context;
  const { prNumber } = pullRequestOf(run);
  context.stop.check();
  setPhase(context, "publishing");
  await dropOutdatedScreenshots(context, verified.head);
  await scanForLeaks(context, verified.head);
  // 答えを頼む前に読めていれば、その値を使う。読めなかったときは、ここで読み直す。
  const { changes, counted } =
    body.read ?? (await readRangeChanges(context, verified.head));
  // 飛ばす書き方を足したテストのファイルと足した依存は、差分を読んだ直後に読む。push の直前に待つことを増やさないため。
  const { skippedTests, contents, dependencies } =
    await readScansAndDependencies(context, verified.head, {
      counted,
      changes,
    });
  const { added, links } = await readPushScope(context, verified.head, changes);
  await checkBeforePush(context, verified.head, ciFilePaths(added, links));
  // 書き直した本文を使えるかを、走査と同じく、push の前に決める。決めた理由は、実行の失敗の詳細に残す。
  const refresh = await readyProse(context, body, verified);
  // 書き直した本文を使うときは、その文のコマンドと主張を、記録と照らす。記録するだけで、止める合図のほかは、この後の流れを変えない。
  // 照らす間に、道具を持たない新しいセッションを、1回だけ起動する。
  // 使わないときは、起動せず、本文は前のままなので、前の実行の結果を引き継ぐ(下の `carriedClaims`)。
  const claims =
    refresh.kind === "use"
      ? await checkBodyClaims(context, {
          body: refresh.prose,
          standIn: false,
          verified,
          files: counted,
        })
      : undefined;
  // 本文の確認(新しいセッションを起こす、3分までかかる確かめ)を先に済ませ、PR の状態は、その後に読む。
  // 確かめの間に、人が承認するか、自動マージを設定することがある。ファクトリーが並べた依頼は、push の直前の状態で確かめる。
  const request = requestOf(context);
  const endsHere = async () =>
    endsBeforePush(context, request, await stateBeforePush(context, prNumber));
  if (await endsHere()) return;
  const carriedClaims = carriedClaimCheck(context, body.originRunId);
  await ensureVerifiedBranch(context, verified);
  // PR に貼る設定なら、直した後の画面を録って撮る。数分かかりうるので、行ったときは、PR の状態を読み直す。
  const captured = await captureRevision(
    context,
    verified.head,
    added.map(({ path }) => path),
  );
  if (captured && (await endsHere())) return;
  const captures = captured
    ? await prepareCaptureComment(context, verified.head)
    : undefined;
  // 衝突の解消の実行は、承認と確かめがすべて済んだ今、検証した木で、きれいなマージのコミットを作る。push するのは、そのコミットだけである。
  const toPush = await commitToPush(context, verified.head);
  // コミットのメッセージの閉じる語は、PR ぜんたい(`changesBaseOf` から検証した HEAD まで)から読む。マージの後に閉じるのは、このコミットだけではないため。
  // 今の本文が Issue を閉じるかは、本文を読んだ後に分かるので、閉じるときと閉じないときの2通りで読み、読んだ後に選ぶ。
  // 文を置き換えるときは、足す行(`refreshedLines`)で選ぶ。置き換えないときは、今の本文に閉じる行があるか(`closesInBody`)で選ぶ。
  const closingReadings = await readCommitClosingReadings(
    deps,
    run,
    context.item.effectiveProductId,
    changesBaseOf(context),
    verified.head,
  );
  context.stop.check();
  // 要約は、読んだ先頭(`verified.head`)から作る。既定のブランチを取り込んだ実行では、push するコミットと違うが、木は同じである(`commitToPush`)。
  const decide = (closingReferences: CommitClosingRead) =>
    decideFlags(verified, {
      flagChanges: withDeletedLines(changes, counted),
      counted,
      ciPaths: ciFilePaths(changes, links),
      closingReferences,
      skippedTests,
      contents,
    });
  const decisions = {
    closing: decide(closingReadings.closing),
    keepingOpen: decide(closingReadings.keepingOpen),
  };
  // 記録の指摘の節は、エージェントが書いた文を含む。push の前に、節の文を走査する(`prePrFixRecord`)。
  const fix = await prePrFixRecord(context, verified.head, body.resolutions);
  const missingTemplate = await missingTemplatePath(context);
  // ここからタスクを確認待ちへ戻すまでは、一時停止と中止を受けない。push した後に、実行を止めないため。
  context.stop.enterCritical();
  const pushed = await deps.pullRequests.push({
    fullName: run.repository,
    branch: run.branch,
    sha: toPush,
  });
  if (!pushed.ok) throw new RunFailure("publish_failed", pushed.detail);
  recordPushedMergeReplies(context, request);
  // push したので、PR は、もう衝突していない。GitHub は、push の直後は計算を終えず、`unknown` を答えるので、待たずに印を外す。
  if (context.resolution !== null && context.runKind.kind === "revision") {
    deps.pullRequestConflicts.set(context.runKind.originRunId, false);
  }
  // 記録は2通り作る。文を置き換えるときは、わけの1行がない記録。置き換えないときは、わけの1行がある記録。
  // 人が書き換えたかは、本文を読んだ後に分かるので、どちらを書くかは、読んだ後に決まる(`withRefreshedProse`)。
  // 本文の主張の確認は、置き換えるときは、この実行が確かめた結果。置き換えないときは、前の実行の結果のうち、引用が今の本文に残るものである。
  // 今の本文は、読んだ後でないと分からないので、置き換えない記録は、本文を受けて作る。
  const recordsFor = (
    { flags }: (typeof decisions)["closing"],
    current: string,
  ) => ({
    replaced: factoryRecord(context, verified, flags, dependencies, {
      claims:
        claims === undefined ? undefined : { check: claims, carried: false },
      fix,
      missingTemplate,
    }),
    kept: factoryRecord(context, verified, flags, dependencies, {
      fix,
      missingTemplate,
      notice: refresh.kind === "keep" ? refresh.notice : "edited",
      claims:
        carriedClaims === undefined
          ? undefined
          : {
              check: carriedOver(carriedClaims, proseBeforeRecord(current)),
              carried: true,
            },
    }),
  });
  const recordsOf = (current: string) =>
    recordsFor(decisionFor(current), current);
  const closing = factoryClosingLines(context);
  // PR を作るときに、閉じずに参照する行を足していれば、その行も、ファクトリーの行として比べる。
  const referring = factoryClosingLines(context, false);
  // 書く本文が Issue を閉じなければ、コミットのメッセージの、その Issue を閉じる語も、印に出す。
  // 本文を読めずに書かなかったときは、閉じるときの印と要約を、実行に残す。
  let decided = decisions.closing;
  const decisionFor = (current: string) => {
    const lines =
      refresh.kind === "use"
        ? refreshedLines(current, refresh, closing, referring)
        : undefined;
    const closes =
      lines === undefined ? closesInBody(current, closing) : lines === closing;
    decided = closes ? decisions.closing : decisions.keepingOpen;
    return decided;
  };
  // 書き込みの結果が分からなくなっても(時間切れ、実行が途中で止まる)、置き換えるつもりの文を、書く前に実行に残す。
  // 次の修正の実行が、GitHub にある文を、人が書き換えた文と取り違えないため(`prBodies`)。
  if (refresh.kind === "use") {
    deps.runs.update(run.id, { prBody: refresh.prose });
  }
  // 書き換えられなくても、push は済んでいるので、成功にして確認待ちへ戻し、そのことだけを残す。
  // 本文は、読んだ後に、1回だけ書く。文を置き換えるかは、読んだ本文で決める(`withRefreshedProse`)。
  let replaced = false;
  const rewritten = await deps.pullRequests.rewriteBody({
    fullName: run.repository,
    number: prNumber,
    rewrite: (current) => {
      if (refresh.kind === "keep") {
        return withRecord(current, recordsOf(current).kept, closing);
      }
      const result = withRefreshedProse(
        current,
        refresh,
        recordsOf(current),
        closing,
        referring,
      );
      replaced = result.replaced;
      return result.body;
    },
  });
  const notes: string[] = refresh.kind === "keep" ? [refresh.note] : [];
  if (!rewritten.ok) {
    notes.push(`could not rewrite the factory record: ${rewritten.detail}`);
  } else if (refresh.kind === "use" && !replaced) {
    notes.push(PROSE_EDITED_NOTE);
  }
  // 文を書かなかったと分かったときは、残した文を消す。書いたかどうか分からないとき(`unconfirmed`)は、残す。
  // 残しても、人の書き換えとは取り違えないが、次の実行に渡す今の本文が、GitHub と違うことがある。
  if (
    refresh.kind === "use" &&
    !(rewritten.ok && replaced) &&
    rewritten.unconfirmed !== true
  ) {
    deps.runs.update(run.id, { prBody: null });
    // 確かめた文を、PR に書かなかったので、その結果は保存しない。前の試みの結果が残っていれば、消す。
    forgetClaimCheck(context);
  } else if (claims !== undefined) {
    // 確かめた文を、PR に書いたか、書いたかもしれないので、結果を保存する。
    // 書く前に保存しないのは、書く前に失敗した実行の結果を、次の修正の実行が、PR の本文の結果として引き継がないため。
    saveClaimCheck(context, claims);
  }
  // 直した後の録画と画像を貼れなくても、push は済んでいるので、成功にする。
  notes.push(
    ...(await postCaptureComment(context, captures, {
      number: prNumber,
      sha: toPush,
    })),
  );
  const finishedAt = deps.clock.now();
  const { summary } = decided;
  const succeeded: RunChanges = {
    result: "succeeded",
    // GitHub のコメントの受け取りが、PR の先頭と照らす、ファクトリーが最後に push したコミット。
    // 衝突の解消の実行は、検証したコミットではなく、きれいなマージのコミットである。
    pushedSha: toPush,
    ...(summary === undefined ? {} : { changeSummary: summary }),
    ...(notes.length === 0 ? {} : { failureDetail: notes.join("\n\n") }),
  };
  // PR は更新したので、タスクが先に動かされていても、実行は成功にし、そのことだけを残す。
  finishInReview(
    context,
    publishedReason(context, request),
    finishedAt,
    succeeded,
    notes,
  );
  if (toPush !== verified.head) await moveToPushed(context, toPush);
}

// push の直前の PR の状態を読む。読めないか、開いていなければ、公開の失敗にする。
async function stateBeforePush(
  { deps, run, stop }: RunContext,
  prNumber: number,
): Promise<OpenPullRequestStatus> {
  const status = await deps.pullRequests.state(run.repository, prNumber);
  stop.check();
  if (status === undefined || status.state !== "open") {
    throw new RunFailure(
      "publish_failed",
      status === undefined
        ? `could not read the state of pull request #${prNumber}`
        : `pull request #${prNumber} is no longer open (${status.state})`,
    );
  }
  return status;
}

// 始めるときに確かめた後も、承認と自動マージは変わりうるので、push の前に、もう一度確かめる。push せずに実行を終えたら true。
// 頼まれていない衝突の解消か、落ちた CI の修正のための取り込みだけを push する実行は、push せずに、答えだけで終える(`endingWithoutPush`)。依頼への答えにコミットは要らず、承認済みの PR に足すコミットは誰も頼んでいないため。ファクトリーが並べた指摘だけの依頼も、すべて見送れば、ここに入る。
// ファクトリーが並べた依頼で、解消か直しを push するものは、失敗にする。
// 人が頼んだ直しがある実行は、止めない。解消と直しは1つの木で検証したので、解消だけを外せず、止めると直しも失うため。
function endsBeforePush(
  context: RunContext,
  request: ChangeRequest,
  status: OpenPullRequestStatus,
): boolean {
  const { deps, run } = context;
  const { prNumber } = pullRequestOf(run);
  const reason = endingWithoutPush(context, request);
  if (reason === undefined) {
    if (needsReviewStateCheck(request)) {
      rejectUnsafeReviewState(
        prNumber,
        request,
        status,
        asksToResolveConflict(request.entries)
          ? "push the resolution"
          : "push the fix",
      );
    }
    return false;
  }
  const problems = unsafeReviewProblems(status);
  if (problems.length === 0) return false;
  deps.log(
    `Run ${run.id} ends with its replies and does not push the merge that nobody asked for, because pull request #${prNumber} ${problems.join(" and ")}`,
  );
  // push しないので、答えだけで終えた実行と同じに、段階を実装で終える。
  setPhase(context, "implementing");
  clearCiFixReplies(context, request);
  finishAnswered(context, reason);
  return true;
}

// 人が頼んだ直しも解消もなく、push しなくても依頼に答えたことになる実行の、終わり方。push しないと頼みを果たせなければ undefined。
// 落ちた CI の修正のために取り込んだ実行では、CI の修正を除いた答えで決める。CI の修正は、誰も頼んでいないため。
// ファクトリーが並べた中身だけの依頼は、CI の修正を push するなら、答えるべき人の依頼がないので、当たらない。
function endingWithoutPush(
  context: RunContext,
  request: ChangeRequest,
): NoCommitEnding | undefined {
  if (!mergedForCi(context.resolution, request)) {
    const reason = publishedReason(context, request);
    return reason === "pr_updated" ? undefined : reason;
  }
  if (isFactoryOnlyRequest(request) || asksToResolveConflict(request.entries)) {
    return undefined;
  }
  return judgeNoCommitEnding(
    request.entries.flatMap(({ kind, reply }) =>
      isCiEntryKind(kind) || reply === null ? [] : [reply.kind],
    ),
  );
}

// push しなかった CI の修正に、直したという答えを残さない。
function clearCiFixReplies(context: RunContext, request: ChangeRequest): void {
  const fixed = request.entries.filter(
    ({ kind, reply }) => isCiEntryKind(kind) && reply?.kind === "fix",
  );
  if (fixed.length === 0) return;
  context.deps.changeRequests.clearReplies(fixed.map(({ id }) => id));
}

// push した実行を確認待ちへ戻す理由。
// 頼まれていない衝突の解消だけを push し、依頼には答えか見送りだけを返した実行は、push しなかったときと同じ理由(`judgeNoCommitEnding`)にする。
// 載せた解消で、人の修正依頼の数え方と、答えたことの通知を変えないため。
function publishedReason(
  context: RunContext,
  request: ChangeRequest,
): "pr_updated" | NoCommitEnding {
  if (!isJoinedResolution(context.resolution, request)) return "pr_updated";
  const kinds = requestOf(context)
    .entries.map(({ reply }) => reply)
    .filter((reply) => reply !== null)
    .map(({ kind }) => kind);
  return judgeNoCommitEnding(kinds) ?? "pr_updated";
}

// 本文の、記録の前の文が、ファクトリーの閉じる行を、行のまま持つか。ファクトリーの Issue がなければ、閉じるものとする(2通りの読みが同じになるため)。
// 文を置き換えないときに使う。閉じる行のほかの閉じる語を包む(`withRecord`)ので、書き換えた本文も、同じ答えになる。
// 文を置き換えるときは、足す行(`refreshedLines`)で決める。行の比べ方は、`neutraliseClosingKeywords` と同じである。
function closesInBody(current: string, closing: readonly string[]): boolean {
  if (closing.length === 0) return true;
  return proseBeforeRecord(current)
    .split("\n")
    .some((line) => closing.includes(line.replace(/\r$/, "")));
}

// push するコミットを決める。衝突の解消の実行は、検証したコミット(H)の木で、きれいなマージのコミット(M)を作る。
// 第1の親は準備が実行に書いた PR の先頭、第2の親は既定のブランチの先頭である。題と作者は、エージェントの文を含まない。
// 日時は、実行を始めた時刻で決める。やり直しても、同じコミットになる。木が H と同じことは、作るときに確かめる。
// 作者は、準備(再開のときは再開)で読んだ値である。作ったコミットのオブジェクトは、push の前に走査する。
// 衝突の解消の実行でなければ、検証したコミットのまま。人が GitHub で「ブランチを最新にする」で入れたマージは、ここを通らない。
async function commitToPush(
  context: RunContext,
  head: string,
): Promise<string> {
  const { deps, run, resolution, defaultBranch } = context;
  if (resolution === null) return head;
  if (defaultBranch === null) {
    throw new RunFailure(
      "publish_failed",
      "the conflict resolution run does not know the default branch that it merged",
    );
  }
  let sealed: string;
  try {
    sealed = await deps.git.sealMerge(run.repository, {
      head,
      previousHead: resolution.headSha,
      target: resolution.targetSha,
      defaultBranch,
      branch: run.branch,
      signature: commitSignatureOf(run),
      author: resolution.identity,
      at: run.startedAt,
    });
  } catch (error) {
    context.stop.check();
    throw new RunFailure(
      "publish_failed",
      `could not make the merge commit: ${String(error)}`,
    );
  }
  // 作ったコミットのオブジェクトは、範囲の走査に入らない。作者の値を含むので、push の前に、文として走査する。
  await scanMergeCommitObject(context, sealed);
  return sealed;
}

// push したきれいなマージのコミットへ、作業のフォルダとブランチを動かす。成功を書いた後に行い、できなくても、実行は成功のままにする。
// 書く前に動かすと、止まったときに、ブランチが範囲の起点の子孫でなくなり、再開が履歴の書き換えとみなすため。
// 動かせなくても、次の修正の実行の準備が、origin の PR のブランチの先頭へ、作業のフォルダを揃える。
async function moveToPushed(context: RunContext, sha: string): Promise<void> {
  const { deps, run } = context;
  try {
    await deps.git.restoreWorktree(
      run.repository,
      context.worktree,
      run.branch,
      sha,
    );
  } catch (error) {
    deps.logError(
      `Failed to move the worktree of run ${run.id} to the merge commit that it pushed:`,
      error,
    );
  }
}

/**
 * 修正の実行の失敗を書く。PR を作る実行の失敗(`fail`)とは違い、開いた PR と作業のフォルダを残す。
 *
 * 次の順に進める。
 * 1. 作業のフォルダがあれば、範囲の起点からの差分を patch に残す
 * 2. patch を書けたら、作業のフォルダを範囲の起点に戻す。次の修正の実行の準備が、改めて揃えるので、戻せなくてもよい
 * 3. 実行を失敗にし、タスクを確認待ちへ戻す。失敗の種類を、履歴の理由にする。タスクは、失敗にしない
 *
 * patch を書けなければ、作業を失わないよう、作業のフォルダは戻さない。
 * タスクが進行中でなければ(ほかの状態へ移った)、実行だけを失敗にする。
 *
 * @param deps ports。
 * @param run 失敗した、修正の実行。
 * @param workspace 準備で決まった作業のフォルダと、範囲の起点。準備を終えていなければ null。
 * @param failure 失敗の種類と詳細。
 */
export async function failRevision(
  deps: RunWorkItemDeps,
  run: Run,
  workspace: Workspace,
  failure: RunFailure,
): Promise<void> {
  let detail = failure.message;
  if (workspace !== null) {
    try {
      await deps.git.writePatch(
        workspace.worktree,
        workspace.base,
        `${deps.dirs.runs}/${run.id}/changes.patch`,
      );
      await deps.git.restoreWorktree(
        run.repository,
        workspace.worktree,
        run.branch,
        workspace.base,
      );
    } catch (error) {
      detail += `\n\ncleanup failed: ${String(error)}`;
    }
  }
  const finishedAt = deps.clock.now();
  const failed = failureChanges(failure, detail, finishedAt);
  if (!moveToInReview({ deps, run }, failure.kind, finishedAt, failed)) {
    deps.runs.update(run.id, failed);
  }
}
