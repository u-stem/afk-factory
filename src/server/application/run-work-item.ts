import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { RunStop } from "@/server/application/run-control";
import { createAgentSession } from "@/server/application/run-work-item-agent";
import {
  outputTail,
  type RunContext,
  RunFailure,
  RunPaused,
  type RunUsage,
  type RunWorkItemDeps,
  setPhase,
  type SetupContext,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  CONTINUE_PROMPT,
  implementPrompt,
} from "@/server/application/run-work-item-prompts";
import {
  publish,
  writePrText,
} from "@/server/application/run-work-item-publish";
import { runSetup } from "@/server/application/run-work-item-setup";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import { verifyWithFixes } from "@/server/application/run-work-item-verify";
import { CONFIG_PATH } from "@/server/domain/config-draft";
import { mergeExtensions } from "@/server/domain/extension";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { finishedPreparing } from "@/server/domain/run";
import { isSetupKind, type WorkItem } from "@/server/domain/work-item";

export type RunWorkItem = (runId: string) => Promise<void>;

const NOT_RUNNING_DETAIL = "the work item is not running";

// 失敗で worktree を消す前に、作業を残すための worktree。作ったか、引き継いだときだけ持つ。
type Workspace = { worktree: string; sha: string } | null;

// 1回の流れで決まる値。手順ごとの関数が受け取る。
type Flow = {
  readonly deps: RunWorkItemDeps;
  readonly run: Run;
  readonly item: WorkItem;
  readonly stop: RunStop;
  /** 流れを始めた時の設定。再開したときは、再開した時の設定。 */
  readonly settings: FactorySettings;
  readonly workspace: { current: Workspace };
};

// 準備で決まり、セッションを開くのに使う値。
type Prepared = {
  readonly sha: string;
  /** `default_branch` を足す前に準備した実行を再開したときは null。 */
  readonly defaultBranch: string | null;
  readonly worktree: string;
  readonly config: RepoConfig;
  readonly usage: RunUsage;
};

// 準備を終えた実行。流れを種別で分ける。初期設定は、設定のファイルを読まず、エージェントのセッションも開かない。
// 種別は、初期設定の内と外を行き来できないので(`crossesSetupBoundary`)、再開のたびに読み直しても、同じ流れになる。
type Started =
  | { readonly kind: "work"; readonly context: RunContext }
  | { readonly kind: "setup"; readonly context: SetupContext };

/**
 * 着手した実行を、準備から PR の作成まで進めるユースケースを作る。
 *
 * 段階を順に実行に書く。準備、拡張、実装、検証と直し、PR の本文、push と PR の順に進める。
 * 初期設定の項目は、別の流れで進む。準備(設定のファイルは読まず、`setup` は流さない)、案作り、承認の一時停止、検証、PR の順である(`run-work-item-setup.ts`)。
 * 一時停止から再開した実行は、止まった段階から続ける。準備を終えた実行は、worktree と着手のコミットを引き継ぎ、setup を流し直さない。
 * 再開は、エージェントを起こす前にネットワークに出ない。PR の向き先は、準備のときに実行に書いてある。
 * ただし、初期設定の実行の、承認の後の検証は、複製を最新にするために出る。エージェントは、もう起こさない。
 * 時間と金額の上限は、流れを始めるたびに設定から読む。再開の前に上限を変えれば、再開した流れに効く。
 * どの手順で失敗しても、差分を patch に残して worktree を消し、実行と作業項目を失敗にする。
 * patch を書けた後に worktree を消せなければ、片付けの予定に残す。
 * 予期しない例外も `agent_error` の失敗にする。流れが止まったまま、進行中で残らないようにするため。
 * 失敗は例外にせず、実行に書く。例外を投げるのは、実行と作業項目の保存先が投げたときだけ。
 * 利用者が止めた(一時停止か中止の)流れは、何も書かずに抜ける。止めた側が、状態を書いてある。
 * 利用の上限に達したら、失敗にせず一時停止にし、知らされた解除の時刻を残す。
 * push の直前の確かめで止めたときも、失敗にせず一時停止にする(`publish`)。
 * 失敗か利用の上限の一時停止を書き始めた後と、push を始めた後は、止められない。
 *
 * @param deps ports と、`main.ts` が渡す infrastructure の値。
 * @returns 実行の ID を受け取り、終わるまで進める関数。実行が進行中でなければ、何もしない。
 *   作業項目が進行中でないか、消してあれば、実行を `agent_error` の失敗にする。
 */
export function createRunWorkItem(deps: RunWorkItemDeps): RunWorkItem {
  return async (runId) => {
    const run = deps.runs.findById(runId);
    if (run?.result !== "running") return;
    const stop = deps.control.begin(run.id);
    const workspace: { current: Workspace } = { current: null };
    try {
      const item = deps.workItems.findById(run.workItemId);
      if (item?.status !== "running") {
        throw new RunFailure("agent_error", NOT_RUNNING_DETAIL);
      }
      const flow: Flow = {
        deps,
        run,
        item,
        stop,
        settings: deps.settings.get(),
        workspace,
      };
      // 準備を終えた実行は、続きから進める。準備の途中で止まった実行は、準備からやり直す。
      const started = finishedPreparing(run)
        ? await reopen(flow, run.startSha)
        : await prepare(flow);
      if (started.kind === "setup") {
        await runSetup(started.context);
      } else {
        await work(started.context);
      }
    } catch (error) {
      // 止めた側(一時停止と中止)が、実行と作業項目の状態を書いてある。worktree は、再開できるよう残す。
      if (stop.signal.aborted) return;
      // 失敗を書き終えるまで、一時停止と中止を受けない。片付けの途中で止められると、実行は失敗、作業項目は一時停止か中止のまま残るため。
      // 合図を確かめた直後で、間に await がないので、ここでは投げない。
      stop.enterCritical();
      // 終わりを取った後なので、利用者の一時停止と中止は、一時停止を書き終えるまで 409 になる。
      await settle(deps, run, workspace.current, error);
    } finally {
      stop.end();
    }
  };
}

async function prepare(flow: Flow): Promise<Started> {
  const { deps, run, stop } = flow;
  // 止めた後に始まった流れ(開発中の評価し直しの後など)は、何も書かずに抜ける。
  stop.check();
  const worktree = `${deps.dirs.runs}/${run.id}/worktree`;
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
  // 向き先も書く。再開のときに、ネットワークに出ずに使うため。
  deps.runs.update(run.id, {
    startSha: sha,
    defaultBranch: synced.defaultBranch,
  });
  // 着手の前に調べてあるので、ここで読めないのは、その後に既定のブランチが変わったとき。
  // 初期設定の項目は、設定のファイルがまだない。読まず、`setup` も流さない。
  const config = isSetupKind(flow.item.kind)
    ? null
    : await readConfig(flow, sha);
  if (
    !(await deps.git.createWorktree(run.repository, worktree, run.branch, sha))
  ) {
    throw new RunFailure(
      "setup_failed",
      `could not create a worktree for the branch ${run.branch}`,
    );
  }
  flow.workspace.current = { worktree, sha };
  stop.check();
  const usage = createRunUsage(deps, {
    run,
    settings: flow.settings,
    worktree,
    stop,
  });
  if (config === null) {
    return setupStarted(flow, {
      sha,
      defaultBranch: synced.defaultBranch,
      worktree,
      usage,
    });
  }
  for (const command of config.setup) {
    const result = await usage.runCommand(command);
    if (!result.ok) {
      throw new RunFailure(
        "setup_failed",
        `setup command ${command} failed:\n${outputTail(result.output)}`,
      );
    }
  }
  return openSession(flow, {
    sha,
    defaultBranch: synced.defaultBranch,
    worktree,
    config,
    usage,
  });
}

// 初期設定の実行の、準備で決まった値。
function setupStarted(flow: Flow, prepared: Omit<Prepared, "config">): Started {
  return {
    kind: "setup",
    context: {
      deps: flow.deps,
      run: flow.run,
      item: flow.item,
      stop: flow.stop,
      settings: flow.settings,
      workspace: flow.workspace,
      ...prepared,
    },
  };
}

// 準備を終えた実行を、worktree と着手のコミットを引き継いで開き直す。setup は流し直さない。
// ネットワークには出ない。複製を最新にしないので、着手のコミットも、読む設定と拡張も変わらない。
async function reopen(flow: Flow, sha: string): Promise<Started> {
  const { deps, run, stop } = flow;
  const worktree = `${deps.dirs.runs}/${run.id}/worktree`;
  const exists = await deps.git.hasWorktree(worktree);
  // 止めた後は、フォルダがなくてもブランチを消さない。止めた後に始まった流れ(開発中の評価し直しの後など)も、ここで抜ける。
  stop.check();
  // 初期設定の実行は、フォルダがなくても続けられる。案作りは、フォルダを使わない読むだけの実行で、検証は、フォルダを作り直す。
  if (isSetupKind(flow.item.kind)) {
    if (exists) flow.workspace.current = { worktree, sha };
    return setupStarted(flow, {
      sha,
      defaultBranch: run.defaultBranch,
      worktree,
      usage: createRunUsage(deps, {
        run,
        settings: flow.settings,
        worktree,
        stop,
      }),
    });
  }
  if (!exists) {
    // 止めている間に、フォルダを消された。続きの作業はないので、残ったブランチと worktree の登録だけを消す。
    // フォルダがないので、作業を残す patch は書けない。worktree は引き継がず、失敗の後始末に渡さない。
    // 消せなくても、失敗の種類は変えない。消えた理由を利用者に伝えるため。
    let detail = `the worktree ${worktree} is gone, so the paused run cannot continue`;
    try {
      await deps.git.removeWorktree(run.repository, worktree, run.branch);
    } catch (error) {
      detail += `\n\ncleanup failed: ${String(error)}`;
      scheduleCleanup(deps, run);
    }
    throw new RunFailure("worktree_missing", detail);
  }
  flow.workspace.current = { worktree, sha };
  const config = await readConfig(flow, sha);
  const usage = createRunUsage(deps, {
    run,
    settings: flow.settings,
    worktree,
    stop,
  });
  return openSession(flow, {
    sha,
    defaultBranch: run.defaultBranch,
    worktree,
    config,
    usage,
  });
}

async function readConfig(flow: Flow, sha: string): Promise<RepoConfig> {
  const read = flow.deps.parseRepoConfig(
    await flow.deps.git.readFile(flow.run.repository, sha, CONFIG_PATH),
  );
  flow.stop.check();
  if (read.kind === "missing") {
    throw new RunFailure("setup_failed", `could not read ${CONFIG_PATH}`);
  }
  if (read.kind === "invalid") {
    throw new RunFailure("setup_failed", `${CONFIG_PATH} is malformed`);
  }
  return read.config;
}

// 拡張を組み立てて書き、セッションを開く。再開のときも書き直す。
// 止めている間に `ext/` が書き換えられていても、渡すものを着手のコミットの時点に戻すため。
async function openSession(flow: Flow, prepared: Prepared): Promise<Started> {
  const { deps, run, item, stop } = flow;
  const runDir = `${deps.dirs.runs}/${run.id}`;
  const merged = mergeExtensions([
    deps.factoryStage,
    await deps.readRepositoryStage(deps.git, run.repository, prepared.sha),
  ]);
  stop.check();
  if (!merged.ok) {
    throw new RunFailure(
      "extension_mismatch",
      `the repository uses names reserved by the factory: ${merged.errors
        .map((error) => error.name)
        .join(", ")}`,
    );
  }
  const extensions = await deps.extensions.write(runDir, merged.value, {
    git: deps.git,
    fullName: run.repository,
    sha: prepared.sha,
  });
  stop.check();
  deps.runs.update(run.id, {
    extensions: JSON.stringify(extensions.record),
  });
  return {
    kind: "work",
    context: {
      deps,
      run,
      item,
      stop,
      sha: prepared.sha,
      defaultBranch: prepared.defaultBranch,
      worktree: prepared.worktree,
      config: prepared.config,
      record: extensions.record,
      usage: prepared.usage,
      session: createAgentSession(deps, {
        usage: prepared.usage,
        cwd: prepared.worktree,
        extensions,
        logFile: `${runDir}/agent.jsonl`,
        stop,
      }),
    },
  };
}

// 止まった段階から続ける。準備からなら実装を頼み、実装か直しの途中なら、同じセッションに続きを頼む。
// セッションがまだなければ(起動の報告の前に止まったとき)、実装から頼み直す。
// 検証か PR の途中で止まったときは、エージェントを起こさずに、検証からやり直す。
async function work(context: RunContext): Promise<void> {
  const { phase } = context.run;
  if (phase === "preparing" || phase === "implementing" || phase === "fixing") {
    if (phase !== "fixing") setPhase(context, "implementing");
    await context.session.work(
      phase === "preparing" || context.usage.sessionId() === null
        ? implementPrompt(context.item, () => context.deps.ids.generate())
        : CONTINUE_PROMPT,
    );
  }
  await publish(context, await verifyWithFixes(context), () =>
    writePrText(context),
  );
}

// 流れを止めた例外を、利用の上限か CI の確かめの一時停止か、失敗として書く。
async function settle(
  deps: RunWorkItemDeps,
  run: Run,
  workspace: Workspace,
  error: unknown,
): Promise<void> {
  if (error instanceof UsageLimitReached) {
    if (pauseForUsageLimit(deps, run, error.resetsAt)) return;
    // 一時停止にできなければ、作業項目は進行中でない。始めの確かめと同じ失敗にする。
    await fail(
      deps,
      run,
      workspace,
      new RunFailure("agent_error", NOT_RUNNING_DETAIL),
    );
    return;
  }
  if (error instanceof RunPaused) {
    if (pauseForDecision(deps, run, error)) return;
    // 一時停止にできなければ、作業項目は進行中でない。利用の上限と同じく、始めの確かめと同じ失敗にする。
    await fail(
      deps,
      run,
      workspace,
      new RunFailure("agent_error", NOT_RUNNING_DETAIL),
    );
    return;
  }
  await fail(
    deps,
    run,
    workspace,
    error instanceof RunFailure
      ? error
      : new RunFailure("agent_error", String(error)),
  );
}

// 利用の上限に達した実行を、一時停止にする。worktree とセッションは残し、解除の後に続きから進める。
// 作業項目と実行は、1つのトランザクションで一時停止にする。
// 作業項目が進行中でなく、一時停止にできなければ false を返す。呼ぶ側が失敗にする。実行を進行中のまま残さないため。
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

// 人の判断を待つ実行を、一時停止にする。worktree とセッションは残す。
// push の直前の確かめで止めたときは、段階は PR のまま残す。初期設定の、設定の案の承認待ちは、案と版を一緒に書く(`RunPaused` の `changes`)。
// 自動の再開には拾わせないので、解除の時刻(`resumeAt`)は持たない。
// CI のファイルの変更で止めたときは、止めたコミットと時刻を書き、承認した記録を消す。前もって書き込まれた承認を効かせないため。
// 作業項目と実行は、1つのトランザクションで一時停止にする。一時停止にできなければ false を返す。
function pauseForDecision(
  deps: RunWorkItemDeps,
  run: Run,
  pause: RunPaused,
): boolean {
  const now = deps.clock.now();
  return deps.workItems.setStatus(run.workItemId, "running", "paused", {
    at: now,
    actor: "factory",
    reason: pause.reason,
    runId: run.id,
    run: {
      result: "paused",
      pauseReason: pause.reason,
      pausedAt: now,
      resumeAt: null,
      resumeRequestedAt: null,
      ...(pause.heldSha === null
        ? {}
        : {
            heldSha: pause.heldSha,
            heldAt: now,
            pushAllowedSha: null,
            pushAllowedAt: null,
          }),
      ...pause.changes,
    },
  });
}

// 消せなかった worktree とブランチを、次の片付けの回にまた試す。
function scheduleCleanup(deps: RunWorkItemDeps, run: Run): void {
  deps.cleanups.schedule({
    runId: run.id,
    repository: run.repository,
    branch: run.branch,
    removeRunFolder: false,
    dueAtMs: deps.clock.now().getTime(),
  });
}

// 後始末に失敗しても、実行と作業項目は失敗にする。進行中のまま残さないため。
// patch を書けなければ、作業を失わないよう worktree を残し、片付けの予定にもしない。やり直すときに消す。
async function fail(
  deps: RunWorkItemDeps,
  run: Run,
  workspace: Workspace,
  failure: RunFailure,
): Promise<void> {
  let detail = failure.message;
  if (workspace !== null) {
    let saved = false;
    try {
      await deps.git.writePatch(
        workspace.worktree,
        workspace.sha,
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
  const failed: RunChanges = {
    result: "failed",
    failureKind: failure.kind,
    failureDetail: detail,
    // 検証が通らなかった失敗だけが、検証の名前を持つ。直しの途中で書いた名前を残さない。
    ...(failure.kind === "checks_failed" ? {} : { failedCheck: null }),
    finishedAt,
  };
  // 実行と作業項目は、1つのトランザクションで失敗にする。間で止まると、実行だけが終わり、作業項目が進行中のまま残るため。
  // 作業項目が進行中でなければ(消してあるか、ほかの状態へ移った)、実行だけを失敗にする。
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
