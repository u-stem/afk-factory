import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { workTreePath } from "@/server/application/run-paths";
import {
  outputTail,
  type RunContext,
  RunFailure,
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
import { revisionPrompt } from "@/server/application/run-work-item-prompts";
import {
  checkBeforePush,
  ciFilePaths,
  ciLinks,
  ensureVerifiedBranch,
  factoryRecord,
  scanForLeaks,
  withRecord,
} from "@/server/application/run-work-item-publish";
import { recordEntryReplies } from "@/server/application/run-work-item-replies";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import {
  type Verified,
  verifyWithFixes,
} from "@/server/application/run-work-item-verify";
import {
  type ChangeRequest,
  judgeNoCommitEnding,
} from "@/server/domain/change-request";
import { reviewFlags } from "@/server/domain/review-flags";
import { workTreeOwnerId } from "@/server/domain/run";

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

// 画面と CLI で打った中身を持たない依頼は、人が今頼んだものではなく、GitHub のコメントから始まる。
// その実行は、ファクトリーが最後に push したコミットの上でだけ始める。受け取りの後に、ほかの人が push したコードの上で、動かさないため。
// 記録がないとき(null)は、食い違いとして断る。依頼を探せないときも、打った中身がないものとして確かめる。
function rejectUntrustedHead(
  flow: RunFlow,
  originRunId: string,
  head: string,
): void {
  const { deps, run } = flow;
  const request = deps.changeRequests.findByRunId(run.id);
  if (request?.entries.some((entry) => entry.kind === "screen") === true) {
    return;
  }
  const pushed = deps.runs.lastPushedSha(originRunId);
  if (pushed !== head) {
    throw new RunFailure(
      "head_changed",
      `the head of the branch ${run.branch} on origin (${head}) is not the commit the factory pushed last (${pushed ?? "unknown"})`,
    );
  }
}

/**
 * 修正の実行が、設定、拡張、除外、リンク、人の確認が要る変更の印、エージェントへの案内の起点にする、PR の基点を決める。
 *
 * 既定のブランチの先頭(`targetSha`)と、PR のブランチの先頭(`head`)の、共通の祖先である。
 * 人が「ブランチを最新にする」で既定のブランチを取り込むまでは、着手のコミットと同じになる。
 * 取り込んだ後は、取り込んだ時点の既定のブランチのコミットになる。
 * 共通の祖先は、ファクトリー自身の fetch が返した先頭の祖先なので、着手のコミットと同じだけ信頼できる。
 * 先頭を知らないとき(この列を足す前の実行)と、共通の祖先がちょうど1つに決まらないときは、着手のコミットにする。
 * 祖先は、複製の履歴を偽る置き場を通さずに求める(`GitWorkspace.mergeBase`)。
 *
 * @param deps ports。
 * @param run 修正の実行。
 * @param startSha PR を作った実行の着手のコミット。
 * @param targetSha 準備のときに知った、既定のブランチの先頭。知らなければ null。
 * @param head PR のブランチの先頭。始めたときのもの。知らなければ null。
 * @returns PR の基点のコミット。
 */
export async function pullRequestBase(
  deps: RunWorkItemDeps,
  run: Run,
  startSha: string,
  targetSha: string | null,
  head: string | null,
): Promise<string> {
  if (targetSha === null || head === null) return startSha;
  try {
    return (
      (await deps.git.mergeBase(run.repository, targetSha, head)) ?? startSha
    );
  } catch (error) {
    throw new RunFailure(
      "setup_failed",
      `could not find the base of the pull request in the branch ${run.branch}: ${String(error)}`,
    );
  }
}

/**
 * 修正の実行の準備をする。エージェントを起こす前に行い、費用を払わずに失敗にできるものは、ここで失敗にする。
 *
 * 次の順に進める。
 * 1. 複製を最新にし、その fetch の結果から、origin の PR のブランチの先頭を受け取る。ブランチがないか、着手のコミットがその先祖でなければ、`branch_diverged` にする
 * 2. 依頼が画面と CLI で打った中身を持たないときは、先頭が、ファクトリーが最後に push したコミットと同じかを確かめる。違うか、記録がなければ、`head_changed` にする
 * 3. PR の基点を決める(`pullRequestBase`)。設定は、そこから読む。拡張も、そこから読む(`openSession`)
 * 4. PR を作った実行の worktree を、PR のブランチの先頭に揃える。消されていれば、複製から作り直す
 * 5. 先頭を、この実行の範囲の起点(`base_sha`)として書く
 * 6. `setup` のコマンドを流し直す。人のコミットが、ロックファイルを変えたかもしれないため
 *
 * 揃える前の worktree の状態は、見ない。前の修正の実行が残したコミットも、コミットしていない変更も捨てる。
 *
 * @param flow 実行の流れ。実行は、修正の実行。
 * @param originRunId PR を作った実行の ID。ファクトリーが最後に push したコミットを引くのに使う。
 * @returns セッションを開くのに使う値。
 */
export async function prepareRevision(
  flow: RunFlow,
  originRunId: string,
): Promise<PreparedRun> {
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
  // PR の基点。着手のコミットの確かめ(上の `branch_diverged`)は、着手のコミットのまま行う。
  const prBase = await pullRequestBase(deps, run, startSha, synced.sha, head);
  stop.check();
  const config = await readConfig(flow, prBase);
  const worktree = workTreePath(deps.dirs, workTreeOwnerId(run));
  try {
    await deps.git.restoreWorktree(run.repository, worktree, run.branch, head);
  } catch (error) {
    throw new RunFailure(
      "setup_failed",
      `could not set the worktree of the branch ${run.branch} to ${head}: ${String(error)}`,
    );
  }
  stop.check();
  deps.runs.update(run.id, { baseSha: head, targetSha: synced.sha });
  flow.workspace.current = { worktree, base: head };
  const usage = createRunUsage(deps, {
    run,
    settings: flow.settings,
    worktree,
    stop,
  });
  for (const command of config.setup) {
    const result = await usage.runCommand(command);
    if (!result.ok) {
      throw new RunFailure(
        "setup_failed",
        `setup command ${command} failed:\n${outputTail(result.output)}`,
      );
    }
  }
  return {
    sha: prBase,
    base: head,
    defaultBranch: run.defaultBranch,
    worktree,
    config,
    extension: pinnedExtension(run),
    usage,
  };
}

/**
 * 修正の実行で、最初に頼む仕事の文を作る。
 *
 * @param context 準備を終えた、修正の実行。
 * @returns 作業項目と、始めた修正依頼を区切って渡す文。
 */
export function revisionTask(context: RunContext): string {
  return revisionPrompt(context.item, requestOf(context), context.sha, () =>
    context.deps.ids.generate(),
  );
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
 *
 * コミットがなく、作業ツリーが手つかずのときだけ、成功で終われる(`finishWithoutCommits`)。
 * 手つかずでなければ、コミットがないことは、これまでどおり `no_commits` の失敗である。
 *
 * @param context 作業を終えた、修正の実行。
 */
export async function reviseWork(context: RunContext): Promise<void> {
  let verified: Verified;
  try {
    verified = await verifyWithFixes(context);
  } catch (error) {
    if (
      error instanceof RunFailure &&
      error.kind === "no_commits" &&
      (await untouched(context))
    ) {
      await finishWithoutCommits(context);
      return;
    }
    throw error;
  }
  await recordEntryReplies(context, requestOf(context), true);
  await publishRevision(context, verified);
}

// 作業ツリーが手つかずか。コミットがないと分かった後に、コミットしていない変更がなく、ブランチの先頭が範囲の起点のままかを見る。
// 検証が、HEAD が実行のブランチにあることを、先に確かめている。
async function untouched(context: RunContext): Promise<boolean> {
  const { git } = context.deps;
  const clean = await git.isClean(context.worktree);
  const head = await git.branchHead(context.worktree, context.run.branch);
  context.stop.check();
  return clean && head === context.base;
}

/**
 * コミットを足さなかった修正の実行を、答えだけで終わらせる。PR は更新しない。
 *
 * 次の順に進める。
 * 1. 依頼の中身ごとの答えを書かせて、保存する(`recordEntryReplies`)。形に沿った答えが得られなければ、`no_commits` で失敗にする
 * 2. 答えの種類から、終わり方を決める(`judgeNoCommitEnding`)。直したと答えた中身があれば、コミットがないのは食い違いなので、`no_commits` で失敗にする
 * 3. 1つのトランザクションで、実行を成功にし、作業項目を確認待ちへ戻す。理由は、すべて質問への答えなら `request_answered`、直さない中身があれば `request_declined`
 *
 * 秘密の値の走査も、push も、ファクトリーの記録の書き換えもしない。push するものがないため。
 * 作業項目が先に進行中から動かされていれば、実行だけを成功にする。
 *
 * @param context 作業を終えた、修正の実行。コミットも、コミットしていない変更もない。
 */
async function finishWithoutCommits(context: RunContext): Promise<void> {
  const { deps, run } = context;
  const kinds = await recordEntryReplies(context, requestOf(context), false);
  const reason = judgeNoCommitEnding(kinds);
  if (reason === undefined) {
    throw new RunFailure(
      "no_commits",
      "the agent made no commits, but it replied that it fixed the request",
    );
  }
  // ここから書き終えるまで、await を挟まない。止めた後に、成功を書かないため。
  context.stop.check();
  const finishedAt = deps.clock.now();
  const succeeded: RunChanges = { result: "succeeded", finishedAt };
  if (
    !deps.workItems.setStatus(run.workItemId, "running", "in_review", {
      at: finishedAt,
      actor: "factory",
      reason,
      runId: run.id,
      run: succeeded,
    })
  ) {
    deps.runs.update(run.id, {
      ...succeeded,
      failureDetail: "work item moved before review",
    });
  }
}

/**
 * 修正の実行の作業を、同じ PR に push して、確認待ちへ戻す。
 *
 * PR を作る実行の `publish` とは別の手順である。PR の題と本文は、エージェントに書かせず、変えない。
 * 変えるのは、本文の末尾の、ファクトリーの記録の折りたたみだけである(`withRecord`)。PR にコメントは書かない。
 *
 * 次の順に進める。
 * 1. 範囲の起点(`base_sha`)の後から検証した HEAD までを、秘密の値の走査にかける。見つかれば `leak_found`、走査できなければ `leak_scan_failed`
 * 2. push の向き先を確かめ、範囲の起点の後の差分が CI のファイルに触れるときは、実行を一時停止にする(`publish` と同じ決まり)
 * 3. PR がまだ開いているかを確かめる。開いていなければ `publish_failed`
 * 4. ブランチと作業ツリーが、検証した時から変わっていないかを確かめる
 * 5. 検証したコミットを push する。強制はしない。通らなければ `publish_failed`
 * 6. ファクトリーの記録を、PR の基点から HEAD までの変更で書き換える。書き換えられなくても、実行は成功にする
 * 7. 1つのトランザクションで、実行を成功にし、作業項目を確認待ちへ戻す(`pr_updated`)
 *
 * @param context 検証を通った、修正の実行。
 * @param verified 検証の結果。
 */
async function publishRevision(
  context: RunContext,
  verified: Verified,
): Promise<void> {
  const { deps, run } = context;
  const { prNumber } = pullRequestOf(run);
  context.stop.check();
  setPhase(context, "publishing");
  await scanForLeaks(context, verified.head);
  // PR ぜんたいの変更。人の確認が要る変更の印を決める。
  const changes = await deps.git.changesSince(
    context.worktree,
    context.sha,
    verified.head,
  );
  // この実行が足した変更。止めるかどうかは、これで決める。
  const added =
    context.base === context.sha
      ? changes
      : await deps.git.changesSince(
          context.worktree,
          context.base,
          verified.head,
        );
  const links = await ciLinks(context);
  await checkBeforePush(context, verified.head, ciFilePaths(added, links));
  const state = (await deps.pullRequests.state(run.repository, prNumber))
    ?.state;
  context.stop.check();
  if (state !== "open") {
    throw new RunFailure(
      "publish_failed",
      state === undefined
        ? `could not read the state of pull request #${prNumber}`
        : `pull request #${prNumber} is no longer open (${state})`,
    );
  }
  await ensureVerifiedBranch(context, verified);
  const flags = reviewFlags(
    changes,
    verified.config.protectedPaths,
    ciFilePaths(changes, links),
  );
  // ここから作業項目を確認待ちへ戻すまでは、一時停止と中止を受けない。push した後に、実行を止めないため。
  context.stop.enterCritical();
  const pushed = await deps.pullRequests.push({
    fullName: run.repository,
    worktree: context.worktree,
    branch: run.branch,
    sha: verified.head,
  });
  if (!pushed.ok) throw new RunFailure("publish_failed", pushed.detail);
  const record = factoryRecord(context, verified, flags);
  // 書き換えられなくても、push は済んでいるので、成功にして確認待ちへ戻し、そのことだけを残す。
  const rewritten = await deps.pullRequests.rewriteBody({
    fullName: run.repository,
    number: prNumber,
    rewrite: (body) => withRecord(body, record),
  });
  const notes = rewritten.ok
    ? []
    : [`could not rewrite the factory record: ${rewritten.detail}`];
  const finishedAt = deps.clock.now();
  const succeeded: RunChanges = {
    result: "succeeded",
    // GitHub のコメントの受け取りが、PR の先頭と照らす、ファクトリーが最後に push したコミット。
    pushedSha: verified.head,
    finishedAt,
    ...(notes.length === 0 ? {} : { failureDetail: notes.join("\n\n") }),
  };
  // 実行と作業項目は、1つのトランザクションで移す。間で止まると、実行だけが終わり、作業項目が進行中のまま残るため。
  // PR は更新したので、作業項目が先に動かされていても、実行は成功にし、そのことだけを残す。
  if (
    !deps.workItems.setStatus(run.workItemId, "running", "in_review", {
      at: finishedAt,
      actor: "factory",
      reason: "pr_updated",
      runId: run.id,
      run: succeeded,
    })
  ) {
    deps.runs.update(run.id, {
      ...succeeded,
      failureDetail: [...notes, "work item moved before review"].join("\n\n"),
    });
  }
}

/**
 * 修正の実行の失敗を書く。PR を作る実行の失敗(`fail`)とは違い、開いた PR と作業のフォルダを残す。
 *
 * 次の順に進める。
 * 1. 作業のフォルダがあれば、範囲の起点からの差分を patch に残す
 * 2. patch を書けたら、作業のフォルダを範囲の起点に戻す。次の修正の実行の準備が、改めて揃えるので、戻せなくてもよい
 * 3. 実行を失敗にし、作業項目を確認待ちへ戻す。失敗の種類を、履歴の理由にする。作業項目は、失敗にしない
 *
 * patch を書けなければ、作業を失わないよう、作業のフォルダは戻さない。
 * 作業項目が進行中でなければ(ほかの状態へ移った)、実行だけを失敗にする。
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
  // 実行と作業項目は、1つのトランザクションで移す。間で止まると、実行だけが終わり、作業項目が進行中のまま残るため。
  if (
    !deps.workItems.setStatus(run.workItemId, "running", "in_review", {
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
