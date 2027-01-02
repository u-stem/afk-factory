import { fillCallTotalsOfRun } from "@/server/application/fill-call-totals";
import {
  currentRedosOf,
  findCurrentDesignOfFlow,
} from "@/server/application/gate-document-records";
import { gatherFacts } from "@/server/application/input-request-facts";
import { NameOnly } from "@/server/application/loggable-error";
import { writeMockupFile } from "@/server/application/mockup-file";
import { mockupPlan } from "@/server/application/mockup-prompts";
import { ExtensionWriteError } from "@/server/application/ports/extension-store";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { reviewDesignOf } from "@/server/application/review-design";
import { writeReviewScreens } from "@/server/application/review-screens";
import { readRunKind } from "@/server/application/run-kind";
import { agentLogPath, workTreePath } from "@/server/application/run-paths";
import { readRunSettings } from "@/server/application/run-settings";
import { createAgentSessions } from "@/server/application/run-work-item-agent";
import { taskConditionsOf } from "@/server/application/run-work-item-conditions";
import {
  type ConflictResolutionContext,
  currentPhase,
  GateReached,
  type PinnedExtension,
  PullRequestClosed,
  PullRequestTaken,
  type RunContext,
  RunFailure,
  RunPaused,
  type RunWorkItemDeps,
  SessionCapReached,
  setPhase,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import { designPlan } from "@/server/application/run-work-item-design-prompts";
import { settleInterruptedFix } from "@/server/application/run-work-item-fix-findings";
import {
  failureChanges,
  pinnedExtension,
  type PreparedRun,
  readConfig,
  type RunFlow,
  type Workspace,
} from "@/server/application/run-work-item-flow";
import {
  assertDocumentAffordable,
  documentsWrittenBy,
  holdForReview,
  writeDocumentBeforeImplementing,
} from "@/server/application/run-work-item-gate-document";
import type { PlannedDocument } from "@/server/application/run-work-item-gate-prompts";
import {
  clearRunImages,
  writeRunImages,
} from "@/server/application/run-work-item-images";
import {
  investigate,
  readOptionalConfig,
} from "@/server/application/run-work-item-investigation";
import { investigationPrompt } from "@/server/application/run-work-item-investigation-prompts";
import { failMockupRevision } from "@/server/application/run-work-item-mockup";
import { settleInterruptedMutation } from "@/server/application/run-work-item-mutation";
import { collectAuditedNameUses } from "@/server/application/run-work-item-name-uses";
import {
  parentPlan,
  UNREADABLE_PARENT_PLAN,
} from "@/server/application/run-work-item-parent-prompts";
import {
  preparePlace,
  reopenPlace,
} from "@/server/application/run-work-item-place";
import {
  continuationPrompt,
  CONTINUE_PROMPT,
  implementPrompt,
  withFailedPreparation,
} from "@/server/application/run-work-item-prompts";
import {
  publish,
  writePrText,
} from "@/server/application/run-work-item-publish";
import {
  recordingScriptFor,
  settleInterruptedRecording,
} from "@/server/application/run-work-item-recording";
import { requirementsPlan } from "@/server/application/run-work-item-requirements-prompts";
import {
  prepareReview,
  reopenReview,
  reviewPullRequest,
  reviewTargetOf,
} from "@/server/application/run-work-item-review";
import {
  rereviewPrompt,
  reviewPrompt,
  shownPreviousFindings,
} from "@/server/application/run-work-item-review-prompts";
import {
  endsWithoutAgent,
  failRevision,
  finishConflictGone,
  prepareBase,
  prepareRevision,
  reviseWork,
  type RevisionAsk,
  revisionAskOf,
  revisionTask,
  startsAtVerification,
} from "@/server/application/run-work-item-revise";
import { lookAfterWork } from "@/server/application/run-work-item-screen-look";
import {
  screenshotScriptFor,
  settleInterruptedScreenshots,
} from "@/server/application/run-work-item-screenshots";
import { writeSetupPrText } from "@/server/application/run-work-item-setup-pr";
import { setupPrompt } from "@/server/application/run-work-item-setup-prompts";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import { verifyWithFixes } from "@/server/application/run-work-item-verify";
import { sessionChoiceOf } from "@/server/application/session-choice";
import { withParentBackground } from "@/server/application/split-child-request";
import { findSplitParentRecords } from "@/server/application/split-parent-records";
import { codexGapsOf } from "@/server/domain/codex-gap";
import { isCodexModel } from "@/server/domain/codex-model";
import { commitSignatureOf } from "@/server/domain/commit-signature";
import { CONFIG_PATH } from "@/server/domain/config-rules";
import {
  type ExtensionError,
  type ExtensionStage,
  instructionsOnly,
  type MergedExtensions,
  mergeExtensions,
  projectExtensionNames,
  serverWithHeadersHelper,
  type StageExtensions,
} from "@/server/domain/extension";
import {
  boundIssues,
  type ExtensionIssue,
  extensionIssueText,
} from "@/server/domain/extension-issue";
import {
  documentsOf,
  type FlowPattern,
  patternOfRun,
} from "@/server/domain/flow-pattern";
import {
  byDocument,
  documentApproved,
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import type { GitIdentity } from "@/server/domain/git-identity";
import {
  type InputRequest,
  toAgentMessage,
} from "@/server/domain/input-request";
import {
  finishedPreparing,
  isParkableStop,
  isRevision,
  rangeBaseOf,
  workTreeOwnerId,
} from "@/server/domain/run";
import { ON_MAC } from "@/server/domain/run-place";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";
import {
  limitStopOfFailure,
  stageLimitsOf,
} from "@/server/domain/stage-limits";
import { flowOf, followsPullRequest } from "@/server/domain/work-item";

export type RunWorkItem = (runId: string) => Promise<void>;

const NOT_RUNNING_DETAIL = "the work item is not running";

/**
 * 着手した実行を、準備から PR の作成まで進めるユースケースを作る。
 *
 * 段階を順に実行に書く。準備、拡張、実装、検証と直し、PR の本文、push と PR の順に進める。
 * 調査のタスクは、検証と PR を通らず、結果の文を残して確認待ちで終わる(`run-work-item-investigation.ts`)。
 * レビューのタスクも、検証と PR を通らず、結果の文を残して確認待ちで終わる(`run-work-item-review.ts`)。PR の先頭のコミットを取り出して読む。GitHub への投稿は、この実行の後に、別の見張りが行う(`post-pull-request-reviews.ts`)。
 * 初期設定のタスクも同じ順に進む。違うのは次の3つである(`run-work-item-setup.ts`)。
 * - 設定のファイルを読まず、`setup` を流さずに、準備を終える
 * - 実装の頼みと PR の本文の頼みが、初期設定のものになる
 * - 検証が、エージェントの書いた設定を読んで、その `setup` と `checks` を流す
 * 一時停止から再開した実行は、止まった段階から続ける。準備を終えた実行は、worktree と着手のコミットを引き継ぎ、setup を流し直さない。例外は、VM を作り直したときである(`reopenPlace`)。
 * 再開は、エージェントを起こす前にネットワークに出ない。PR の向き先は、準備のときに実行に書いてある。例外は、レビューの実行が、CI の結果を読み直すときである(`reopenReview`)。
 * 時間と金額の上限は、流れを始めるたびに、タスクのプロダクトの上書きと全体の設定から読む。再開の前に上限を変えれば、再開した流れに効く。
 * どの手順で失敗しても、差分を patch に残して worktree を消し、実行とタスクを失敗にする。
 * patch を書けた後に worktree を消せなければ、片付けの予定に残す。
 * 予期しない例外も `agent_error` の失敗にする。流れが止まったまま、進行中で残らないようにするため。
 * 失敗は例外にせず、実行に書く。例外を投げるのは、実行とタスクの保存先が投げたときだけ。
 * 利用者が止めた(一時停止か中止の)流れは、何も書かずに抜ける。止めた側が、状態を書いてある。
 * 利用の上限に達したら、失敗にせず一時停止にし、知らされた解除の時刻を残す。
 * push の直前の確かめで止めたときも、失敗にせず一時停止にする(`publish`)。
 * 失敗か利用の上限の一時停止を書き始めた後と、push を始めた後は、止められない。
 *
 * 確認待ちの PR を直す修正の実行も、同じ入口から進める。違うのは、次の点である(`run-work-item-revise.ts`)。
 * - 準備は、PR のブランチの先頭を origin から読み、PR を作った実行の worktree をそこへ揃える。ブランチが食い違っていれば、エージェントを起こさずに失敗にする
 * - 実装の頼みは、修正依頼を区切って渡すものになる
 * - 検証、走査、CI のファイルの検出は、始めたときの PR の先頭の後から行う
 * - PR を作らず、同じ PR のブランチに push し、ファクトリーの記録だけを書き換える
 * - 検証を通った後に、依頼の中身ごとの答えを書かせる。コミットがなく、作業ツリーが手つかずなら、答えだけで成功にできる
 * - どの失敗でも、開いた PR と worktree を残し、タスクを確認待ちへ戻す。タスクを失敗にしない
 *
 * @param deps ports と、`main.ts` が渡す infrastructure の値。
 * @returns 実行の ID を受け取り、終わるまで進める関数。実行が進行中でなければ、何もしない。
 *   タスクが進行中でないか、消してあれば、実行を `agent_error` の失敗にする。
 */
export function createRunWorkItem(deps: RunWorkItemDeps): RunWorkItem {
  return async (runId) => {
    const run = deps.runs.findById(runId);
    if (run?.result !== "running") return;
    // 実行が使う設定。実行を始めたときに1回だけ読む。設定は途中で変わりうるが、実行は始めの値で数える。金額の上限も、この値を止まりに残す。
    // 時間と金額の上限は、タスクの効いているプロダクトが上書きしていれば、その値である(`readRunSettings`)。
    // 消したプロダクトの上書きは使わない。画面と API は、そのタスクのプロダクトを未定と見せるため。
    const item = deps.workItems.findById(run.workItemId);
    const settings = readRunSettings(deps, item?.effectiveProductId ?? null);
    const stop = deps.control.begin(run.id);
    // サーバーが落ちた実行の再開では、落ちた起動の集計が残っている。最初の起動より前なので、動いている起動はない。
    fillCallTotalsOfRun(deps, run.id);
    const workspace: { current: Workspace } = { current: null };
    const lastMessage: { current: string | null } = { current: null };
    try {
      if (item?.status !== "running") {
        throw new RunFailure("agent_error", NOT_RUNNING_DETAIL);
      }
      const flow: RunFlow = {
        deps,
        run,
        runKind: readRunKind(deps, run),
        item: withParentBackground(deps, item),
        stop,
        settings,
        workspace,
        place: { current: ON_MAC },
        lastMessage,
      };
      // 準備を終えた実行は、続きから進める。準備の途中で止まった実行は、準備からやり直す。
      const context = finishedPreparing(run)
        ? await reopen(flow, run.startSha)
        : await prepareFromScratch(flow);
      await work(context);
    } catch (error) {
      // 止めた側(一時停止と中止)が、実行とタスクの状態を書いてある。worktree は、再開できるよう残す。
      if (stop.signal.aborted) return;
      // 失敗を書き終えるまで、一時停止と中止を受けない。片付けの途中で止められると、実行は失敗、タスクは一時停止か中止のまま残るため。
      // 合図を確かめた直後で、間に await がないので、ここでは投げない。
      stop.enterCritical();
      // 終わりを取った後なので、利用者の一時停止と中止は、一時停止を書き終えるまで 409 になる。
      await settle(
        deps,
        run,
        workspace.current,
        { lastMessage: lastMessage.current, budgetUsd: settings.budgetUsd },
        error,
      );
    } finally {
      // 流れの登録を消す前に消す。後にすると、次の流れが書いた画像を消しうるため。
      await clearRunImages(deps, run.id);
      stop.end();
      // 起動の終わりに書けなかった集計を拾う。流れの起動は、すべて終わっている。
      fillCallTotalsOfRun(deps, run.id);
    }
  };
}

// 準備を終えていない実行を、種類に合わせて準備する。
// 修正の実行の準備は、毎回、PR のブランチの先頭から始める(`prepareRevision`)。
// 入力待ちから続けた実行と、文書のやり直しで足した実行の準備は、止まった実行の作業のフォルダを開くだけである(`prepareContinuation`)。
async function prepareFromScratch(flow: RunFlow): Promise<RunContext> {
  const { runKind } = flow;
  switch (runKind.kind) {
    case "revision":
      return prepareRevision(flow, runKind.originRunId, (prepared) =>
        openSession(flow, prepared),
      );
    case "continuation":
    case "gate_redo":
      return prepareContinuation(flow);
    case "new":
      return prepare(flow);
  }
}

async function prepare(flow: RunFlow): Promise<RunContext> {
  // レビューのタスクは、PR の先頭のコミットを取り出す準備をする。`setup` は、動かしてよいと判断した後に流す。
  if (patternOfRun(flow.run, flow.item.kind) === "review") {
    return openSession(flow, await prepareReview(flow));
  }
  const { deps, run, stop } = flow;
  // 止めた後に始まった流れ(開発中の評価し直しの後など)は、何も書かずに抜ける。
  stop.check();
  // 要件か設計の段階を払えない設定なら、準備の仕事(複製、作業のフォルダ、setup)をする前に失敗にする。
  assertDocumentAffordable(
    flow,
    documentsOf(patternOfRun(run, flow.item.kind)),
  );
  const worktree = workTreePath(deps.dirs, run.id);
  setPhase({ deps, run }, "preparing");
  // 準備の途中で止まった実行は、作りかけの worktree とブランチを消してから作り直す。
  // 着手のコミットが決まっていれば、複製はできている。
  if (run.startSha !== null) {
    await deps.git.removeWorktree(run.repository, worktree, run.branch);
  }
  const synced = await deps.git.sync(run.repository);
  stop.check();
  if (!synced.ok) throw new RunFailure("setup_failed", synced.detail);
  const { sha } = synced;
  // 拡張リポジトリのコミットは、着手の前の確かめが決めて、実行に書いてある。ここでは取り込まず、複製のそのコミットだけを読む。
  const extension = pinnedExtension(run);
  // 向き先も書く。再開のときに、ネットワークに出ずに使うため。
  deps.runs.update(run.id, {
    startSha: sha,
    defaultBranch: synced.defaultBranch,
  });
  // 着手の前に調べてあるので、ここで読めないのは、その後に既定のブランチが変わったとき。
  const config = await configOf(flow, sha, true);
  if (
    !(await deps.git.createWorktree(run.repository, worktree, run.branch, sha))
  ) {
    throw new RunFailure(
      "setup_failed",
      `could not create a worktree for the branch ${run.branch}`,
    );
  }
  // 範囲の起点は、着手のコミット。
  const base = rangeBaseOf({ ...run, startSha: sha });
  flow.workspace.current = { worktree, base };
  stop.check();
  const usage = createRunUsage(deps, {
    run,
    settings: flow.settings,
    worktree,
    place: flow.place,
    stop,
  });
  await preparePlace(flow, usage, config);
  return openSession(flow, {
    configSha: sha,
    base,
    defaultBranch: synced.defaultBranch,
    worktree,
    config,
    extension,
    resolution: null,
    review: null,
    usage,
  });
}

// 入力待ちから続けた実行を準備する。連なりの最初の実行の worktree と着手のコミットを引き継いで開く。
// ネットワークには出ない。複製を最新にせず、worktree を消して作り直さず、setup も流し直さない。
// エージェントが壊した設定で `setup_failed` になり、続きで直せなくなるのを避けるため。止めた実行の再開(`reopen`)と同じ扱いである。
// VM を作り直したときだけは、setup を流し直す。通らなくても進み、エージェントに直させる(`reopenPlace`)。
// worktree がなければ、`reopen` と同じく `worktree_missing` にする。
// 着手のコミットは、始めるときに止まった実行から写してある。ないときは、続ける先がないので失敗にする。
async function prepareContinuation(flow: RunFlow): Promise<RunContext> {
  const { startSha } = flow.run;
  if (startSha === null) {
    throw new RunFailure(
      "agent_error",
      "the continuation run has no commit to start from",
    );
  }
  return reopen(flow, startSha);
}

// 準備を終えた実行を、worktree と着手のコミットを引き継いで開き直す。setup は、VM を作り直したときだけ流し直す(`reopenPlace`)。
// ネットワークには出ない。例外は、レビューの実行が、CI の結果を読み直すときである(`reopenReview`)。複製を最新にしないので、着手のコミットも、拡張リポジトリのコミットも、読む設定と拡張も変わらない。
// 修正の実行の PR の基点は、実行に書いた既定のブランチの先頭と PR の先頭から、準備のときと同じに決まる。
// 修正の実行は、PR を作った実行の worktree を使う。
async function reopen(flow: RunFlow, sha: string): Promise<RunContext> {
  const { deps, run, runKind, stop } = flow;
  const worktree = workTreePath(deps.dirs, workTreeOwnerId(run));
  const exists = await deps.git.hasWorktree(worktree);
  // 止めた後は、フォルダがなくても、patch も失敗も書かない。止めた後に始まった流れ(開発中の評価し直しの後など)も、ここで抜ける。
  stop.check();
  if (!exists) {
    throw new RunFailure(
      "worktree_missing",
      await describeMissing(flow, worktree, sha),
    );
  }
  // 範囲の起点は、着手のコミット。修正の実行は、始めたときの PR の先頭。レビューの実行は、準備のときに取り出した PR の先頭。
  const reviewing =
    patternOfRun(run, flow.item.kind) === "review"
      ? await reopenReview(flow)
      : null;
  const base = reviewing?.base ?? rangeBaseOf({ ...run, startSha: sha });
  flow.workspace.current = { worktree, base };
  // 衝突の解消の実行は、準備のときに書いた値から、マージの材料を読み直す。ネットワークには出ない。
  const resolution = await resumedResolution(flow);
  // 修正の実行が設定などを読む起点は、準備のときと同じ入力から決める PR の基点。
  // 修正の実行があるのは、PR を作る流れだけである。
  const readFrom =
    followsPullRequest(flow.item.kind) && runKind.kind === "revision"
      ? await prepareBase(
          deps,
          run,
          runKind.originRunId,
          sha,
          run.targetSha,
          run.baseSha,
        )
      : sha;
  stop.check();
  const config = await configOf(flow, readFrom, false);
  const usage = createRunUsage(deps, {
    run,
    settings: flow.settings,
    worktree,
    place: flow.place,
    stop,
  });
  const failedPreparation = await reopenPlace(
    flow,
    usage,
    config,
    reviewing?.review ?? null,
  );
  return openSession(flow, {
    configSha: readFrom,
    base,
    defaultBranch: run.defaultBranch,
    worktree,
    config,
    extension: pinnedExtension(run),
    resolution,
    review: reviewing?.review ?? null,
    failedPreparation,
    usage,
  });
}

// 続けられない作業のフォルダの、失敗の詳細を書く。止めている間に消されたか、前の版が作ったもので、作業ごとの複製がない。
// 前の版のものには、変更が残っているので、patch に写す。消されていれば、写せない。
// レビューの成果は報告なので、レビューの実行では写さない。
// 残っているものは、どちらでも消さない。やり直すか、次の修正の実行が作り直すときに消える。
async function describeMissing(
  { deps, run, item }: RunFlow,
  worktree: string,
  sha: string,
): Promise<string> {
  const detail = `the worktree ${worktree} is gone or was made by an older version, so the paused run cannot continue`;
  if (patternOfRun(run, item.kind) === "review") return detail;
  const patch = `${deps.dirs.runs}/${run.id}/changes.patch`;
  try {
    const base = rangeBaseOf({ ...run, startSha: sha });
    await deps.git.writePatch(worktree, base, patch);
    return `${detail}; its changes are in ${patch}`;
  } catch {
    return detail;
  }
}

// 準備を終えた衝突の解消の実行の、マージの材料を、実行の行から読み直す。
// 準備が書いた `conflict_head_sha`(PR のブランチの先頭)と `target_sha`(既定のブランチの先頭)から、同じマージを、複製のオブジェクトだけで求め直す。
// マージは決まった入力から同じ結果になるので、コミットは準備のときの範囲の起点(`base_sha`)と同じになる。違えば、止める。
// 既定のブランチを取り込み直さない。マージし直すこともしない(値が変わるのを防ぐ)。
// 衝突なしに取り込めた実行(`mergedCleanly`)は、衝突を0件として返す。準備で GitHub に確かめたか、確かめが要らない取り込みなので、聞かない。
async function resumedResolution(
  flow: RunFlow,
): Promise<ConflictResolutionContext | null> {
  const { deps, run } = flow;
  if (run.conflictHeadSha === null) return null;
  if (run.targetSha === null || run.baseSha === null) {
    throw new RunFailure(
      "agent_error",
      "the conflict resolution run has the head of the pull request but not the tip of the default branch or the commit it started from",
    );
  }
  let merged: Awaited<ReturnType<RunWorkItemDeps["git"]["mergeForResolution"]>>;
  try {
    merged = await deps.git.mergeForResolution(
      run.repository,
      run.conflictHeadSha,
      run.targetSha,
    );
  } catch (error) {
    flow.stop.check();
    throw new RunFailure(
      "setup_failed",
      `could not read the conflicts of the run again: ${String(error)}`,
    );
  }
  flow.stop.check();
  if (merged.kind === "unsupported" || merged.mergeCommit !== run.baseSha) {
    throw new RunFailure(
      "setup_failed",
      "the merge of the conflict resolution run is not the one that the run started from",
    );
  }
  // 作者は、準備のときの値を持ち回れないので、読み直す。止めている間に、設定が書き換えられうる。
  // 読み直した値が何であっても、push の前に、コミットのオブジェクトを走査する。
  let identity: GitIdentity;
  try {
    identity = await deps.git.readIdentity();
  } catch (error) {
    flow.stop.check();
    throw new RunFailure(
      "setup_failed",
      `could not read the git name and email of the user again: ${String(error)}`,
    );
  }
  flow.stop.check();
  return {
    headSha: run.conflictHeadSha,
    targetSha: run.targetSha,
    conflicts: merged.kind === "clean" ? [] : merged.conflicts,
    identity,
  };
}

// 着手のコミットに設定のファイルがあれば、初期設定の実行を失敗にする。直させる問題ではない。
async function refuseExistingConfig(flow: RunFlow, sha: string): Promise<void> {
  const text = await flow.deps.git.readFile(
    flow.run.repository,
    sha,
    CONFIG_PATH,
  );
  flow.stop.check();
  if (text !== undefined) {
    throw new RunFailure(
      "config_exists",
      `${CONFIG_PATH} is already in the commit the run started from`,
    );
  }
}

// 設定のファイルを、流れごとに扱う。
// 初期設定のタスクは、設定のファイルがまだない。読まず、`setup` も流さない。
// 準備のときは、着手の前に調べてあるので、あるのは、読み出しの失敗で「ない」と取り違えたときか、その後に足されたとき。人が書いた設定を、書き換えさせない。
// 調査とレビューのタスクは、あれば読み、なければ(壊れていても)設定なしで進める。
async function configOf(
  flow: RunFlow,
  sha: string,
  preparing: boolean,
): Promise<RepoConfig | null> {
  switch (patternOfRun(flow.run, flow.item.kind)) {
    case "setup":
      if (preparing) await refuseExistingConfig(flow, sha);
      return null;
    case "investigation":
    case "review":
      return readOptionalConfig(flow, sha);
    case "implementation":
    case "design_first":
    case "requirements_first":
    case "requirements_design_first":
      return readConfig(flow, sha);
  }
}

// 流れごとに、本体として渡す拡張を選ぶ。
// 初期設定の skill は、初期設定のタスクにだけ渡す。ふつうのタスクの記録と指示を、ふやさないため。
// 調査とレビューは、ふつうの本体を渡す。本体の指示は、push、PR、ブランチの切り替えを止め、最後に要約を書かせるだけで、コミットを求めない。
// コミットしないことは、調査の頼み(`investigationPrompt`)とレビューの頼み(`reviewPrompt`)が伝える。
function factoryStageOf(
  deps: RunWorkItemDeps,
  pattern: FlowPattern,
): StageExtensions {
  switch (pattern) {
    case "setup":
      return deps.factorySetupStage;
    case "implementation":
    case "design_first":
    case "requirements_first":
    case "requirements_design_first":
    case "investigation":
    case "review":
      return deps.factoryStage;
  }
}

// 段の、失敗の詳細での言い方。
const STAGE_SUBJECTS: Readonly<Record<ExtensionStage, string>> = {
  factory: "the factory",
  product: "the product extension",
  repository: "the repository",
};

// 本体が予約した名前を使える、後の段。
const LATER_STAGES = ["product", "repository"] as const;

// 予約した名前を使った段が、置き換えられない理由と、直す場所。
const RESERVED_NAME_GUIDANCE: Readonly<
  Record<(typeof LATER_STAGES)[number], string>
> = {
  product:
    "a product extension cannot replace them: rename or remove them in the extension repository",
  repository:
    "a repository cannot replace them: rename or remove them in the repository",
};

// 拡張を重ねられなかった理由の文。予約した名前は、置き換えられない理由と直し方を添える。
// 段ごとに文を分ける。どの段の拡張を直すかが分かるようにするため。
function extensionErrorText(errors: readonly ExtensionError[]): string {
  const reserved = LATER_STAGES.flatMap((stage) => {
    const names = errors.flatMap((error) =>
      error.kind === "reserved_name" && error.stage === stage
        ? [error.name]
        : [],
    );
    return names.length === 0
      ? []
      : [
          `${STAGE_SUBJECTS[stage]} uses names reserved by the factory: ${names.join(", ")}. The factory ships these itself and ${RESERVED_NAME_GUIDANCE[stage]}`,
        ];
  });
  const colliding = errors.flatMap((error) =>
    error.kind === "colliding_names" ? [error] : [],
  );
  const stages = [
    ...new Set(colliding.flatMap((error) => [error.stage, error.otherStage])),
  ];
  const subject = stages.map((stage) => STAGE_SUBJECTS[stage]);
  const pairs = colliding.map((error) =>
    stages.length === 1
      ? `${error.name} and ${error.other}`
      : `${error.name} (${STAGE_SUBJECTS[error.stage]}) and ${error.other} (${STAGE_SUBJECTS[error.otherStage]})`,
  );
  return [
    ...reserved,
    ...(colliding.length === 0
      ? []
      : [
          `${subject.join(" and ")} ${subject.length === 1 ? "has" : "have"} parts whose names differ only in case or form, so they would overwrite each other: ${pairs.join(", ")}. Rename or remove one of each pair`,
        ]),
  ].join("; ");
}

// 拡張リポジトリの読み出しが、決めたコミットで失敗した理由の文。
function productIssuesText(
  extension: PinnedExtension,
  issues: readonly ExtensionIssue[],
): string {
  const bounded = boundIssues(issues);
  const more = bounded.omitted > 0 ? [`and ${bounded.omitted} more`] : [];
  return `the product extension ${extension.repository} at ${extension.sha.slice(0, SHORT_SHA_LENGTH)} is invalid: ${[...bounded.items.map(extensionIssueText), ...more].join("; ")}. Fix the extension repository, then retry`;
}

// 段を決めたコミットから読む。コミットを読めなければ、拡張なしで走らせず、実行を失敗にする。
// 利用者に見せる文には、git の出力とホストのパスを入れない。詳細はログに残す。
async function readStage<T>(
  flow: RunFlow,
  target: {
    readonly stage: "product" | "repository";
    /** 利用者に見せる文での呼び方。 */
    readonly subject: string;
    readonly sha: string;
  },
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    // 止めた後の失敗は、止めた側が書く。
    flow.stop.check();
    const short = target.sha.slice(0, SHORT_SHA_LENGTH);
    flow.deps.logError(
      `Failed to read the ${target.stage} extension of run ${flow.run.id} (${target.subject} at ${short}):`,
      error,
    );
    throw new RunFailure(
      "setup_failed",
      `could not read ${target.subject} at ${short}, so the run was not started`,
    );
  }
}

// 本体にプロダクトの拡張、リポジトリの拡張を、広い順に重ねる段を組み立てる。
// プロダクトの拡張は、読めない部品を捨てずに、壊れていれば実行を止める。
async function layerStages(
  flow: RunFlow,
  prepared: PreparedRun,
): Promise<readonly StageExtensions[]> {
  const { deps, run, item } = flow;
  // 本体は流れごとに選ぶ(`factoryStageOf`)。プロダクトの拡張と、リポジトリの拡張は、どの流れでも同じに重ねる。
  const bundled = factoryStageOf(deps, patternOfRun(run, item.kind));
  // GitHub を読む MCP サーバーは、実行ごとに接続の値が変わるので、段を組み立てるたびに足す。
  // どの流れの実行にも同じに渡す。
  const factory = {
    ...bundled,
    mcpServers: {
      ...bundled.mcpServers,
      ...deps.factoryMcpServers(
        {
          id: run.id,
          repository: run.repository,
          // コードを動かしてよい PR のレビューには、ほかの人が書ける会話を、読ませない。Bash を持つうえ、指摘が、自動の修正に渡るためである。
          ...(prepared.review?.allowedMode === "executing"
            ? {
                scope: {
                  pullRequestNumber: prepared.review.pullRequestNumber,
                  pullRequestId: prepared.review.pullRequestId,
                  headSha: prepared.review.headSha,
                  viewerLogin: prepared.review.viewerLogin,
                },
              }
            : {}),
          // 読むだけしか許さない PR のレビューは、コマンドも通信も持たず、指摘も渡さない。レビューする PR だけは、書いた人によらず読ませる。
          // 準備で決めた番号だけを渡す。エージェントが尋ねる番号が、これと同じときに限る。
          ...(prepared.review?.allowedMode === "read_only"
            ? { reviewedPullRequest: prepared.review.pullRequestNumber }
            : {}),
        },
        flow.place.current,
      ),
    },
  };
  const repository = await readStage(
    flow,
    {
      stage: "repository",
      subject: `the extension of the repository ${run.repository}`,
      sha: prepared.configSha,
    },
    () =>
      deps.readRepositoryStage(deps.git, run.repository, prepared.configSha),
  );
  // 読むだけのレビューは、プロダクトの拡張とリポジトリの拡張から、指示の文と手法のファイルだけを受け取る。
  // skill、サブエージェント、MCP サーバー、フック、許可の規則を、読むだけの起動に渡さないため。
  // 読み出しは、ふつうと同じに行い、壊れていれば失敗にする。渡すときに、文だけにする。
  const narrow = (stage: StageExtensions): StageExtensions =>
    prepared.review?.mode === "read_only" ? instructionsOnly(stage) : stage;
  // 監査には、差し替えた手法を渡さない。監査を、作る側の設定から独立させるためである。プロダクトの拡張は、着手のときから渡さない。
  if (item.source === "audit") {
    return [factory, narrow({ ...repository, methods: [] })];
  }
  if (prepared.extension === null) return [factory, narrow(repository)];
  const { extension } = prepared;
  const product = await readStage(
    flow,
    {
      stage: "product",
      subject: `the product extension ${extension.repository}`,
      sha: extension.sha,
    },
    () => deps.readProductStage(deps.git, extension.repository, extension.sha),
  );
  if (!product.ok) {
    flow.stop.check();
    throw new RunFailure(
      "extension_mismatch",
      productIssuesText(extension, product.issues),
    );
  }
  return [factory, narrow(product.stage), narrow(repository)];
}

// 囲いを使う実行で、囲いの外で動いてしまうコマンドを持つ拡張を断る。
// 最初の起動の前に確かめる。要件や設計を書いた後や、レビューを読み終えた後に止まると、終えた作業を捨てることになるため。
function refuseUnconfinedCommands(
  { place }: RunFlow,
  { mcpServers }: MergedExtensions,
): void {
  if (place.current.kind !== "confined") return;
  const server = serverWithHeadersHelper(mcpServers);
  if (server === undefined) return;
  throw new RunFailure(
    "extension_mismatch",
    `the headersHelper of the MCP server ${server} would run outside the confinement`,
  );
}

// Codex で動かす実行が、Codex にまだ渡せないものを使うなら断る。
// 最初の起動の前に確かめる理由は、`refuseUnconfinedCommands` と同じである。
// 次の実行は、見ない。
// - レビュー: Codex では読むだけで、渡せないものを使わないため
// - エージェントを起こさずに終わる修正: 場所も開いていないので、囲いなしに見えてしまうため
function refuseCodexGaps(
  flow: RunFlow,
  { review, usage, resolution }: PreparedRun,
  stages: readonly StageExtensions[],
): void {
  if (review !== null) return;
  if (
    flow.runKind.kind === "revision" &&
    endsWithoutAgent({ deps: flow.deps, run: flow.run, resolution })
  ) {
    return;
  }
  const { model } = sessionChoiceOf(
    flow.deps.runLaunches,
    flow.settings,
    { runId: flow.run.id, sessionId: usage.sessionId() },
    "build",
  );
  if (!isCodexModel(model)) return;
  const gaps = codexGapsOf(flow.place.current.kind, stages);
  if (gaps.length === 0) return;
  throw new RunFailure(
    "codex_unsupported",
    `codex cannot be given yet: ${gaps.join("; ")}`,
  );
}

// 拡張を組み立てて書き、タスクの画像を書き出し、セッションを開く。再開のときも書き直す。
// 止めている間に `ext/` が書き換えられていても、渡すものを `configSha` のコミットの時点に戻すため。
async function openSession(
  flow: RunFlow,
  prepared: PreparedRun,
): Promise<RunContext> {
  const { deps, run, runKind, item, stop } = flow;
  const runDir = `${deps.dirs.runs}/${run.id}`;
  const stages = await layerStages(flow, prepared);
  stop.check();
  refuseCodexGaps(flow, prepared, stages);
  const merged = mergeExtensions(stages);
  if (!merged.ok) {
    throw new RunFailure(
      "extension_mismatch",
      extensionErrorText(merged.errors),
    );
  }
  refuseUnconfinedCommands(flow, merged.value);
  const extensions = await writeExtensions(
    flow,
    runDir,
    merged.value,
    prepared,
  );
  stop.check();
  const projectNames = await reviewProjectNames(flow, prepared);
  stop.check();
  deps.runs.update(run.id, {
    extensions: JSON.stringify(extensions.record),
  });
  const images = await writeRunImages(flow);
  return {
    deps,
    run,
    runKind,
    item,
    stop,
    configSha: prepared.configSha,
    base: prepared.base,
    defaultBranch: prepared.defaultBranch,
    worktree: prepared.worktree,
    config: prepared.config,
    extension: prepared.extension,
    resolution: prepared.resolution,
    review: prepared.review,
    ciLogs: prepared.ciLogs,
    failedPreparation: prepared.failedPreparation,
    record: extensions.record,
    extensionDir: extensions.dir,
    methods: merged.value.methods,
    usage: prepared.usage,
    stageLimits: stageLimitsOf(flow.settings),
    lastMessage: flow.lastMessage,
    ...createAgentSessions(deps, {
      runId: run.id,
      usage: prepared.usage,
      // モデルと effort は、上限と同じく、実行が始まったとき、または再開したときの設定で選ぶ。
      settings: flow.settings,
      cwd: prepared.worktree,
      place: flow.place.current,
      extensions,
      // 読むだけのレビューの主のセッションは、読む道具と GitHub だけを持つ。ほかの主のセッションは、作業の道具を持つ。
      audience: prepared.review?.mode === "read_only" ? "github" : "work",
      logFile: agentLogPath(deps.dirs, run.id),
      images,
      conditions: taskConditionsOf({ deps, run, runKind, item }),
      phase: () => currentPhase({ deps, run }),
      stop,
      onWorkCompleted: (resultText) => {
        flow.lastMessage.current = resultText;
      },
      projectNames,
      // 起動の記録がセッションを持つ前から続く実行のための値。レビューの実行の直前は、読むだけの起動のことがあるので、決めつけない。
      assumedWorkPurpose: prepared.review === null ? "build" : null,
      // コードを動かすレビューだけが、読む起動と動かす起動に、同じ道具を渡す。
      sharing:
        prepared.review?.mode === "executing"
          ? {
              trackedFilesUnchanged: () =>
                trackedFilesUnchanged(flow, prepared, prepared.base),
            }
          : null,
      // 確かめるのは、読むだけの起動(レビューの実行)だけ。記録の行がない実行では、何も書かない。
      reads: {
        begin: () => deps.reviews.beginReads(run.id),
        end: (audit) => deps.reviews.endReads(run.id, audit),
      },
    }),
  };
}

// 作業のフォルダの、コミット(`sha`)が追跡しているファイルに、コミットしていない変更がないかを答える。
// 新しいファイルは、数えない。人やエディタが足すこともあるため。
// 確かめられなければ、変わっていないとは言えないので、false にする。
async function trackedFilesUnchanged(
  flow: RunFlow,
  prepared: PreparedRun,
  sha: string,
): Promise<boolean> {
  const { deps, run } = flow;
  try {
    const changed = await deps.git.changedPaths(prepared.worktree);
    if (changed === undefined) return false;
    if (changed.length === 0) return true;
    const tracked = new Set(await deps.git.listPaths(run.repository, sha));
    return !changed.some((path) => tracked.has(path));
  } catch (error) {
    deps.logError(
      `Failed to read whether the tracked files of run ${run.id} changed:`,
      error,
    );
    return false;
  }
}

// レビューする PR の木が持つ、プロジェクトの skill とサブエージェントの名前を、先頭のコミットから読む。
// レビューでない実行は、空を返す。読めなければ、読むだけの起動で突き合わせられないので、準備の失敗にする。
async function reviewProjectNames(
  flow: RunFlow,
  prepared: PreparedRun,
): Promise<readonly string[]> {
  if (prepared.review === null) return [];
  const { headSha } = prepared.review;
  try {
    return projectExtensionNames(
      await flow.deps.git.listPaths(flow.run.repository, headSha),
    );
  } catch (error) {
    flow.stop.check();
    flow.deps.logError(
      `Failed to list the files of the pull request head of run ${flow.run.id}:`,
      error,
    );
    throw new RunFailure(
      "setup_failed",
      "could not list the files of the pull request head, so the run was not started",
    );
  }
}

// 拡張のファイルを書く。プロダクトの拡張の部品を書けなければ、捨てずに、拡張の食い違いの失敗にする。
async function writeExtensions(
  flow: RunFlow,
  runDir: string,
  merged: MergedExtensions,
  prepared: PreparedRun,
) {
  const { deps, run } = flow;
  try {
    return await deps.extensions.write(
      runDir,
      merged,
      {
        git: deps.git,
        product:
          prepared.extension === null
            ? null
            : {
                fullName: prepared.extension.repository,
                sha: prepared.extension.sha,
              },
        repository: { fullName: run.repository, sha: prepared.configSha },
      },
      commitSignatureOf(run),
    );
  } catch (error) {
    if (error instanceof ExtensionWriteError) {
      throw new RunFailure(
        "extension_mismatch",
        `a part of ${STAGE_SUBJECTS[error.stage]} could not be written: ${error.message}`,
      );
    }
    throw error;
  }
}

// 止まった段階から続ける。準備からなら実装を頼み、実装か直しの途中なら、同じセッションに続きを頼む。
// セッションがまだなければ(起動の報告の前に止まったとき)、実装から頼み直す。
// 検証か PR の途中で止まったときは、エージェントを起こさずに、検証からやり直す。
async function work(context: RunContext): Promise<void> {
  // パターンを漏れなく分ける。新しいパターンが、実装の道に黙って落ちないため。
  const pattern = patternOfRun(context.run, context.item.kind);
  switch (pattern) {
    // 調査とレビューは、検証も PR も通らない。結果の文を残して終える。
    case "investigation":
      await investigate(context, () => taskPrompt(context));
      return;
    case "review":
      await reviewPullRequest(context, () => taskPrompt(context));
      return;
    case "implementation":
    case "design_first":
    case "requirements_first":
    case "requirements_design_first":
    case "setup":
      await workToPullRequest(context, pattern);
      return;
  }
}

// PR を作るパターン(実装、要件か設計から始める実装、初期設定)の実行を、止まった段階から進める。
// 要件か設計の段階を持つパターンの、新しく着手した実行は、準備か、その文書の段階から始まると、実装の前に、文書を通る順に書かせる。
// 文書を2つ持つパターンは、要件を書いて、人が承認した後に、同じ実行が設計へ進む。承認の後に再開した実行は、承認した文書を飛ばして、続きの文書から進む。
// 門で止まるかは `holdForReview` が決める。ファクトリーがパターンを選んだタスクは、要件の後で止まらず、設計の後も、見るべきことがなければ止まらない。
// 文書は、実行ごとに1件で、記録があれば書き直さない。文書の段階で止まった実行は、記録がなければ、その文書から書き直す。
// 文書のやり直しで足した実行は、やり直す文書から書く。それより前の文書は、流れのいちばん新しい文書を引き継ぐ(`documentsWrittenBy`)。
// 実装の段階以降で止まった実行は、実装のパターンと同じに進む。
async function workToPullRequest(
  context: RunContext,
  pattern:
    | "implementation"
    | "design_first"
    | "requirements_first"
    | "requirements_design_first"
    | "setup",
): Promise<void> {
  // 衝突の解消の依頼だけで、取り込まなかったときは、エージェントを起こさず、決まった答えで終える。
  const { runKind } = context;
  if (runKind.kind === "revision" && endsWithoutAgent(context)) {
    finishConflictGone(context);
    return;
  }
  const { phase } = context.run;
  // 修正の実行と、入力待ちから続けた実行は、要件と設計の段階を通らない。続きの実行は、流れのいちばん新しい文書を、頼みに渡す。
  const written = documentsWrittenBy(context);
  if (
    written.length > 0 &&
    (phase === "preparing" ||
      written.some((document) => GATE_DOCUMENTS[document].phase === phase))
  ) {
    for (const document of written) {
      await writeDocumentBeforeImplementing(context, document);
      // 文書を書いた後の門。人の確認が要る門なら、承認するまで、次の文書にも実装にも進まない。
      await holdForReview(context, pattern, document);
    }
  }
  await askForWork(context);
  // 修正の実行は、同じ PR を更新する。題は書かせず、依頼の中身ごとの答えと、書き直した本文を書かせる。
  if (runKind.kind === "revision") {
    await reviseWork(context, runKind.originRunId);
    return;
  }
  // PR 前のレビューの指摘を直す途中で止まった実行は、検証の前に、作業のフォルダを片づける。
  // 直しのコミットや変更が残ったまま検証すると、実装の検証の直しとして、直させてしまうため。
  await settleInterruptedFix(context);
  // ミューテーションテストのコマンドの途中で止まった実行も、同じ理由で片づける。
  await settleInterruptedMutation(context);
  // 録画のコマンドの途中で止まった実行も、同じ理由で片づける。
  await settleInterruptedRecording(context);
  // 撮影のコマンドの途中で止まった実行も、同じ理由で片づける。
  await settleInterruptedScreenshots(context);
  const verified = await verifyWithFixes(context);
  await publish(context, verified, (changes, head) => {
    switch (pattern) {
      case "setup":
        return writeSetupPrText(context, changes, head);
      case "implementation":
      case "design_first":
      case "requirements_first":
      case "requirements_design_first":
        return writePrText(context, changes, head);
    }
  });
}

// 実装か修正の作業を、エージェントに頼む。まだ頼んでいなければ仕事の文を、途中で止まった実行なら続きを頼む。
// 検証か PR の途中で止まった実行には、頼まない。
async function askForWork(context: RunContext): Promise<void> {
  const { runKind } = context;
  // 衝突なしに取り込めた既定のブランチを push するだけの実行は、エージェントに頼む作業がないので、検証へ進む。
  if (runKind.kind === "revision" && startsAtVerification(context)) return;
  const { phase } = context.run;
  const beforeWork =
    phase === "preparing" ||
    phase === "defining_requirements" ||
    phase === "designing";
  if (!beforeWork && phase !== "implementing" && phase !== "fixing") return;
  // 最初の頼みだけが、直さず見送らせる中身を決め、落ちた CI のログを読む。続きの頼みは、GitHub を読まない。
  // ログを読めなければ、準備の失敗にするので、段階を移す前に読む。
  const asksTask = beforeWork || context.usage.sessionId() === null;
  const ask =
    asksTask && runKind.kind === "revision"
      ? await revisionAskOf(context)
      : undefined;
  if (phase !== "fixing") setPhase(context, "implementing");
  await context.session.work(
    withFailedPreparation(
      asksTask ? await taskPrompt(context, ask) : CONTINUE_PROMPT,
      context.failedPreparation ?? [],
      () => context.deps.ids.generate(),
      "change",
    ),
    "build",
  );
  // 検証の前に見させる。見て直したコミットも、ほかの変更と同じに、検証と PR 前のレビューを通すため。
  // 検証の直しの途中から続けた実行では、止まらなかった実行と同じに、見させない。
  if (phase !== "fixing") await lookAfterWork(context);
}

// 続きの実行のエージェントに、まだ渡していない止まり。古い順。
// セッションが始まる前に止まった続きは、エージェントに何も渡していない。その続きが受けた止まりの理由と補足は、次の続きが渡す。
// 段階では見分けない。エージェントを起こす前に、実装の段階へ移すためである。
function undeliveredStops(
  deps: RunWorkItemDeps,
  runId: string,
): readonly InputRequest[] {
  const stop = deps.inputRequests.findByContinuationRunId(runId);
  if (stop === undefined) return [];
  return deps.runs.findById(stop.runId)?.sessionId === null
    ? [...undeliveredStops(deps, stop.runId), stop]
    : [stop];
}

// 入力待ちから続けた実行に、最初に頼む仕事の文。止まった理由と、渡した補足と、止まったときの事実を渡す。
// 通らなかった検証の出力は、止まった実行が失敗の詳細に残している。
async function continuationTask(context: RunContext): Promise<string> {
  const { deps, run, item } = context;
  const [stop, ...later] = undeliveredStops(deps, run.id);
  if (stop === undefined) {
    throw new RunFailure(
      "agent_error",
      "the stop that the run continues is gone",
    );
  }
  const notes = [stop, ...later].flatMap(({ note, answeredEntry }) =>
    note === null ? [] : [{ note, entry: answeredEntry }],
  );
  const failedCheck = stop.facts?.failedCheck ?? null;
  return continuationPrompt(
    item,
    {
      failureKind: stop.failureKind,
      notes,
      askedBy: (later.at(-1) ?? stop).answeredEntry,
      failedCheck:
        failedCheck === null
          ? null
          : {
              name: failedCheck,
              output: deps.runs.findById(stop.runId)?.failureDetail ?? "",
            },
      facts: stop.facts,
    },
    () => deps.ids.generate(),
    await plannedOf(context),
    recordingScriptFor(context),
    context.methods,
    screenshotScriptFor(context),
  );
}

// 実装の頼みに渡す、要件と設計。パターンが通る順に並べる。
// 要件か設計の段階を持つパターンの実行は、自分の流れの文書を持つ。設計で分けたサブタスクの実行は、親の要件と設計を引き継ぐ。人がサブタスクのパターンを変えていれば、自分の流れの文書も持つ。
// 自分で書いた文書は、自分の文書を使う。
// 書かなかった文書は、流れ(作業のフォルダを持つ実行の連なり)のいちばん新しい文書を使う。入力待ちから続けた実行と、設計のやり直しの実行が引き継ぐ要件である。
// やり直しの後は、やり直しの文書である。要件を書き直した後は、古い要件に合わせた設計を使わない(`findCurrentDesignOfFlow`)。修正の実行は、頼みを別に作る(`revisionTask`)ので、ここへは来ない。
// 設計に画面のモックアップがあれば、ファイルに書いて、場所を最後に添える。
async function plannedOf(
  context: RunContext,
): Promise<readonly PlannedDocument[]> {
  const { run, item } = context;
  const written = documentsWrittenBy(context);
  const design = reviewDesignOf(context.deps, run, item.id);
  return [
    ...inheritedPlansOf(context),
    ...documentsOf(patternOfRun(run, item.kind)).map((document) =>
      plannedDocument(context, document, written.includes(document)),
    ),
    ...mockupPlan(
      await writeMockupFile(context, design?.mockupRunId),
      design?.shared === true,
    ),
  ];
}

// 設計で分けたサブタスクが、親から引き継ぐ要件と設計。分けたサブタスクでなければ空。
// 親の記録を読めなくても、実行は止めない。読めなかったことを、ログと、頼みの文に残す。
function inheritedPlansOf({
  deps,
  run,
  item,
}: RunContext): readonly PlannedDocument[] {
  const parent = findSplitParentRecords(deps, item.id);
  switch (parent.state) {
    case "none":
      return [];
    case "unreadable":
      deps.logError(
        `The requirements and the design of the parent cannot be read for run ${run.id}:`,
        `item=${item.id}`,
      );
      return [UNREADABLE_PARENT_PLAN];
    case "found":
      return parentPlan(parent.requirements, parent.design, parent.child);
  }
}

// 1つの文書を、実装の頼みに渡す形にする。`written` は、この実行が自分で書いた文書か。
function plannedDocument(
  context: RunContext,
  document: GateDocument,
  written: boolean,
): PlannedDocument {
  const { deps, run } = context;
  const owner = workTreeOwnerId(run);
  // 人が承認した文書は、承認したことを、頼みに伝える。承認のない文書(まとめた門で止まらなかった流れと、門を持たない前の記録)は、承認を伝えない。
  // 文書をやり直した流れは、人の注文のすべてを、古い順に添える。承認した文書は、その注文を満たすように書かれている。
  // 前の文書を書き直した後は、古い版に合わせた注文を、今の版へ持ち越さない(`currentRedosOf`)。
  const notes = currentRedosOf(
    deps,
    patternOfRun(run, context.item.kind),
    document,
    owner,
  );
  const withNotes = notes.length === 0 ? {} : { notes };
  const missing = new RunFailure(
    GATE_DOCUMENTS[document].failureKind,
    `the run has no ${document} to implement`,
  );
  return byDocument(document, {
    requirements: () => {
      const found = written
        ? deps.runRequirements.findByRun(run.id)
        : deps.runRequirements.findLatestOfFlow(owner);
      if (found === undefined) throw missing;
      return requirementsPlan({
        ...found,
        approved: documentApproved(found),
        ...withNotes,
      });
    },
    design: () => {
      const found = written
        ? deps.runDesigns.findByRun(run.id)
        : findCurrentDesignOfFlow(deps, owner);
      if (found === undefined) throw missing;
      return designPlan({
        ...found,
        approved: documentApproved(found),
        ...withNotes,
      });
    },
  });
}

// 最初に頼む仕事の文。初期設定のタスクは、設定のファイルを書く仕事を、調査のタスクは、調べる仕事を、レビューのタスクは、PR を読む仕事を頼む。修正の実行は、修正依頼を頼む。
// 入力待ちから続けた実行は、止まりの内容と補足を添えて、続きを頼む。
async function taskPrompt(
  context: RunContext,
  ask?: RevisionAsk,
): Promise<string> {
  switch (context.runKind.kind) {
    case "revision":
      return revisionTask(context, context.runKind.originRunId, ask);
    case "continuation":
      return continuationTask(context);
    case "new":
    case "gate_redo":
      return patternTask(context);
  }
}

// 修正の実行と、入力待ちから続けた実行を除く実行に、最初に頼む仕事の文。パターンで決まる。
// 文書のやり直しの実行は、入力待ちの続きではなく、自分で書いた文書で実装する。
async function patternTask(context: RunContext): Promise<string> {
  const nextNonce = () => context.deps.ids.generate();
  switch (patternOfRun(context.run, context.item.kind)) {
    case "setup":
      return setupPrompt(context.item, nextNonce);
    case "investigation":
      return investigationPrompt(
        context.item,
        nextNonce,
        await collectAuditedNameUses(context),
      );
    case "review":
      return reviewTask(context);
    case "implementation":
    case "design_first":
    case "requirements_first":
    case "requirements_design_first":
      return implementPrompt(
        context.item,
        nextNonce,
        await plannedOf(context),
        recordingScriptFor(context),
        context.methods,
        screenshotScriptFor(context),
      );
  }
}

// レビューのタスクの、最初に頼む仕事の文。準備で決めた PR の番号と先頭のコミットと方式を渡す。
// 再レビュー(返信を受けたもの、ラベルを付け直したもの、修正の後のもの)は、前のレビューの結果と、きっかけになった返信を、後ろに足す。
async function reviewTask(context: RunContext): Promise<string> {
  const target = reviewTargetOf(context);
  const mockupFile = await writeMockupFile(
    context,
    target.facts.originRequest?.design?.mockupRunId,
  );
  const screens = await writeReviewScreens(
    context,
    target.facts.originRequest?.screenshots,
    target.headSha,
  );
  const first = reviewPrompt(
    {
      pullRequestNumber: target.pullRequestNumber,
      headSha: target.headSha,
      mode: target.mode,
      allowedMode: target.allowedMode,
      ci: target.ci,
      aspects: target.aspects,
      methods: context.methods,
      ...target.facts,
      mockupFile,
      screens,
    },
    () => context.deps.ids.generate(),
  );
  const rereview = context.deps.reviews.findRereview(
    context.run.id,
    target.pullRequestId,
  );
  // 頼みが見せる前のレビューと件数は、この読みで1回だけ決めて、記録に残す。
  // 報告は、記録から読む。報告を書くときに探し直すと、その間に増えた報告や答えで、見せたものと違うものを指しうる。
  // セッションなしで頼みを作り直す再開では、新しい頼みと一緒に、値も書き換える。
  context.deps.reviews.recordPrevious(
    context.run.id,
    shownPreviousFindings({
      trigger: rereview.trigger,
      mode: target.allowedMode,
      previous: rereview.previous,
    }),
  );
  if (rereview.trigger === "label") return first;
  return [
    first,
    rereviewPrompt(
      {
        trigger: rereview.trigger,
        mode: target.allowedMode,
        previous: rereview.previous,
        replies: rereview.replies,
        changedFiles: target.changedFiles,
      },
      () => context.deps.ids.generate(),
    ),
  ].join("\n\n");
}

// 例外が `raised` なら、実行を一時停止にする。例外が別のものなら undefined。
// 一時停止にできたら true、タスクが進行中でなく、できなかったら false を返す。
function pauseOn<E extends Error>(
  raised: abstract new (...args: never[]) => E,
  pause: (deps: RunWorkItemDeps, run: Run, error: E) => boolean,
): (deps: RunWorkItemDeps, run: Run, error: unknown) => boolean | undefined {
  return (deps, run, error) =>
    error instanceof raised ? pause(deps, run, error) : undefined;
}

// 流れを止めて、実行を一時停止にする例外と、その書き方。上から順に、最初に当たったものを使う。
const PAUSES = [
  pauseOn(UsageLimitReached, (deps, run, error) =>
    pauseForUsageLimit(deps, run, error.resetsAt),
  ),
  pauseOn(RunPaused, pauseForCiFiles),
  pauseOn(GateReached, pauseForGate),
];

// 入力待ちの止まりに残す、実行の側の値。エージェントが最後に書いた文と、実行が数えた金額の上限。
type ParkedKeep = {
  readonly lastMessage: string | null;
  readonly budgetUsd: number;
};

// 流れを止めた例外を、利用の上限か CI のファイルの変更か門の一時停止か、入力待ちか、失敗として書く。
// 一時停止にできなければ(`PAUSES`)、失敗にする。
// 画面のモックアップの直しが、流す前か途中で失敗したときは、直しだけを失敗にして門へ戻す。人が読める設計と、直す前のモックアップが残っているためである。
// `kept` は、入力待ちの止まりに残すもの。`lastMessage` は、エージェントが最後に書いた文。`budgetUsd` は、実行が数えた金額の上限(実行を始めたときに読んだ設定の値)。
async function settle(
  deps: RunWorkItemDeps,
  run: Run,
  workspace: Workspace,
  kept: ParkedKeep,
  error: unknown,
): Promise<void> {
  for (const pause of PAUSES) {
    const paused = pause(deps, run, error);
    if (paused === undefined) continue;
    if (paused) return;
    // 一時停止にできなければ、タスクは進行中でない。始めの確かめと同じ失敗にする。
    await fail(
      deps,
      run,
      workspace,
      new RunFailure("agent_error", NOT_RUNNING_DETAIL),
    );
    return;
  }
  if (error instanceof PullRequestClosed) {
    endForClosedPullRequest(deps, run, error.state);
    return;
  }
  if (error instanceof PullRequestTaken) {
    cancelForTakenPullRequest(deps, run);
    return;
  }
  // 受けられなかった役割の上限は、実行の上限と同じ種類の失敗にする。詳細に、役割の名前が残る。
  const failure =
    error instanceof RunFailure
      ? error
      : error instanceof SessionCapReached
        ? new RunFailure(
            error.limit === "budget" ? "budget_exceeded" : "time_exceeded",
            error.message,
            { limitOwner: error.owner },
          )
        : new RunFailure("agent_error", String(error));
  if (
    (await failMockupRevision(deps, run, failure)) &&
    pauseForGate(deps, run, new GateReached("design"))
  ) {
    return;
  }
  if (await park(deps, run, workspace, kept, failure)) return;
  await fail(deps, run, workspace, failure);
}

// レビューする PR が閉じられていた実行を、中止にする。失敗にしない。閉じた PR は、レビューする意味がなく、利用者のやり直しも要らないため。
// 結果が出たレビューの実行がすでにあるタスク(再レビューを待っていたタスク)は、中止にせず、完了にする。人が読める結果が残っているため。
// 準備のときに見つかるので、作業のフォルダは、まだない。
// タスクが進行中でなければ(利用者が先に中止したなど)、実行だけを中止にする。
function endForClosedPullRequest(
  deps: RunWorkItemDeps,
  run: Run,
  state: "closed" | "merged",
): void {
  const finishedAt = deps.clock.now();
  const canceled: RunChanges = {
    result: "canceled",
    finishedAt,
    pauseReason: null,
    pausedAt: null,
    resumeAt: null,
    resumeRequestedAt: null,
  };
  const reported = deps.runs
    .listByWorkItem(run.workItemId)
    .some(
      (other) =>
        other.id !== run.id &&
        (other.reviewReport !== null || other.reviewReportUnreadable),
    );
  if (
    !deps.workItems.finish(
      run.workItemId,
      "running",
      reported ? "done" : "canceled",
      {
        at: finishedAt,
        actor: "factory",
        reason: reported && state === "merged" ? "pr_merged" : "pr_closed",
        runId: run.id,
        run: canceled,
      },
    )
  ) {
    deps.runs.update(run.id, canceled);
  }
}

// レビューする PR を、新しいタスクがレビューしていた実行を、中止にする。失敗にしない。やり直しても、同じ結果になるため。
// 準備のときに見つかるので、作業のフォルダは、まだない。
// タスクが進行中でなければ(利用者が先に中止したなど)、実行だけを中止にする。
function cancelForTakenPullRequest(deps: RunWorkItemDeps, run: Run): void {
  const finishedAt = deps.clock.now();
  const canceled: RunChanges = {
    result: "canceled",
    finishedAt,
    pauseReason: null,
    pausedAt: null,
    resumeAt: null,
    resumeRequestedAt: null,
  };
  if (
    !deps.workItems.finish(run.workItemId, "running", "canceled", {
      at: finishedAt,
      actor: "factory",
      reason: "pr_taken",
      runId: run.id,
      run: canceled,
    })
  ) {
    deps.runs.update(run.id, canceled);
  }
}

// 作業を残して、入力待ちにできる止まりなら、入力待ちにして true を返す。ほかは false を返し、呼ぶ側が失敗にする。
// 入力待ちにするのは、実装のタスク(初期設定と調査と修正の実行は除く)が、作業の段階で止まったときと、PR の段階か続きの準備で VM が使えなくなったときと、前の作業を続ける準備が通らなかったときだけ(`isParkableStop`)。
// `run` は流れを始めた時の行で、段階が古い。止まったときの行とタスクを読み直して決める。
// タスクが進行中でなく、作業のフォルダがなければ、入力待ちにしない。続ける先がないので、失敗にする。
// 作業のフォルダとブランチは、片付けずに残す。変更の patch は、念のために書く。書けなくても、入力待ちにする。
// 入力待ちを書けなかった(断られた、例外を投げた)ときも false を返す。失敗にして、タスクを進行中のまま残さない。
async function park(
  deps: RunWorkItemDeps,
  run: Run,
  workspace: Workspace,
  kept: ParkedKeep,
  failure: RunFailure,
): Promise<boolean> {
  if (workspace === null) return false;
  const current = deps.runs.findById(run.id);
  const item = deps.workItems.findById(run.workItemId);
  if (
    current === undefined ||
    item?.status !== "running" ||
    // 入力待ちで止めてよいかは、流れの性質で、工程の組み立てではないので、パターンでなく流れを読む。
    flowOf(item.kind) !== "implementation" ||
    isRevision(current) ||
    !isParkableStop(
      failure.kind,
      current.phase,
      deps.inputRequests.findByContinuationRunId(run.id) !== undefined,
    )
  ) {
    return false;
  }
  if (!(await hasWorktreeOf(deps, workspace))) return false;
  const facts = await gatherFacts(
    deps,
    current,
    workspace,
    failure.kind,
    item.effectiveProductId,
    {
      budgetUsd: kept.budgetUsd,
      fixNotStarted: failure.fixNotStarted,
    },
  );
  try {
    await deps.git.writePatch(
      workspace.worktree,
      workspace.base,
      `${deps.dirs.runs}/${run.id}/changes.patch`,
    );
  } catch {
    // patch は、作業のフォルダが残るので、なくても作業を失わない。
  }
  const message =
    kept.lastMessage === null ? null : toAgentMessage(kept.lastMessage);
  const askedAt = deps.clock.now();
  try {
    return deps.workItems.parkForInput({
      request: {
        id: deps.ids.generate(),
        workItemId: run.workItemId,
        runId: run.id,
        failureKind: failure.kind,
        facts,
        agentMessage: message?.text ?? null,
        agentMessageTruncated: message?.truncated ?? false,
        askedAt,
      },
      change: {
        at: askedAt,
        actor: "factory",
        reason: failure.kind,
        runId: run.id,
        run: failureChanges(failure, failure.message, askedAt),
      },
    });
  } catch (error) {
    // 書けなかったとき(開いた止まりが残っていて、一意の制約に当たったなど)は、書き込みが全体ごと戻っている。
    // 例外を流すと、実行もタスクも進行中のまま、流れだけが終わる。失敗にして、人の手が届く状態にする。
    // 例外の文は、保存先の値(エージェントの文)を含みうるので、名前と code だけを残す。
    deps.logError(
      `Failed to write the input request of run ${run.id}; failing the run:`,
      new NameOnly(error),
    );
    return false;
  }
}

// 作業のフォルダが残っているか。確かめられなければ、ないものとして、失敗にする。
async function hasWorktreeOf(
  deps: RunWorkItemDeps,
  workspace: NonNullable<Workspace>,
): Promise<boolean> {
  try {
    return await deps.git.hasWorktree(workspace.worktree);
  } catch {
    return false;
  }
}

// 利用の上限に達した実行を、一時停止にする。worktree とセッションは残し、解除の後に続きから進める。
// タスクと実行は、1つのトランザクションで一時停止にする。
// タスクが進行中でなく、一時停止にできなければ false を返す。呼ぶ側が失敗にする。実行を進行中のまま残さないため。
function pauseForUsageLimit(
  deps: RunWorkItemDeps,
  run: Run,
  resetsAt: Date | null,
): boolean {
  const now = deps.clock.now();
  return deps.workItems.setStatus(run.workItemId, "running", "paused", {
    at: now,
    actor: "factory",
    reason: "usage_limit",
    runId: run.id,
    run: {
      result: "paused",
      pauseReason: "usage_limit",
      pausedAt: now,
      resumeAt: resetsAt,
      resumeRequestedAt: null,
    },
  });
}

// CI のファイルの変更で止めた実行を、一時停止にする。worktree とセッションは残し、段階は PR のまま残す。
// 自動の再開には拾わせないので、解除の時刻(`resumeAt`)は持たない。
// 止めたコミットと時刻を書き、承認した記録(入口も)を消す。前もって書き込まれた承認を効かせないため。
// タスクと実行は、1つのトランザクションで一時停止にする。一時停止にできなければ false を返す。
function pauseForCiFiles(
  deps: RunWorkItemDeps,
  run: Run,
  pause: RunPaused,
): boolean {
  const now = deps.clock.now();
  return deps.workItems.setStatus(run.workItemId, "running", "paused", {
    at: now,
    actor: "factory",
    reason: "ci_files_changed",
    runId: run.id,
    run: {
      result: "paused",
      pauseReason: "ci_files_changed",
      pausedAt: now,
      resumeAt: null,
      resumeRequestedAt: null,
      heldSha: pause.heldSha,
      heldAt: now,
      pushAllowedSha: null,
      pushAllowedAt: null,
      pushAllowedEntry: null,
    },
  });
}

// 門で、人の確認を待つ実行を、一時停止にする。worktree は残し、段階は止まった段階のまま残す。
// 自動の再開には拾わせないので、解除の時刻(`resumeAt`)は持たない。
// 「再開」を押した時刻は書かない。実行を進行中に戻すときに消えている(`resumeRun`)。
// ここへ来るのは、承認のない文書(要件か設計)だけである。承認のない文書の「再開」は受け付けない(`createResumeWorkItem`)ので、
// 止まりの理由が `requirements_review` か `design_review` の一時停止から、承認なしで再開した実行は来ない。
// 来るのは、次の3つである。
// 1つは、文書を記録した後に、一時停止の要求やサーバーの落ちで止まり、再開した実行である。
// もう1つは、文書を続けて書くパターンで、要件の後に設計を書き終えて、2つ目の門に着いた実行である。
// どちらも、この一時停止が、実行がその門に初めて着いたときである。
// 最後の1つは、設計の門から、画面のモックアップの直しで再開した実行である。門に初めて着いたのではないので、履歴の理由を分ける。
// タスクと実行は、1つのトランザクションで一時停止にする。一時停止にできなければ false を返す。
function pauseForGate(
  deps: RunWorkItemDeps,
  run: Run,
  gate: GateReached,
): boolean {
  const now = deps.clock.now();
  const revised =
    gate.document === "design" &&
    deps.mockupRevisions.listByRun(run.id).length > 0;
  return deps.workItems.setStatus(run.workItemId, "running", "paused", {
    at: now,
    actor: "factory",
    reason: revised ? "mockup_returned" : GATE_DOCUMENTS[gate.document].written,
    runId: run.id,
    run: {
      result: "paused",
      pauseReason: GATE_DOCUMENTS[gate.document].reviewReason,
      pausedAt: now,
      resumeAt: null,
    },
  });
}

// 消せなかった worktree とブランチを、次の片付けの回にまた試す。
function scheduleCleanup(deps: RunWorkItemDeps, run: Run): void {
  deps.cleanups.schedule({
    runId: workTreeOwnerId(run),
    repository: run.repository,
    branch: run.branch,
    removeRunFolder: false,
    dueAtMs: deps.clock.now().getTime(),
  });
}

// 後始末に失敗しても、実行とタスクは失敗にする。進行中のまま残さないため。
// patch を書けなければ、作業を失わないよう worktree を残し、片付けの予定にもしない。やり直すときに消す。
// 修正の実行は、開いた PR と作業のフォルダを残し、タスクを確認待ちへ戻す(`failRevision`)。
async function fail(
  deps: RunWorkItemDeps,
  run: Run,
  workspace: Workspace,
  failure: RunFailure,
): Promise<void> {
  if (isRevision(run)) {
    await failRevision(deps, run, workspace, failure);
    return;
  }
  let detail = failure.message;
  if (workspace !== null) {
    let saved = false;
    try {
      await deps.git.writePatch(
        workspace.worktree,
        workspace.base,
        `${deps.dirs.runs}/${run.id}/changes.patch`,
      );
      saved = true;
      await deps.git.removeWorktree(
        run.repository,
        workspace.worktree,
        run.branch,
      );
    } catch (error) {
      detail += `\n\ncleanup failed: ${String(error)}`;
      if (saved) scheduleCleanup(deps, run);
    }
  }
  const finishedAt = deps.clock.now();
  const limitStop = limitStopOfFailure(
    { phase: currentPhase({ deps, run }), failureKind: failure.kind },
    failure.limitOwner,
  );
  const failed: RunChanges = {
    ...failureChanges(failure, detail, finishedAt),
    ...(limitStop === null ? {} : { limitStop }),
  };
  // 実行とタスクは、1つのトランザクションで失敗にする。間で止まると、実行だけが終わり、タスクが進行中のまま残るため。
  // タスクが進行中でなければ(消してあるか、ほかの状態へ移った)、実行だけを失敗にする。
  if (
    !deps.workItems.setStatus(run.workItemId, "running", "failed", {
      at: finishedAt,
      actor: "factory",
      reason: failure.kind,
      runId: run.id,
      run: failed,
    })
  ) {
    deps.runs.update(run.id, failed);
  }
}
