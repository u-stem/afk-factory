import type { Run } from "@/server/application/ports/run-repository";
import type { RunStop } from "@/server/application/run-control";
import { createAgentSession } from "@/server/application/run-work-item-agent";
import {
  outputTail,
  type RunContext,
  RunFailure,
  type RunWorkItemDeps,
  setPhase,
} from "@/server/application/run-work-item-context";
import { implementPrompt } from "@/server/application/run-work-item-prompts";
import { publish } from "@/server/application/run-work-item-publish";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import { verifyWithFixes } from "@/server/application/run-work-item-verify";
import { mergeExtensions } from "@/server/domain/extension";
import type { WorkItem } from "@/server/domain/work-item";

export type RunWorkItem = (runId: string) => Promise<void>;

const CONFIG_PATH = ".afk-factory/config.json";

// 失敗で worktree を消す前に、作業を残すための worktree。作ったときだけ持つ。
type Workspace = { worktree: string; sha: string } | null;

/**
 * 着手した実行を、準備から PR の作成まで進めるユースケースを作る。
 *
 * 段階を順に実行に書く。準備、拡張、実装、検証と直し、PR の本文、push と PR の順に進める。
 * どの手順で失敗しても、差分を patch に残して worktree を消し、実行と作業項目を失敗にする。
 * 予期しない例外も `agent_error` の失敗にする。流れが止まったまま、進行中で残らないようにするため。
 * 失敗は例外にせず、実行に書く。例外を投げるのは、実行と作業項目の保存先が投げたときだけ。
 * 利用者が止めた(一時停止か中止の)流れは、何も書かずに抜ける。止めた側が、状態を書いてある。
 * 失敗を書き始めた後と、push を始めた後は、止められない。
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
        throw new RunFailure("agent_error", "the work item is not running");
      }
      await execute(deps, run, item, workspace, stop);
    } catch (error) {
      // 止めた側(一時停止と中止)が、実行と作業項目の状態を書いてある。worktree は、再開できるよう残す。
      if (stop.signal.aborted) return;
      // 失敗を書き終えるまで、一時停止と中止を受けない。片付けの途中で止められると、実行は失敗、作業項目は一時停止か中止のまま残るため。
      // 合図を確かめた直後で、間に await がないので、ここでは投げない。
      stop.enterCritical();
      await fail(
        deps,
        run,
        workspace.current,
        error instanceof RunFailure
          ? error
          : new RunFailure("agent_error", String(error)),
      );
    } finally {
      stop.end();
    }
  };
}

async function execute(
  deps: RunWorkItemDeps,
  run: Run,
  item: WorkItem,
  workspace: { current: Workspace },
  stop: RunStop,
): Promise<void> {
  const settings = deps.settings.get();
  const runDir = `${deps.dirs.runs}/${run.id}`;
  setPhase({ deps, run }, "preparing");
  const synced = await deps.git.sync(run.repository);
  stop.check();
  if (!synced.ok) throw new RunFailure("setup_failed", synced.detail);
  const { sha } = synced;
  deps.runs.update(run.id, { startSha: sha });
  // 着手の前に調べてあるので、ここで読めないのは、その後に既定のブランチが変わったとき。
  const config = deps.parseRepoConfig(
    await deps.git.readFile(run.repository, sha, CONFIG_PATH),
  );
  stop.check();
  if (config === undefined) {
    throw new RunFailure("setup_failed", `could not read ${CONFIG_PATH}`);
  }
  const worktree = `${runDir}/worktree`;
  if (
    !(await deps.git.createWorktree(run.repository, worktree, run.branch, sha))
  ) {
    throw new RunFailure(
      "setup_failed",
      `could not create a worktree for the branch ${run.branch}`,
    );
  }
  workspace.current = { worktree, sha };
  stop.check();
  const usage = createRunUsage(deps, { run, settings, worktree, stop });
  for (const command of config.setup) {
    const result = await usage.runCommand(command);
    if (!result.ok) {
      throw new RunFailure(
        "setup_failed",
        `setup command ${command} failed:\n${outputTail(result.output)}`,
      );
    }
  }

  const merged = mergeExtensions([
    deps.factoryStage,
    await deps.readRepositoryStage(deps.git, run.repository, sha),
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
    sha,
  });
  stop.check();
  deps.runs.update(run.id, {
    extensions: JSON.stringify(extensions.record),
  });

  const context: RunContext = {
    deps,
    run,
    item,
    sha,
    defaultBranch: synced.defaultBranch,
    worktree,
    config,
    record: extensions.record,
    usage,
    session: createAgentSession(deps, {
      usage,
      cwd: worktree,
      extensions,
      logFile: `${runDir}/agent.jsonl`,
      stop,
    }),
    stop,
  };
  setPhase(context, "implementing");
  await context.session.work(implementPrompt(item, () => deps.ids.generate()));
  await publish(context, await verifyWithFixes(context));
}

// 後始末に失敗しても、実行と作業項目は失敗にする。進行中のまま残さないため。
// patch を書けなければ、作業を失わないよう worktree を残す。
async function fail(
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
        workspace.sha,
        `${deps.dirs.runs}/${run.id}/changes.patch`,
      );
      await deps.git.removeWorktree(
        run.repository,
        workspace.worktree,
        run.branch,
      );
    } catch (error) {
      detail += `\n\ncleanup failed: ${String(error)}`;
    }
  }
  const finishedAt = deps.clock.now();
  deps.runs.update(run.id, {
    result: "failed",
    failureKind: failure.kind,
    failureDetail: detail,
    // 検証が通らなかった失敗だけが、検証の名前を持つ。直しの途中で書いた名前を残さない。
    ...(failure.kind === "checks_failed" ? {} : { failedCheck: null }),
    finishedAt,
  });
  deps.workItems.setStatus(run.workItemId, "running", "failed", {
    at: finishedAt,
    actor: "factory",
    reason: failure.kind,
    runId: run.id,
  });
}
