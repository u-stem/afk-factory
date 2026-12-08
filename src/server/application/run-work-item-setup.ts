import {
  draftFixPrompt,
  draftIssueText,
  draftTask,
} from "@/server/application/config-draft-prompts";
import { runApprovedConfig } from "@/server/application/config-verification";
import type { PrText } from "@/server/application/ports/pr-text";
import type { ReadOnlyOutcome } from "@/server/application/run-read-only";
import {
  type PublishContext,
  RunFailure,
  RunPaused,
  setPhase,
  type SetupContext,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import { publish } from "@/server/application/run-work-item-publish";
import {
  committedShas,
  type Verified,
} from "@/server/application/run-work-item-verify";
import {
  CLAUDE_MD_PATH,
  existingInstructionPath,
} from "@/server/domain/claude-md";
import {
  type ApprovedConfig,
  CONFIG_PATH,
  type ConfigDraft,
  finishDraft,
  isWithoutChecks,
} from "@/server/domain/config-draft";
import {
  preparationPrBody,
  preparationPrTitle,
} from "@/server/domain/preparation-pr";
import {
  noticePaths,
  type VerificationRecord,
  watchedChanges,
} from "@/server/domain/preparation-verification";
import type { FailureKind } from "@/server/domain/run";
import {
  approvalOf,
  type ClaudeMdPlan,
  configFileContent,
  decideClaudeMd,
  type SetupApproval,
  setupCommitMessage,
  type SetupNotice,
} from "@/server/domain/setup-run";

// 読むだけの実行の失敗を、実行の失敗の種類にする。
// 作業のフォルダに書き込まれた(道具の一覧の取り違え)ことは、エージェントの異常として扱う。読むだけの場所を作れなかったことは、準備の失敗として扱う。
const DRAFT_FAILURE_KINDS = {
  timed_out: "time_exceeded",
  budget_exceeded: "budget_exceeded",
  agent_error: "agent_error",
  extension_mismatch: "extension_mismatch",
  worktree_changed: "agent_error",
  worktree_unavailable: "setup_failed",
} as const satisfies Record<
  Extract<ReadOnlyOutcome, { readonly kind: "failed" }>["reason"],
  FailureKind
>;

/**
 * 初期設定の実行を、案作りから PR の作成まで進める。
 *
 * 準備を終えた後の流れである。準備は `run-work-item.ts` が行い、設定のファイルは読まず、`setup` は流さない。
 * 実行の記録から、どこまで進んだかを決める。種別は、初期設定の内と外を行き来できないので、再開しても同じ流れになる。
 * - 案がなければ、案を作り(`draftConfig`)、案と版を書いて、承認を待つ一時停止にする
 * - 案があり、今の版の承認がなければ、何もせずに、同じ一時停止に戻す。「再開」は CLI と MCP の入口にもあり、一時停止の理由を見ないため、流れ自身が承認を確かめる
 * - 今の版の承認があれば、承認した設定を確かめ(`verifyApproved`)、通常の PR の手順(`publish`)に渡す
 * 承認を待つ一時停止は、案がないときも、ここで投げる(`RunPaused`)。書くのは `run-work-item.ts` の `settle` である。
 *
 * @param context 準備を終えた初期設定の実行。
 */
export async function runSetup(context: SetupContext): Promise<void> {
  const { run } = context;
  if (run.setupDraft === null) {
    const draft = await draftConfig(context);
    throw new RunPaused("draft_approval", null, {
      phase: "drafting",
      setupDraft: draft,
      setupVersion: run.setupVersion + 1,
      setupApproval: null,
      setupNotice: null,
      setupVerification: null,
    });
  }
  const approval = approvalOf(run);
  // 承認を待つ一時停止は、版を上げない。案も知らせも変わらず、画面が開いている承認のダイアログを、古くしないため。
  if (approval === null) throw new RunPaused("draft_approval", null);
  const verified = await verifyApproved(context, run.setupDraft, approval);
  const { claudeMd } = verified.verification;
  const text: PrText = {
    title: preparationPrTitle(claudeMd),
    body: preparationPrBody({
      draft: run.setupDraft,
      approval: approval.config,
      verification: verified.verification,
    }),
  };
  await publish(
    publishContext(context, approval.config),
    verified.verified,
    async () => text,
  );
}

// PR を作る手順に渡す値。設定は、承認した設定である。拡張は渡さない。
function publishContext(
  context: SetupContext,
  config: ApprovedConfig,
): PublishContext {
  return {
    deps: context.deps,
    run: context.run,
    stop: context.stop,
    sha: context.sha,
    defaultBranch: context.defaultBranch,
    worktree: context.worktree,
    config: { checks: config.checks, protectedPaths: config.protectedPaths },
    record: [],
  };
}

/**
 * 着手のコミットのリポジトリを、読むだけの実行で読ませ、設定の案を作らせる。
 *
 * 人が説明に書いた頼みは、信頼しない文として区切って渡す。エージェントの道具は `Read` だけで、ファイルを書いてコミットするのはファクトリーである。
 * 形に合わなければ、同じセッションで1回だけ直させる(読むだけの実行の `review`)。
 * 時間と金額は、読むだけの実行の上限(設定の「読むだけの実行」)で止める。1回の実行の上限(`timeLimitMinutes`、`budgetUsd`)は、始める前に残りがあるかを見るだけにする。
 * 案作りは、実装のエージェントより短い読むだけの仕事で、その上限が、人に承認を求める前に費用を使い切らせないためである。
 * 使った時間と金額は、実行に足す。続く検証のコマンドが、実行の上限の残りだけを使うため。
 * 利用の上限に達したら一時停止にする(`UsageLimitReached`)。形に合わない案、検証が1つも残らない案、設定のファイルが既にあることは、失敗にする。
 *
 * @param context 準備を終えた初期設定の実行。
 * @returns 仕上げた案。
 */
async function draftConfig(context: SetupContext): Promise<ConfigDraft> {
  const { deps, run, item, stop, usage } = context;
  setPhase(context, "drafting");
  // 上限を使い切った実行(再開の前に、上限を超えて動いていた)は、案を作らせない。
  usage.timeLeft();
  usage.budgetLeft();
  const outcome = await deps.runReadOnly({
    repository: run.repository,
    baseSha: context.sha,
    task: draftTask(null, () => deps.ids.generate(), {
      title: item.title,
      description: item.description,
    }),
    jsonSchema: deps.draftFormat.jsonSchema,
    signal: stop.signal,
    review: (output) => {
      const read = deps.draftFormat.parse(output);
      return read.ok ? null : draftFixPrompt(read.issues);
    },
  });
  // 終わる間際に止めたときも、使った分を数えてから抜ける。
  usage.addReadOnly(outcome);
  if (outcome.rateLimit !== null)
    deps.status.recordRateLimit(outcome.rateLimit);
  stop.check();
  switch (outcome.kind) {
    case "aborted":
      // 止める合図が出ていなければ、読むだけの実行が止まる理由はない。
      throw new RunFailure("agent_error", "the read-only run was aborted");
    case "usage_limited":
      throw new UsageLimitReached(outcome.resetsAt);
    case "failed":
      throw new RunFailure(DRAFT_FAILURE_KINDS[outcome.reason], outcome.detail);
    case "completed":
      return finishedDraft(context, outcome.output);
  }
}

// エージェントが返した値を、形を確かめて、人に見せる案に仕上げる。
async function finishedDraft(
  context: SetupContext,
  output: unknown,
): Promise<ConfigDraft> {
  const { deps, run, stop } = context;
  const read = deps.draftFormat.parse(output);
  if (!read.ok) {
    throw new RunFailure(
      "invalid_draft",
      read.issues.map((issue) => draftIssueText(issue, "(root)")).join("; "),
    );
  }
  const paths = await deps.git.listPaths(run.repository, context.sha);
  stop.check();
  // 着手の前に調べてあるので、あるのは、読み出しの失敗で「ない」と取り違えたときか、その後に足されたとき。ある設定の案を人に見せない。
  if (paths.includes(CONFIG_PATH)) {
    throw new RunFailure(
      "config_exists",
      `${CONFIG_PATH} is already in the commit the run started from`,
    );
  }
  const draft = finishDraft(read.draft, new Set(paths), null, run.repository);
  // 承認しても使えない案を、人に見せない。シェルの記号で外したコマンドがあれば、人が承認で手で足せるので、見せる。
  if (isWithoutChecks(draft)) {
    throw new RunFailure("no_checks", "no checks were left in the draft");
  }
  return draft;
}

// 検証を通ったコミットと、検証で流したコマンドの結果。
type VerifiedSetup = {
  readonly verified: Verified;
  readonly verification: VerificationRecord;
};

/**
 * 承認した設定を、PR にできる形に確かめる。
 *
 * PR の途中で止まった実行は、検証を通ったコミットが worktree にあれば、流し直さずに使う(コミットを作り直すと、すでにある PR の先頭と食い違うため)。
 * ほかは、承認の後に、複製を最新にして、確かめてから worktree を作り直す。前の確かめで残った書き込みを、引き継がないため。
 * - 取り込んだ先頭に設定のファイルがあれば、失敗にする。この項目は、成功できない
 * - 着手のコミットから先頭までに、変わっていたとみなすパス(`watchedChanges`)が変わっていれば、承認を待つ一時停止へ戻す。案が古い前提で通りうるため
 * - 承認した設定を書き、`setup` と `checks` を、実行の上限の中で流す(`runApprovedConfig`)。落ちたか、変更が残れば、承認を待つ一時停止へ戻す
 * 通れば、設定のファイルと、足すなら `CLAUDE.md` だけを足すコミットを、ファクトリーが作る(`commitConfig`)。実行のブランチを、そのコミットまで進める。
 * 人のコミットとして数えられないよう、コミットに末尾の行を付ける(`setupCommitMessage`)。
 * 承認を待つ一時停止へ戻すときは、版を1つ上げ、知らせを書く。前の承認は効かなくなる。承認した設定は残し、ダイアログが前の中身から開けるようにする。
 *
 * @param context 準備を終えた初期設定の実行。
 * @param draft 案作りの案。出どころのパスを、変わっていたとみなすパスに使う。
 * @param approval 今の版の承認。
 */
async function verifyApproved(
  context: SetupContext,
  draft: ConfigDraft,
  approval: SetupApproval,
): Promise<VerifiedSetup> {
  const { deps, run, stop, sha, worktree, usage } = context;
  setPhase(context, "verifying");
  const reused = await reuseVerified(context);
  if (reused !== undefined) return reused;
  const synced = await deps.git.sync(run.repository);
  stop.check();
  if (!synced.ok) throw new RunFailure("setup_failed", synced.detail);
  if (
    (await deps.git.readFile(run.repository, synced.sha, CONFIG_PATH)) !==
    undefined
  ) {
    throw new RunFailure(
      "config_exists",
      `${CONFIG_PATH} was added to the default branch after the run started`,
    );
  }
  const sources = [...draft.setup, ...draft.checks].flatMap((command) =>
    command.source === null ? [] : [command.source.path],
  );
  const diff = await deps.git.treeDiff(run.repository, sha, synced.sha);
  stop.check();
  const changed = watchedChanges(
    diff.map((entry) => entry.path),
    sources,
  );
  if (changed.length > 0) {
    throw returnToApproval(context, {
      kind: "changed",
      ...noticePaths(changed),
    });
  }
  const plan = await planClaudeMd(context, approval, draft, synced.sha);
  await freshWorktree(context);
  const ran = await runApprovedConfig(deps, {
    worktree,
    config: approval.config,
    plan,
    stop,
    // 実行の上限(時間)の中で流す。使い切ったときは、数えた側が `time_exceeded` で実行を失敗にする。
    runStep: (step) => usage.runCommand(step.run),
    canRerun: () => true,
  });
  if (ran.kind === "returned") throw returnToApproval(context, ran.notice);
  // 書いたファイルは、ファクトリーが作るコミットが足す。ここで消さないと、ブランチを進めるときに、同じパスのファイルとぶつかる。
  await removeWritten(context, ran.claudeMd !== null);
  const committed = await deps.git.commitConfig(
    run.repository,
    sha,
    configFileContent(approval.config),
    setupCommitMessage(ran.verification.claudeMd),
    ran.claudeMd ?? undefined,
  );
  stop.check();
  if (!committed.ok) {
    throw new RunFailure(
      "publish_failed",
      `could not create the commit: ${committed.reason}`,
    );
  }
  if (!(await deps.git.fastForward(worktree, committed.sha))) {
    throw new RunFailure(
      "publish_failed",
      `could not move the branch ${run.branch} to the commit ${committed.sha}`,
    );
  }
  stop.check();
  // 戻った知らせは、通った実行に残さない。残すと、終わった実行が「戻った」と言い続けるため。
  deps.runs.update(run.id, {
    setupVerification: ran.verification,
    setupNotice: null,
  });
  return {
    verified: {
      fixCount: 0,
      commits: await committedShas(context),
      head: committed.sha,
    },
    verification: ran.verification,
  };
}

// 承認を待つ一時停止へ戻す。版を1つ上げ、戻った理由を書く。段階は案作りに戻す。
function returnToApproval(
  context: SetupContext,
  notice: SetupNotice,
): RunPaused {
  return new RunPaused("draft_approval", null, {
    phase: "drafting",
    setupVersion: context.run.setupVersion + 1,
    setupNotice: notice,
    setupVerification: null,
  });
}

// PR の段階で止まった実行が、検証を通ったコミットをブランチに持っていれば、それを使う。
// 検証の結果は、実行に書いてある。worktree がないか、ブランチが着手のコミットのままなら、使えない。
async function reuseVerified(
  context: SetupContext,
): Promise<VerifiedSetup | undefined> {
  const { deps, run, stop, sha, worktree } = context;
  if (run.phase !== "publishing" || run.setupVerification === null) {
    return undefined;
  }
  const exists = await deps.git.hasWorktree(worktree);
  stop.check();
  if (!exists) return undefined;
  const head = await deps.git.branchHead(worktree, run.branch);
  stop.check();
  if (head === undefined || head === sha) return undefined;
  return {
    verified: { fixCount: 0, commits: await committedShas(context), head },
    verification: run.setupVerification,
  };
}

// `CLAUDE.md` をどうするかを決める。足す案がなければ、git を読まない。
// 着手のコミットと取り込んだ先頭の、どちらかに人が書いた指示のファイルがあれば、足さない。
// 先頭に足されていれば、マージの後に、`AGENTS.md` が読まれなくなるため。着手のコミットにあれば、そのコミットの上にコミットを作れないため。
async function planClaudeMd(
  context: SetupContext,
  approval: SetupApproval,
  draft: ConfigDraft,
  headSha: string,
): Promise<ClaudeMdPlan> {
  const { deps, run, stop } = context;
  const text = approval.claudeMd ? draft.claudeMd : null;
  if (text === null) return decideClaudeMd(null, null);
  const started = await deps.git.listPaths(run.repository, context.sha);
  const head = await deps.git.listPaths(run.repository, headSha);
  stop.check();
  return decideClaudeMd(
    text,
    existingInstructionPath(started) ?? existingInstructionPath(head),
  );
}

// worktree を、着手のコミットのブランチから作り直す。前の確かめが、書き込みや生成物を残しているかもしれないため。
async function freshWorktree(context: SetupContext): Promise<void> {
  const { deps, run, stop, sha, worktree } = context;
  await deps.git.removeWorktree(run.repository, worktree, run.branch);
  stop.check();
  if (
    !(await deps.git.createWorktree(run.repository, worktree, run.branch, sha))
  ) {
    throw new RunFailure(
      "setup_failed",
      `could not create a worktree for the branch ${run.branch}`,
    );
  }
  context.workspace.current = { worktree, sha };
  stop.check();
}

// 確かめで書いたファイルを、worktree から消す。
async function removeWritten(
  context: SetupContext,
  claudeMd: boolean,
): Promise<void> {
  const { deps, worktree } = context;
  for (const path of claudeMd ? [CONFIG_PATH, CLAUDE_MD_PATH] : [CONFIG_PATH]) {
    if (!(await deps.git.removeWorktreeFile(worktree, path))) {
      throw new RunFailure(
        "publish_failed",
        `could not remove ${path} from the worktree before the commit`,
      );
    }
  }
}
