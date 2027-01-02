import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type {
  PullRequestReviewRecord,
  ReviewExecution,
} from "@/server/application/ports/pull-request-review-store";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import type { Run } from "@/server/application/ports/run-repository";
import {
  hasFailedCheck,
  type ReviewCi,
  reviewCiOf,
} from "@/server/application/review-ci";
import type { ReviewFacts } from "@/server/application/review-facts";
import { judgeReviewLabel } from "@/server/application/review-label";
import { reviewScreenPlaces } from "@/server/application/review-screens";
import { mockupFilePath, workTreePath } from "@/server/application/run-paths";
import { askInForm } from "@/server/application/run-work-item-answer";
import { concludeReported } from "@/server/application/run-work-item-conclude";
import {
  PullRequestClosed,
  PullRequestTaken,
  type ReviewContext,
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import {
  pinnedExtension,
  type PreparedRun,
  type RunFlow,
} from "@/server/application/run-work-item-flow";
import { readOptionalConfig } from "@/server/application/run-work-item-investigation";
import {
  findFailedService,
  openPlace,
  stayOnMac,
} from "@/server/application/run-work-item-place";
import { collectFailedJobLogs } from "@/server/application/run-work-item-review-ci-logs";
import { collectReviewFacts } from "@/server/application/run-work-item-review-facts";
import {
  REVIEW_CONTINUE_PROMPT,
  REVIEW_EXECUTE_CONTINUE_PROMPT,
  reviewExecutePrompt,
  reviewReportPrompt,
  triagePrompt,
} from "@/server/application/run-work-item-review-prompts";
import {
  readChangedFiles,
  readReviewChangeSummary,
  writeReviewChangeSummary,
} from "@/server/application/run-work-item-review-summary";
import { lacksForCodex } from "@/server/application/run-work-item-stages";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import { beganOnCodex } from "@/server/application/session-choice";
import { ranCommandDuring } from "@/server/domain/agent-commands";
import { isCodexModel } from "@/server/domain/codex-model";
import type { ConsentedPush } from "@/server/domain/consented-push-chain";
import {
  consentedRevisionPushes,
  fixConsentedHead,
  fixDiffBase,
} from "@/server/domain/finding-fix-rereview";
import { launchChoiceOf } from "@/server/domain/launch-purpose";
import {
  parseJsonAnswer,
  proseOrNothing,
  proseWithoutJson,
} from "@/server/domain/pr-text-answer";
import {
  type ReadOnlyReason,
  readOnlyReasonOf,
  readOnlyReasonWith,
  rereviewReadOnlyReason,
  type ReviewChanges,
  type ReviewMode,
  reviewModeOf,
  type ReviewReport,
  type ReviewTriage,
  type ReviewTrigger,
  unstructuredReviewReport,
} from "@/server/domain/pull-request-review";
import { isSameRepository } from "@/server/domain/repository-identity";
import { aspectsOf, type ReviewAspect } from "@/server/domain/review-aspect";
import type { FailureKind } from "@/server/domain/run";

// 動かしてよいかの判断を読めなかったときに、動かさなかった理由として報告に書く文。画面に出る。
const TRIAGE_UNREADABLE_REASON =
  "動かしてよいかの判断を読めなかったので、コードを動かしませんでした";

// 動かす前に、PR の今の姿を確かめられなかったときに、動かさなかった理由として報告に書く文。画面に出る。
const CONSENT_UNCONFIRMED_REASON =
  "動かす前に PR とラベルを確認できなかったので、コードを動かしませんでした";

// 動かす前に、PR が閉じられていたときに、動かさなかった理由として報告に書く文。画面に出る。
const PULL_REQUEST_CLOSED_REASON =
  "動かす前に PR が閉じられていたので、コードを動かしませんでした";

// 動かす前に、タスクのプロダクトのラベルが、PR に付いていなかったときに、動かさなかった理由として報告に書く文。画面に出る。
// ラベルが外されたときと、手で選んだプロダクトのラベルが、元から付いていないときの、両方である。
const LABEL_MISSING_REASON =
  "動かす前にこのプロダクトのラベルが PR に付いていなかったので、コードを動かしませんでした";

// 動かす前に、ラベルは付いていたが、あなたが付けたものと確かめられなかったときに、動かさなかった理由として報告に書く文。画面に出る。
const LABEL_NOT_YOURS_REASON =
  "動かす前にラベルをあなたが付けたものと確認できなかったので、コードを動かしませんでした";

// 動かす前に、PR の先頭が、取り出したコミットから動いていたときに、動かさなかった理由として報告に書く文。画面に出る。
const HEAD_MOVED_REASON =
  "動かす前に PR の先頭が動いていたので、コードを動かしませんでした";

// 先頭のコミットが落ち着くのを待つ回数と、その間隔。PR に push した直後は、GitHub の答えと、取り込める参照が、少しの間食い違う。
const HEAD_READ_TRIES = 3;
const HEAD_READ_WAIT_MS = 2000;

// `setup` のコマンドが通らなかったときに、動かさなかった理由として報告に書く文。画面に出る。
const SETUP_FAILED_REASON =
  "setup のコマンドが通らなかったので、コードを動かしませんでした";

// サービスを起動するコマンドが通らなかったときに、報告に書く文。画面に出る。動かし始めた後にも使う。
const SERVICES_FAILED_REASON =
  "サービスを起動するコマンドが通らなかったので、コードを動かすのをやめました";

// VM を使えなくなったときに、報告に書く文。画面に出る。動かし始めた後にも使う。
const SANDBOX_FAILED_REASON =
  "VM を使えなくなったので、コードを動かすのをやめました";

/**
 * レビューの実行を準備する。
 *
 * 次の順に行う。
 * 0. 実行を始める前に受けた、残してあるラベルの付け直しを、今の同意にする(`adoptKeptRelabel`)。タスクの PR の記録を読む。記録が別のタスクに結び直されていれば(ラベルの付け直しで新しいタスクができた)、実行を失敗にせず、タスクを中止にする(履歴の理由は `pr_taken`)。同じ PR を、2つのタスクがレビューしないため
 * 1. 複製を最新にし、既定のブランチの先頭を決める。指示と拡張と設定は、PR の先頭ではなく、この先頭から読む。PR を書いた人が、指示を差し替えられないため
 * 2. PR の今の姿を読み直す。閉じられたか、マージされていれば、実行を失敗にせず、タスクを中止にする(履歴の理由は `pr_closed`)。結果が出たレビューの実行がすでにあるタスクは、完了にする(理由は `pr_merged` か `pr_closed`)。読めなければ `setup_failed`
 *    読み直した答えから、方式(`readOnlyReasonOf`)を決める。足したときの記録では決めない。ただし、ラベルを付けたときの先頭から、同意を延ばしてよいファクトリーの push のほかで動いた PR は、読むだけにする
 *    同意を延ばしてよい push は、ラベルで始まるレビュー(`label`、`relabel`)では修正の実行の push(`consentedRevisionPushes`)、修正の後の再レビューでは衝突の解消だけの実行の push である。返信を受けた再レビューでは、同意を延ばさない
 *    ラベルを付けたときの先頭の記録がなければ、ファクトリーがこの PR を作ったときに push したコミットからたどる
 *    push の記録は、先頭を取り込んだ後に読む
 *    返信を受けた再レビューは、ほかの人の返信が1つでもあれば、読むだけにする(`rereviewReadOnlyReason`)。返信は、同意を書き換えないので、修正で先頭が動いた PR は、元の決まりで、すでに読むだけである
 * 3. PR の先頭のコミットを、複製に取り込む(`fetchPullRequestHead`)。同じリポジトリのブランチの PR も、フォークの PR も、リポジトリの側の参照から取り込む
 *    取り込んだコミットが、読み直した先頭と違えば、少し待って、3回まで読み直す。それでも違えば失敗にする。PR が動いている間は、レビューしない
 * 4. PR の先頭のコミットから、手元のブランチと作業のフォルダを作る。信頼しない木として作る(`createWorktree`)。サブモジュールは取り出さない
 *    修正の後の再レビュー(`fix`)は、同意した先頭を書き換えずに、修正の実行が push したコミットに、同意を延ばして方式を決める(`fixConsentedHead`)。延ばすのは、指摘を書いたレビューで PR が許す方式が `executing` で、修正の実行が、そのレビューした先頭から始まったときだけである。PR の先頭が、push したコミットでも、そこから衝突の解消だけで進んだ先でもなければ、読むだけになる
 * 5. レビューする範囲の大きさと印を、変更の要約として実行に書く(`readReviewChangeSummary`)。記録するだけで、読めなければ書かず、準備はそのまま進める
 *    先頭のコミットの CI の結果も、このとき読む(`reviewCiOf`)。頼みに写す。読めなくても、準備は失敗にしない。渡せないものとして頼む
 *    失敗したチェックがあれば、GitHub Actions のジョブのログも読む(`collectFailedJobLogs`)。読めないログがあっても、準備は失敗にしない
 *    `package.json` の直接の依存の版が変わっていれば、npm のレジストリを読み、事実を頼みに写す(`checkDependencyUpdates`)。レジストリを読めなくても、準備は失敗にしない
 *    ファクトリーの記録で、PR を作ったタスクが決まれば、元の依頼も頼みに写す(`readOriginRequest`)
 * 6. 実行の記録(PR の先頭、設定のコミット、方式、きっかけ)を書く。再レビューは、受け取り待ちの印を消し、きっかけになった返信を、この記録に結ぶ(`PullRequestReviewStore.record`)
 *    続けて、5. で決めた変更の範囲を記録に書く(`recordChanges`)。決められなければ null を書く。エージェントに返す差分と、読まなかったファイルを数える元にし、後の再レビューが、変わったファイルの一覧を絞る元にする(`readChangedFiles`)
 * `setup` は、ここでは流さない。コードを動かしてよいと判断した後に、流す。
 *
 * @param flow 実行の流れ。
 * @returns セッションを開くのに使う値。範囲の起点は、PR の先頭のコミットである。
 */
export async function prepareReview(flow: RunFlow): Promise<PreparedRun> {
  const { deps, run, item, stop } = flow;
  // 止めた後に始まった流れは、何も書かずに抜ける。
  stop.check();
  const worktree = workTreePath(deps.dirs, run.id);
  setPhase({ deps, run }, "preparing");
  // 準備の途中で止まった実行は、作りかけの worktree とブランチを消してから作り直す。
  if (run.startSha !== null) {
    await deps.git.removeWorktree(run.repository, worktree, run.branch);
  }
  // 実行を始める前に受けた付け直しの同意を、方式を決める前に、今の同意にする。
  deps.pullRequestIntake.adoptKeptRelabel(item.id, run.startedAt);
  const location = deps.pullRequestIntake.findByWorkItem(item.id);
  if (location === undefined) {
    throw new RunFailure(
      "setup_failed",
      "the review item has no pull request to review",
    );
  }
  if (location.superseded) {
    throw new PullRequestTaken(
      `a newer review item reviews the pull request ${location.repository}#${location.number}`,
    );
  }
  // 再レビューのきっかけと、きっかけになった返信は、記録を書く前に読む。記録を書くと、返信が記録に結ばれる。
  const rereview = deps.reviews.findRereview(run.id, location.id);
  const synced = await deps.git.sync(run.repository);
  stop.check();
  if (!synced.ok) throw new RunFailure("setup_failed", synced.detail);
  const configSha = synced.sha;
  deps.runs.update(run.id, {
    startSha: configSha,
    defaultBranch: synced.defaultBranch,
  });
  const config = await readOptionalConfig(flow, configSha);
  // 修正の実行が push したコミットを、同意した先頭と並ぶ起点に足すのは、修正の後の再レビューだけである。ラベルで始まるレビューは、同意した先頭から、修正の push をたどる(`consentedPushes`)。
  const pinned = await pinPullRequest(
    flow,
    location,
    rereview.trigger === "fix" && rereview.fix != null
      ? fixConsentedHead(rereview.fix)
      : null,
    rereview.trigger,
  );
  // 返信を受けた再レビューは、ほかの人の返信が1つでもあれば、読むだけにする。
  const pullRequestReason = rereviewReadOnlyReason(
    pinned.readOnlyReason,
    rereview.trigger,
    rereview.replies,
  );
  const readOnlyReason = readOnlyReasonWith(
    await modelOnlyReads(flow, configSha, config),
    pullRequestReason,
  );
  const mode = reviewModeOf(readOnlyReason);
  const allowedMode = reviewModeOf(pullRequestReason);
  if (
    !(await deps.git.createWorktree(
      run.repository,
      worktree,
      run.branch,
      pinned.headSha,
      true,
    ))
  ) {
    throw new RunFailure(
      "setup_failed",
      `could not create a worktree for the branch ${run.branch}`,
    );
  }
  flow.workspace.current = { worktree, base: pinned.headSha };
  stop.check();
  // レビューする範囲の大きさを、実行に残す。先頭は決めてあり、動かないので、読んでいる間に、確かめた状態は古くならない。
  // 読めなければ、残さない。準備は、そのまま進める。一時停止から再開した実行は、準備し直さずに開き直すので、ここで書いておく。
  // 範囲は、記録に書き、エージェントに返す差分と、読まなかったファイルを数える元にする。決められなければ、GitHub から差分を読ませ、数えない。
  let changes: ReviewChanges | null = null;
  const summary = await readReviewChangeSummary(
    flow,
    {
      baseRefName: pinned.baseRefName,
      defaultBranch: synced.defaultBranch,
      defaultSha: configSha,
      headSha: pinned.headSha,
      protectedPaths: config?.protectedPaths ?? [],
    },
    (range) => {
      changes = range;
    },
  );
  stop.check();
  if (summary !== undefined) writeReviewChangeSummary(flow, summary);
  // 版を変えた依存の事実と、元の依頼を集め、頼みに写す。集められなくても、準備は止めない。
  const facts = await collectReviewFacts(flow, {
    location,
    changes,
    headSha: pinned.headSha,
    configSha,
    online: true,
  });
  // 先頭のコミットの CI の結果は、頼みに写す。読めなくても、準備は止めない。渡せないものとして頼む。
  const ci = await readReviewCi(flow, location, pinned.headSha);
  // 修正の後の再レビューには、修正が変えたファイルの一覧を渡す。前のレビューの先頭と変更の範囲は、ファクトリーの記録から取る。
  const changedFiles =
    rereview.trigger === "fix" && rereview.previous !== null
      ? await readChangedFiles(flow, rereview.previous, pinned.headSha, changes)
      : null;
  stop.check();
  deps.reviews.record({
    id: deps.ids.generate(),
    pullRequestId: location.id,
    runId: run.id,
    headSha: pinned.headSha,
    viewerLogin: pinned.viewerLogin,
    configSha,
    mode,
    allowedMode,
    trigger: rereview.trigger,
    draftPolicy: flow.settings.reviewDraft,
    createdAt: deps.clock.now(),
  });
  deps.reviews.recordChanges(run.id, changes);
  const usage = createRunUsage(deps, {
    run,
    settings: flow.settings,
    worktree,
    place: flow.place,
    stop,
  });
  // 会話は、始めた場所でしか続けられない。コードを動かすレビューは、読む起動から VM の中で始める。
  if (mode === "executing") await openPlace(flow, config, "new");
  else stayOnMac(flow);
  return {
    configSha,
    base: pinned.headSha,
    defaultBranch: synced.defaultBranch,
    worktree,
    config,
    extension: pinnedExtension(run),
    resolution: null,
    review: {
      mode,
      allowedMode,
      readOnlyReason,
      headSha: pinned.headSha,
      pullRequestNumber: location.number,
      pullRequestId: location.id,
      viewerLogin: pinned.viewerLogin,
      executed: false,
      stopReason: null,
      changedFiles,
      aspects: reviewAspectsOf(changes, facts),
      ci,
      facts,
    },
    usage,
  };
}

// 先頭のコミットの CI の結果と、失敗したジョブのログを読む。読めないか、PR の先頭が `headSha` から動いていれば、渡せないもの(`unavailable`)にする。
async function readReviewCi(
  { deps, stop }: RunFlow,
  location: PullRequestTarget,
  headSha: string,
): Promise<ReviewCi> {
  const checks = await deps.reviewPullRequests.readHeadChecks(location.id);
  stop.check();
  const ci = await collectFailedJobLogs(
    deps.reviewPullRequests,
    location.repository,
    reviewCiOf(checks.ok ? (checks.value ?? undefined) : undefined, headSha),
  );
  stop.check();
  return ci;
}

// 開き直した実行が、CI の結果を入れる頼み(`reviewPrompt` か `reviewExecutePrompt`)を、これから新しく作りうるか。
// 分かれ方は、続きから進める所(`reviewPullRequest` と `execute`)と揃える。準備の途中で止まった実行は、開き直さず、準備からやり直すので、ここには来ない。
function rebuildsCiPrompt(
  { phase, sessionId }: Pick<Run, "phase" | "sessionId">,
  { mode, executed }: Pick<PullRequestReviewRecord, "mode" | "executed">,
): boolean {
  if (phase === "implementing") {
    return sessionId === null || mode === "executing";
  }
  return phase === "verifying" && (sessionId === null || !executed);
}

// 変更に当てはまる観点。範囲を決められなかったときは、設計だけで決める。
function reviewAspectsOf(
  changes: ReviewChanges | null,
  { originRequest }: Pick<ReviewFacts, "originRequest">,
): readonly ReviewAspect[] {
  return aspectsOf({
    files: changes?.files ?? [],
    sections: originRequest?.design?.sections ?? null,
  });
}

// ファクトリーがこの PR を作ったときに push したコミット。作っていないか、記録を読めなければ null。
// リポジトリの ID は照らさない。今の先頭とつながるかを SHA で確かめるので、別のリポジトリの記録とは、つながらない。
function createdHead(
  { deps, run }: RunFlow,
  { repository, number }: PullRequestTarget,
): string | null {
  try {
    const [creation] = deps.runs.listPullRequestCreations(repository, number);
    return creation?.pushedSha ?? null;
  } catch (error) {
    deps.logError(
      `Failed to read the run that made the pull request of review run ${run.id}:`,
      error,
    );
    return null;
  }
}

// 同意を延ばしてよい、ファクトリーの push の記録。先頭を取り込んだ後に読む。レビューを始めた後に終わった実行も、拾うためである。
// ラベルで始まるレビューは、修正の実行の push をたどる。修正の後の再レビューは、修正の push への同意を `fixConsentedHead` で決めるので、衝突の解消だけをたどる。
// 返信を受けた再レビューは、同意を延ばさない。記録を読めなければ、延ばさずに進める。先頭が動いていれば、読むだけになる。
function consentedPushes(
  { deps, run }: RunFlow,
  location: PullRequestTarget,
  trigger: ReviewTrigger,
): readonly ConsentedPush[] {
  if (trigger === "reply") return [];
  try {
    const { repository, number } = location;
    return trigger === "fix"
      ? deps.runs.listConflictResolutions(repository, number)
      : consentedRevisionPushes(
          deps.runs.listRevisionPushes(repository, number),
        );
  } catch (error) {
    deps.logError(
      `Failed to read the factory pushes to the pull request of review run ${run.id}:`,
      error,
    );
    return [];
  }
}

// PR を読み直し、先頭のコミットを複製に取り込んで、レビューする先頭と方式を決める。
// GitHub の答えの先頭と、取り込んだ参照の先頭が食い違えば、少し待って読み直す。3回まで試す。
async function pinPullRequest(
  flow: RunFlow,
  location: PullRequestTarget,
  fixConsentedHeadSha: string | null,
  trigger: ReviewTrigger,
): Promise<
  Pick<ReviewContext, "headSha" | "viewerLogin"> & {
    readonly readOnlyReason: ReadOnlyReason | null;
    readonly baseRefName: string | null;
  }
> {
  const { deps, run, item, stop } = flow;
  for (let attempt = 1; ; attempt += 1) {
    const answer = await deps.reviewPullRequests.readPullRequest(location.id);
    stop.check();
    if (!answer.ok) {
      throw new RunFailure(
        "setup_failed",
        `could not read the pull request ${location.repository}#${location.number} (${answer.failure})`,
      );
    }
    const snapshot = answer.value;
    if (snapshot === null) {
      throw new RunFailure(
        "setup_failed",
        `the pull request ${location.repository}#${location.number} could not be found`,
      );
    }
    if (snapshot.state !== "open") {
      throw new PullRequestClosed(
        `the pull request ${location.repository}#${location.number} is not open`,
        snapshot.state,
      );
    }
    // タスクの行き先を、別のリポジトリに選び直していないか。PR の番号は、リポジトリごとに別の PR を指す。
    // 登録した行の GitHub の ID と、PR のリポジトリの ID で見分ける。ID を持たない行は、名前で見分ける。
    const row =
      item.effectiveProductId === null
        ? undefined
        : deps.products.findRepository(item.effectiveProductId, run.repository);
    if (
      !isSameRepository(
        { fullName: run.repository, githubId: row?.githubId ?? null },
        { fullName: location.repository, githubId: snapshot.repositoryId },
      )
    ) {
      throw new RunFailure(
        "setup_failed",
        `the review item is placed in ${run.repository}, not in the repository of its pull request ${location.repository}`,
      );
    }
    const fetched = await deps.git.fetchPullRequestHead(
      run.repository,
      location.number,
    );
    stop.check();
    if (!fetched.ok) throw new RunFailure("setup_failed", fetched.detail);
    if (fetched.sha === snapshot.headSha) {
      return {
        headSha: fetched.sha,
        baseRefName: snapshot.baseRefName,
        viewerLogin: snapshot.viewerLogin,
        readOnlyReason: readOnlyReasonOf({
          authorId: snapshot.authorId,
          viewerId: snapshot.viewerId,
          isCrossRepository: snapshot.isCrossRepository,
          headSha: fetched.sha,
          headShaAtLabel: location.headShaAtLabel,
          createdHeadSha: createdHead(flow, location),
          fixConsentedHeadSha,
          pushes: consentedPushes(flow, location, trigger),
        }),
      };
    }
    if (attempt >= HEAD_READ_TRIES) {
      throw new RunFailure(
        "setup_failed",
        "the head of the pull request moved while the review was prepared",
      );
    }
    await deps.wait(HEAD_READ_WAIT_MS);
    stop.check();
  }
}

// レビューに選んだモデルで、このリポジトリのコードを動かせないかを答える。動かせないのは、codex に渡せないものを使うリポジトリだけである。
async function modelOnlyReads(
  flow: RunFlow,
  configSha: string,
  config: RepoConfig | null,
): Promise<boolean> {
  const { model } = launchChoiceOf(flow.settings, "review");
  if (!isCodexModel(model)) return false;
  const extension = pinnedExtension(flow.run);
  return lacksForCodex(flow, { configSha, config, extension });
}

// 読み始める前の実行の方式を、今の設定で決め直す。設定のファイルと拡張は、準備のときと同じコミットから読む。
async function modeBeforeReading(
  flow: RunFlow,
  { allowedMode, configSha }: PullRequestReviewRecord,
): Promise<ReviewMode> {
  if (allowedMode === "read_only") return allowedMode;
  const config = await readOptionalConfig(flow, configSha);
  return (await modelOnlyReads(flow, configSha, config))
    ? "read_only"
    : allowedMode;
}

/**
 * 準備を終えたレビューの実行を、開き直すときの値を、実行の記録から読む。
 *
 * CI の結果を入れる頼みを作り直すときだけ、GitHub から、先頭のコミットのチェックを1回読み直し、失敗があればログも読む。読めないときと、停止中に先頭が動いたときは、渡せないものとして頼み、実行は失敗にしない。
 * ほかでは、ネットワークに出ない。PR を読み直さず、取り込み直さない。版を変えた依存の事実も、レジストリには問い合わせず、複製から分かることだけを調べ直す。元の依頼は、保存した記録から読み直す。再開した実行は、準備のときに決めた先頭のコミットと、PR が許す方式で続ける。
 *
 * @param flow 実行の流れ。
 * @returns レビューの値と、範囲の起点(PR の先頭のコミット)。
 */
export async function reopenReview(flow: RunFlow): Promise<{
  readonly review: ReviewContext;
  readonly base: string;
}> {
  const { deps, run, item } = flow;
  const record = deps.reviews.findByRunId(run.id);
  const location = deps.pullRequestIntake.findByWorkItem(item.id);
  if (record === undefined || location === undefined) {
    throw new RunFailure(
      "agent_error",
      "the review run has no record of its preparation",
    );
  }
  const facts = await collectReviewFacts(flow, {
    location,
    changes: record.changes,
    headSha: record.headSha,
    configSha: record.configSha,
    online: false,
  });
  // 読み始める前に止まっている間に、設定のモデルが変わっていれば、方式も合わせる。読み始めていれば、始めた会話を続けるので、変えない。
  const { allowedMode } = record;
  const mode =
    run.sessionId === null
      ? await modeBeforeReading(flow, record)
      : record.mode;
  if (mode !== record.mode) deps.reviews.changeMode(run.id, mode);
  // PR が許さない理由は、記録に残していない。
  const readOnlyReason = mode === allowedMode ? null : "model_only_reads";
  return {
    review: {
      mode,
      allowedMode,
      readOnlyReason,
      headSha: record.headSha,
      pullRequestNumber: location.number,
      pullRequestId: location.id,
      viewerLogin: record.viewerLogin,
      executed: record.executed,
      stopReason: record.stopReason,
      changedFiles: null,
      aspects: reviewAspectsOf(record.changes, facts),
      // 準備のときに読んだ CI の結果は、記録に持たない。使う頼みを作り直すときだけ、読み直す。
      ci: rebuildsCiPrompt(run, { mode, executed: record.executed })
        ? await readReviewCi(flow, location, record.headSha)
        : { kind: "unavailable" },
      facts,
    },
    base: record.headSha,
  };
}

/**
 * 実行の、準備で決めたレビューの値を返す。
 *
 * レビューのタスクの実行は、準備(`prepareReview`)か開き直し(`reopenReview`)が、必ず値を持たせる。ないのは、ファクトリーの誤りである。
 *
 * @param context 実行の、レビューの値。
 * @throws {RunFailure} レビューの値がないとき(`agent_error`)。
 */
export function reviewTargetOf(
  context: Pick<RunContext, "review">,
): ReviewContext {
  if (context.review === null) {
    throw new RunFailure("agent_error", "the review run has no review context");
  }
  return context.review;
}

/**
 * レビューの流れを進める。読み、必要なら動かして確かめ、報告を書かせ、確認待ちで終える。
 *
 * 段階は、実行の段階(`RunPhase`)と対応させる。再開した実行は、止まった段階から続ける。
 * - 読む(`implementing`): 読む道具だけで、PR を読ませる(`AgentSession.read`)。ファイルを書き換えられず、コマンドも動かせない
 * - 動かして確かめる(`verifying`): 方式が `executing` で、読んだ後の判断が「動かしてよい」のときだけ。`setup` を流し、実装と同じ道具で動かさせる
 * - 報告(`reporting`): 道具を使わせずに、レビュー報告を決まった形(`ReviewReportFormat`)で書かせる
 *
 * 判断と報告は、直前の起動のキャッシュを読めるときは、直前の起動と同じ道具で、呼び出しを断り、文の中の JSON で答えさせる。読めないときは、道具を渡さずに答えさせる(`askInForm`)。
 * 動かしてよいかの判断(`triagePrompt`)は、道具を使わせずに答えさせる。判断は、エージェントの判断であり、境界ではない。
 * 判断が「動かさない」か、読めないか、`services` か `setup` が通らなければ、動かさずに報告まで進む。動かさなかった理由は、報告に残す。
 * VM を使えなくなったときも、動かし始めた後でも、そこでやめて報告まで進む。
 * 方式が `read_only` なら、動かさず、`setup` も流さない。動かす段階で止まっていても、読む所からやり直す。
 * 動かし始めたことと、動かさなかった理由は、実行の記録に書く。一時停止から再開しても、報告に同じ事実を書くため。
 *
 * 報告は、終えるまで保存しない。報告で止まった実行は、再開したときに、読み直さず、報告だけを頼み直す。
 * 形に沿わない答えは、1回だけ頼み直す。それでも形に沿わなければ、平文を概要に入れた報告にする。
 * 平文は、形に沿った結果で答えさせたときは、報告の起動の最後の文、読んだ起動の最後の文の順に使う。
 * 文で答えさせたときは、読んだ起動の最後の文を先に使い、報告の起動の最後の文は、はっきり文だと言えるときだけ使う(`proseOrNothing`)。JSON を、報告に載せないため。
 * どちらのときも、動かした起動の最後の文を、読んだ起動の最後の文より先に使う。ただし、JSON を含まないときだけである(`proseWithoutJson`)。
 * どれも空なら、失敗(`no_result`)にする。失敗の詳細に、エージェントの出力は入れない。
 *
 * @param context 準備を終えた実行。
 * @param prompt 最初に頼む仕事の文を作る関数。続きから進めるときは呼ばない。
 */
export async function reviewPullRequest(
  context: RunContext,
  prompt: () => string | Promise<string>,
): Promise<void> {
  const target = reviewTargetOf(context);
  const { phase } = context.run;
  let execution: ReviewExecution = {
    executed: target.executed,
    stopReason: target.stopReason,
  };
  // 報告が読めないときに使う、作業の起動の最後の文。使いたい順(動かした起動、読んだ起動)に並べる。
  let workTexts: readonly string[] = [];
  // コードを動かし終えた起動の最後の文。最後に報告を書かせたので、報告として先に読む。動かさなかったときは null。
  let executedText: string | null = null;
  // CI の結果を入れた最初の頼みを、この流れで送ったか。
  let sentFirstPrompt = false;
  const executeCode = async (resumed: boolean) => {
    const result = await execute(context, resumed);
    executedText = result.text;
    // 最後の文は報告の `json` の囲みのはずなので、JSON を含まない文だけを、平文の候補にする。
    // 言語のない囲みは残す。報告の決まりを持たないセッションは、コマンドの出力を囲みに入れた平文を書くため。
    workTexts = [proseWithoutJson(result.text ?? ""), ...workTexts];
    return result.execution;
  };
  // 動かす段階で止まった実行が、読むだけになるのは、セッションがないときだけである。続ける会話がないので、読む所から始める。
  if (
    phase === "preparing" ||
    phase === "implementing" ||
    (phase === "verifying" && target.mode === "read_only")
  ) {
    setPhase(context, "implementing");
    sentFirstPrompt =
      phase === "preparing" || context.usage.sessionId() === null;
    const read = await context.session.read(
      sentFirstPrompt ? await prompt() : REVIEW_CONTINUE_PROMPT,
      "review",
      // 画面のモックアップと、撮った画面の画像は、実行のフォルダに置くので、作業のフォルダの外にある。外を読んだ数に入れない。
      [
        mockupFilePath(context.deps.dirs, context.run.id),
        ...reviewScreenPlaces(
          {
            dirs: context.deps.dirs,
            runId: context.run.id,
            headSha: target.headSha,
          },
          target.facts.originRequest?.screenshots,
        ).map(({ path }) => path),
      ],
    );
    workTexts = [read.resultText];
    if (target.mode === "executing") {
      const decision = await triage(context, await fixDiffBaseOf(context));
      execution = decision.safeToExecute
        ? await executeCode(false)
        : declineToExecute(context, decision.reason);
    }
  } else if (phase === "verifying") {
    execution = await executeCode(target.executed);
  }
  setPhase(context, "reporting");
  const written = await writeReport(context, target, execution, {
    workTexts,
    executedText,
    // 再開で読み直した結果は、最初の頼みも、動かす頼みも送らずに報告へ進むと、まだ伝えていない。
    unseenCi:
      sentFirstPrompt || executedText !== null || !hasFailedCheck(target.ci)
        ? null
        : target.ci,
  });
  await concludeReported(
    context,
    { reviewReport: written.report },
    written.note,
  );
}

// コードを動かさないと決めたことを、実行の記録に書く。`executed` は、すでに動かし始めた実行を止めるときだけ真にする。
function declineToExecute(
  context: RunContext,
  reason: string,
  executed = false,
): ReviewExecution {
  const execution = { executed, stopReason: reason };
  context.deps.reviews.settle(context.run.id, execution);
  return execution;
}

// 動かす前に、PR が開いていて、先頭が取り出したコミットのままで、ログインしているユーザーが付けたラベルが今も付いているかを、読み直して確かめる。
// 一時停止の間に、PR が閉じられたか、先頭が動いたか、ラベルが外されたかもしれない。ラベルは、利用者がコードを動かしてよいと頼んだ印である。
// 動かしてよければ undefined を返す。動かさないなら、報告に書く理由を返す。読めないときも、動かさない。
async function reasonNotToExecute(
  context: RunContext,
): Promise<string | undefined> {
  const { deps, item, stop } = context;
  const location = deps.pullRequestIntake.findByWorkItem(item.id);
  const answer =
    location === undefined
      ? undefined
      : await deps.reviewPullRequests.readPullRequest(location.id);
  stop.check();
  if (location === undefined || !answer?.ok || answer.value === null) {
    return CONSENT_UNCONFIRMED_REASON;
  }
  const snapshot = answer.value;
  if (snapshot.state !== "open") return PULL_REQUEST_CLOSED_REASON;
  if (snapshot.headSha !== reviewTargetOf(context).headSha) {
    return HEAD_MOVED_REASON;
  }
  const verdict = judgeReviewLabel(deps, {
    productId: item.effectiveProductId,
    snapshot,
    number: location.number,
    url: location.url,
  });
  if (verdict.kind === "trusted") return undefined;
  if (verdict.kind === "product_missing") return CONSENT_UNCONFIRMED_REASON;
  return verdict.reason === "label_missing"
    ? LABEL_MISSING_REASON
    : LABEL_NOT_YOURS_REASON;
}

// 読んだ後に、コードを動かしてよいかを、道具を使わせずに答えさせる。
// `diffBase` があれば、前のレビューの先頭からの差分だけで判断してよいと伝える(`triagePrompt`)。判断は、エージェントのものである。
// 形に沿わない答えは、1回だけ頼み直す。それでも読めなければ、動かさない。
async function triage(
  context: RunContext,
  diffBase: string | null,
): Promise<ReviewTriage> {
  const { reviewTriage: format } = context.deps;
  for (const retry of [false, true]) {
    const answered = await askInForm(context.session, {
      prompt: async (form) => triagePrompt(retry, form, diffBase),
      jsonSchema: format.jsonSchema,
      purpose: "review",
    });
    const decision = format.parse(answered.value);
    if (decision !== undefined) return decision;
  }
  return { safeToExecute: false, reason: TRIAGE_UNREADABLE_REASON };
}

// 修正の後の再レビューで、動かしてよいかを、前のレビューの先頭からの差分だけで判断してよいときの、差分の起点(前のレビューの先頭)。ほかのときは null。
// 記録の条件(`fixDiffBase`)を満たし、前のレビューの先頭が、今の先頭の祖先(履歴が書き換えられていない)のときだけ返す。
// 判断の頼みを作る直前に確かめる。記録は準備のときに書き終えているので、再開した実行も、同じ記録と複製から確かめられる。
// 祖先かを確かめられない(前のコミットが複製にないなど)ときは、PR 全体で判断させる。
async function fixDiffBaseOf(context: RunContext): Promise<string | null> {
  const { deps, run } = context;
  const target = reviewTargetOf(context);
  const rereview = deps.reviews.findRereview(run.id, target.pullRequestId);
  if (rereview.trigger !== "fix") return null;
  const base = fixDiffBase({
    previous: rereview.previous,
    fix: rereview.fix,
    headSha: target.headSha,
  });
  if (base === null) return null;
  try {
    return (await deps.git.isAncestor(run.repository, base, target.headSha))
      ? base
      : null;
  } catch (error) {
    context.stop.check();
    deps.logError(
      `Failed to read whether the previous head is in the history of the head of review run ${run.id}:`,
      error,
    );
    return null;
  }
}

// 修正の後の再レビューで、前のレビューの結果を渡している(コードを動かす方式では、連なりが信頼できる)ときの、前のレビューがレビューした先頭。
// コードを動かす段階の頼みに、修正が変えた所を `git diff` で見られると足すために読む。ほかのときは null。
// 記録は準備のときに書き終えているので、再開した実行も、同じ答えを読める。
function previousHeadOfFix(context: RunContext): string | null {
  const { deps, run } = context;
  const rereview = deps.reviews.findRereview(
    run.id,
    reviewTargetOf(context).pullRequestId,
  );
  return rereview.trigger === "fix" && rereview.previous?.trusted === true
    ? rereview.previous.headSha
    : null;
}

// コードを動かして確かめる。`resumed` なら、`setup` を流し終えて動かし始めた実行の続きなので、`setup` を流し直さない。
// `services` か `setup` が通らなければ、動かさない。動かし始める前に、動かし始めたことを実行の記録に書く。再開した実行が、同じ事実を報告に書くため。
// 頼みには、`setup` のコマンドがあるかを伝える。ないときは何も流していないと伝える(`reviewExecutePrompt`)。再開で頼みを作り直すときも、同じ設定から決める。
// 設定の検証のコマンドも渡す。設定は、既定のブランチの先頭から読んだもので、PR を書いた人は変えられない。
// 動かす起動には、最後のメッセージにレビューの報告を書かせる(`reviewExecuteReportLines`)。報告のためだけに、起動を起こさないため。
// 動かした起動の最後の文(`text`)も返す。動かさなかったときは、null にする。
// 途中で VM を使えなくなったら、そこでやめる。読み終えた結果を、報告に残すためである。
async function execute(
  context: RunContext,
  resumed: boolean,
): Promise<ExecutedReview> {
  const progress = { begun: resumed };
  try {
    return await runReviewedCode(context, resumed, progress);
  } catch (error) {
    if (!(error instanceof RunFailure) || error.kind !== "sandbox_failed") {
      throw error;
    }
    return {
      execution: declineToExecute(
        context,
        SANDBOX_FAILED_REASON,
        progress.begun,
      ),
      text: null,
    };
  }
}

type ExecutedReview = {
  readonly execution: ReviewExecution;
  readonly text: string | null;
};

// `execute` の中身。エージェントに動かさせ始めたら、`progress` に印を付ける。
async function runReviewedCode(
  context: RunContext,
  resumed: boolean,
  progress: { begun: boolean },
): Promise<ExecutedReview> {
  const decline = (reason: string, executed?: boolean) => ({
    execution: declineToExecute(context, reason, executed),
    text: null,
  });
  const blocked = await reasonNotToExecute(context);
  if (blocked !== undefined) return decline(blocked, resumed);
  setPhase(context, "verifying");
  const setup = context.config?.setup ?? [];
  // 止めた VM のコンテナは、起こしても戻らないので、再開のときも流す。
  const failedService = await findFailedService(context.usage, context.config);
  if (failedService !== undefined) {
    context.deps.logError(
      `${failedService.command} failed when review run ${context.run.id} was about to run the code:`,
      new Error(failedService.output),
    );
    return decline(SERVICES_FAILED_REASON, resumed);
  }
  if (!resumed) {
    for (const command of setup) {
      const result = await context.usage.runCommand(command);
      if (!result.ok) return decline(SETUP_FAILED_REASON);
    }
    context.deps.reviews.settle(context.run.id, {
      executed: true,
      stopReason: null,
    });
    progress.begun = true;
  }
  const ran = await context.session.work(
    resumed && context.usage.sessionId() !== null
      ? REVIEW_EXECUTE_CONTINUE_PROMPT
      : reviewExecutePrompt(
          {
            hasSetup: setup.length > 0,
            previousHeadSha: previousHeadOfFix(context),
            checks: context.config?.checks ?? [],
            ci: reviewTargetOf(context).ci,
            report: {
              previousFindings: previousOf(context)?.shown ?? null,
              aspects: reviewTargetOf(context).aspects,
            },
          },
          () => context.deps.ids.generate(),
        ),
    "review",
  );
  return {
    execution: { executed: true, stopReason: null },
    text: ran.resultText,
  };
}

// 報告の起動の失敗のうち、読んだ結果を捨てずに、平文で終えてよいもの。
// 利用の上限は一時停止にして再開で頼み直すので、含めない。拡張のファイルの食い違いは、守りの失敗なので、含めない。
const REPORT_FALLBACK_NOTES: Readonly<Partial<Record<FailureKind, string>>> = {
  budget_exceeded: "the report call used up the budget",
  time_exceeded: "the report call used up the time limit",
  agent_error: "the report call failed",
  sandbox_failed: "the sandbox failed during the report call",
};

// 前のレビューの結果を、最初の頼みでエージェントに見せた再レビューの、見せた前のレビューと件数。ほかのレビューは null。
// 見せた前のレビューと件数は、頼みを作るときに、実行の記録に残してある(`reviewTask`)。ここで探し直さない。
// 探し直すと、その間に増えた報告や、修正の実行の答えで、見せたものと違うレビューや件数を指しうる。
function previousOf(context: RunContext) {
  return context.deps.reviews.findByRunId(context.run.id)?.previous ?? null;
}

// コードを動かす段階の間に、エージェントがコマンドを動かした記録があるかを、作業ログから答える。
// 段階を始めなかったときと、途中で止めたときは、報告が使わないので、読まない。
// 作業ログを読めなければ、確かめられないので、動かしたとは言わない。レビューは止めない。
async function ranCommandOf(
  context: RunContext,
  execution: ReviewExecution,
): Promise<boolean> {
  if (!execution.executed || execution.stopReason !== null) return false;
  const { deps, run, stop } = context;
  // codex は、読む起動でも、ファイルをシェルで読む。
  const readsByCommand = beganOnCodex(deps.runLaunches, {
    runId: run.id,
    sessionId: context.usage.sessionId(),
  });
  try {
    const log = await deps.workLog.read(run.id);
    return ranCommandDuring({ ...log, readsByCommand }, "verifying");
  } catch (error) {
    deps.logError(
      `Failed to read the work log of review run ${run.id} to see whether a command was run:`,
      error,
    );
    return false;
  } finally {
    // ログを読む間に、一時停止か中止を頼まれていれば、ここで受ける。
    stop.check();
  }
}

// 報告を書かせる。決まった形の報告を得るか、平文の報告にするか、失敗にする。
// コードを動かし終えた起動の最後の文(`executedText`)が、決まった形の報告なら、報告の起動を起こさずに、それを使う。
// 読めなければ、そのことをログに残し、報告の起動で書かせる。報告の起動の印(`reporting`)も、作業ログに残る。
// 報告の起動が、予算か時間の上限に達するか、エージェントの誤りか VM の失敗で終わったときは、平文があれば、それを概要に入れて終える。
// 読んだ作業を、報告の起動の失敗で捨てないため。平文を使う順は、調査の報告(`run-work-item-investigation.ts`)と同じ決まりである。
// 終えたことの印(`note`)は、エージェントの文を含まない決まった文にする。
async function writeReport(
  context: RunContext,
  target: ReviewContext,
  execution: ReviewExecution,
  texts: {
    readonly workTexts: readonly string[];
    readonly executedText: string | null;
    readonly unseenCi: ReviewCi | null;
  },
): Promise<{ report: ReviewReport; note?: string }> {
  const { reviewReport: format } = context.deps;
  const { workTexts, executedText, unseenCi } = texts;
  // 前の指摘ごとの結果は、前のレビューの結果を、最初の頼みでエージェントに見せた再レビューだけが書く。
  // 値のない記録(見せていない実行と、値を残す前の実行)は、書かせず、書かれても捨てる。
  const previous = previousOf(context);
  const facts = {
    headSha: target.headSha,
    mode: target.mode,
    readOnlyReason: target.readOnlyReason,
    executed: execution.executed,
    ranCommand: await ranCommandOf(context, execution),
    stopReason: execution.stopReason,
    ciFailed: hasFailedCheck(target.ci),
    aspects: target.aspects,
    previous,
  };
  if (executedText !== null) {
    const report = format.parse(parseJsonAnswer(executedText), facts);
    if (report !== undefined) return { report };
    context.deps.log(
      `Asked for the review report of run ${context.run.id} in a separate call: the last message of the run of the code had no report in the form`,
    );
  }
  const nextNonce = () => context.deps.ids.generate();
  let plain: string | undefined;
  // 文で答えさせた(`text`)かどうか。平文の使い方が変わる。
  let inText = false;
  // 平文の候補を、使いたい順に並べる。
  const sources = () =>
    inText ? [...workTexts, plain] : [plain, ...workTexts];
  const ask = async (retry: boolean) => {
    const answered = await askInForm(context.session, {
      prompt: async (form) =>
        reviewReportPrompt(
          {
            retry,
            mode: target.mode,
            executed: execution.executed,
            stopReason: execution.stopReason,
            previousFindings: previous?.shown ?? null,
            ciFailed: facts.ciFailed,
            aspects: facts.aspects,
            answer: form,
            // 頼み直しは同じセッションの続きで、1回目の頼みの結果とログが見えているので、繰り返さない。
            unseenCi: retry ? null : unseenCi,
          },
          nextNonce,
        ),
      jsonSchema: format.jsonSchema,
      purpose: "review",
    });
    inText = answered.form === "text";
    return {
      report: format.parse(answered.value, facts),
      // 文で答えさせた答えの文は、`json` の囲みを含む。囲みも JSON もない文だけを、平文にする。
      resultText: inText
        ? proseOrNothing(answered.resultText)
        : answered.resultText,
    };
  };
  try {
    const first = await ask(false);
    let report = first.report;
    plain = first.resultText;
    if (report === undefined) {
      const second = await ask(true);
      report = second.report;
      // 平文は、新しい答えを先に使う。
      plain =
        second.resultText.trim() === "" ? first.resultText : second.resultText;
    }
    const result = report ?? unstructuredReviewReport(sources(), facts);
    if (result === undefined) {
      throw new RunFailure("no_result", "the agent wrote no result");
    }
    return { report: result };
  } catch (error) {
    const note =
      error instanceof RunFailure
        ? REPORT_FALLBACK_NOTES[error.kind]
        : undefined;
    const fallback =
      note === undefined
        ? undefined
        : unstructuredReviewReport(sources(), facts);
    if (note === undefined || fallback === undefined) throw error;
    return {
      report: fallback,
      note: `${note}; the text of the review is the report`,
    };
  }
}
