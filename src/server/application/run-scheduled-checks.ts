import type { CheckRepository } from "@/server/application/check-repository";
import type { FactoryHold } from "@/server/application/factory-hold";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LocalCalendar } from "@/server/application/ports/local-calendar";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunFolders } from "@/server/application/ports/run-folders";
import type {
  ActiveScheduledCheck,
  ScheduledCheckResult,
  ScheduledCheckRoundStore,
} from "@/server/application/ports/scheduled-check-round-store";
import type { ScheduledCommandRunner } from "@/server/application/ports/scheduled-command-runner";
import type { SleepWatch } from "@/server/application/ports/sleep-watch";
import { syncConfig } from "@/server/application/refresh-config";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import { workTreePath } from "@/server/application/run-paths";
import {
  createLastRegistrations,
  registrationsOf,
} from "@/server/application/scheduled-check-registrations";
import { nextDueAt } from "@/server/application/scheduled-check-time";
import type { StartBlocks } from "@/server/application/start-blocks";
import {
  matchRegistration,
  type ScheduledCheckSetting,
} from "@/server/domain/scheduled-check";
import {
  afterInterruption,
  isScheduledCheckDue,
  SCHEDULED_CHECK_TIMEOUTS_MS,
  type ScheduledCheckBlock,
} from "@/server/domain/scheduled-check-round";

type Deps = {
  readonly products: Pick<ProductRepository, "listRepositoryChecks">;
  readonly rounds: Pick<
    ScheduledCheckRoundStore,
    | "listActive"
    | "listAttempts"
    | "begin"
    | "findAttemptSetting"
    | "settle"
    | "release"
    | "setBlock"
  >;
  readonly checkRepository: CheckRepository;
  readonly configs: Pick<
    RepositoryConfigs,
    "beginRound" | "last" | "syncFailed"
  >;
  readonly blocks: Pick<StartBlocks, "clearConfig">;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  readonly git: Pick<GitWorkspace, "createWorktree" | "removeWorktree">;
  readonly folders: Pick<RunFolders, "remove">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。mise の信頼の範囲に入るよう、実行と同じ場所を使う。 */
  readonly dirs: { readonly runs: string };
  readonly commands: ScheduledCommandRunner;
  readonly sleepWatch: SleepWatch;
  readonly hold: Pick<FactoryHold, "active">;
  readonly calendar: LocalCalendar;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** 結果の語と、登録の ID だけを渡す。名前、コマンド、出力は渡さない。 */
  readonly log: (message: string) => void;
  /** 例外の文は、リポジトリが書いた文を含みうるので、名前だけを残すものを渡す。 */
  readonly onError: (error: unknown) => void;
};

/** 流そうとした結果。`skipped` は、流してはいけないと分かって、流さずに終えたこと。 */
type AttemptOutcome = "passed" | "failed" | "skipped";

/** 動いている1回。 */
type Attempt = {
  readonly id: string;
  readonly check: ActiveScheduledCheck;
  readonly signal: AbortSignal;
};

function branchOf(attemptId: string): string {
  return `afk-check/${attemptId}`;
}

// 登録と認めたコマンドを比べた答えから、人が動くまで流せない理由を決める。
// 読めなかったときは undefined を返す。前に決めた理由を、確かめずに変えないため。
function blockOf(
  state: ReturnType<typeof matchRegistration>,
): ScheduledCheckBlock | null | undefined {
  switch (state) {
    case "command_changed":
    case "config_invalid":
      return state;
    // 消えた登録は、画面の行だけで伝える。
    case "ready":
    case "not_in_config":
      return null;
    case "config_unread":
    case "config_unreadable":
      return undefined;
  }
}

/**
 * 時刻の来た定期の確認を、1つずつ流すユースケースを作る。
 *
 * 1回は、次の順に進む。どこで失敗しても、次の予定は、始めたときに先へ進めてある。
 *
 * 1. リポジトリを GitHub の ID で確かめ、今の名前で既定のブランチを取り込む
 * 2. 設定のファイルのコマンドが、人の認めたものと同じかを確かめる。違えば流さない
 * 3. 取り込んだコミットから、新しい作業のフォルダを作り、`setup`、コマンドの順に流す
 * 4. 結果を書き、作業のフォルダとブランチを消す
 *
 * 前のプロセスが途中で終わった回は、始めに片付けて、途切れたとする。
 * 止める合図の後は、何も書かず、何も消さない。接続が閉じているため。残りは、次の起動の回が片付ける。
 * 更新の準備で止めている間は、次の確認を始めない。
 *
 * @param deps 流し方と流した様子の保存先、リポジトリの確かめ、設定のファイル、git と錠、コマンド、暦と時刻、スリープの見張り、記録先。
 * @returns 止める合図を受け取り、1回分を流す関数。重ねて呼ばないこと。
 */
export function createRunScheduledChecks(
  deps: Deps,
): (signal: AbortSignal) => Promise<void> {
  const { rounds, clock } = deps;
  const lastRegistrations = createLastRegistrations(deps);

  // ほかの用事でファイルが読まれていれば、予定の時刻を待たずに、流せないことに気づく。
  function noticeChangedFiles(): void {
    for (const check of rounds.listActive()) {
      const read = lastRegistrations(check.productId)({
        id: check.repositoryId,
        fullName: check.repository,
      });
      const block = blockOf(
        matchRegistration(read, {
          name: check.name,
          command: check.approvedCommand,
        }),
      );
      if (block !== undefined) rounds.setBlock(check.id, block, clock.now());
    }
  }

  function interrupted(interruptions: number): ScheduledCheckResult {
    const now = clock.now();
    return {
      outcome: "interrupted",
      finishedAt: now,
      ...afterInterruption(interruptions, now),
    };
  }

  function finished(outcome: "passed" | "failed"): ScheduledCheckResult {
    return {
      outcome,
      finishedAt: clock.now(),
      retryAt: null,
      interruptions: 0,
    };
  }

  // 作業のフォルダとブランチを消す。消せなければ、回の ID を残し、次の回にまた消す。
  // 消し終えるまで、フォルダを増やし続けないよう、この確認は流れない。片付けは確認の結果ではないので、書いた結果と流し直しの予定は変えない。
  // フォルダを作る途中で git が止められると、git のロックが残る。回が終わっているので、ロックがあっても消す。
  async function cleanUp(
    attemptId: string,
    repository: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      await deps.gitTurn(async () => {
        if (signal.aborted) return;
        await deps.git.removeWorktree(
          repository,
          workTreePath(deps.dirs, attemptId),
          branchOf(attemptId),
          { evenIfLocked: true },
        );
        await deps.folders.remove(attemptId);
      });
      if (!signal.aborted) rounds.release(attemptId);
    } catch (error) {
      if (!signal.aborted) deps.onError(error);
    }
  }

  async function cleanUpLeftovers(signal: AbortSignal): Promise<void> {
    for (const attempt of rounds.listAttempts()) {
      if (signal.aborted) return;
      if (attempt.running) {
        rounds.settle(attempt.id, interrupted(attempt.interruptions));
      }
      await cleanUp(attempt.id, attempt.repository, signal);
    }
  }

  // `setup` を、合わせて1つの上限の中で流す。gh のログインは渡さない。
  async function runSetup(
    { signal }: Attempt,
    worktree: string,
    setup: readonly string[],
  ): Promise<boolean> {
    const deadline = clock.now().getTime() + SCHEDULED_CHECK_TIMEOUTS_MS.setup;
    for (const command of setup) {
      const timeoutMs = deadline - clock.now().getTime();
      if (timeoutMs <= 0 || signal.aborted) return false;
      const result = await deps.commands.run(worktree, command, {
        timeoutMs,
        signal,
        passGhLogin: false,
      });
      if (result.kind !== "exited" || result.exitCode !== 0) return false;
    }
    return !signal.aborted;
  }

  async function runCommand(
    { id, signal }: Attempt,
    worktree: string,
    approved: ScheduledCheckSetting,
  ): Promise<AttemptOutcome> {
    // `setup` の間に、切にしたか、消したか、別のコマンドを認めていれば、流さない。gh のログインを渡すかも、今の決めを使う。
    const setting = rounds.findAttemptSetting(id);
    if (setting?.approvedCommand !== approved.approvedCommand) return "skipped";
    const result = await deps.commands.run(worktree, setting.approvedCommand, {
      timeoutMs: SCHEDULED_CHECK_TIMEOUTS_MS.command,
      signal,
      passGhLogin: setting.passGhLogin,
    });
    return result.kind === "exited" && result.exitCode === 0
      ? "passed"
      : "failed";
  }

  // 使ってよいと確かめたリポジトリ(`repository`)で、1回を流す。
  async function runIn(
    attempt: Attempt,
    repository: string,
  ): Promise<AttemptOutcome> {
    const { id, check, signal } = attempt;
    const synced = await syncConfig(deps, repository);
    if (signal.aborted || synced.kind !== "checked") return "failed";
    // 確かめる間に、人が切にしたか、設定を消したことがある。
    const setting = rounds.findAttemptSetting(id);
    if (setting === undefined) return "skipped";
    const state = matchRegistration(registrationsOf(synced.read), {
      name: setting.name,
      command: setting.approvedCommand,
    });
    const block = blockOf(state);
    if (block === undefined) return "failed";
    rounds.setBlock(check.id, block, clock.now());
    if (state !== "ready" || synced.read.kind !== "present") return "skipped";
    const worktree = workTreePath(deps.dirs, id);
    const created = await deps.gitTurn(
      async () =>
        !signal.aborted &&
        (await deps.git.createWorktree(
          repository,
          worktree,
          branchOf(id),
          synced.sha,
        )),
    );
    if (!created) return "failed";
    if (!(await runSetup(attempt, worktree, synced.read.config.setup))) {
      return "failed";
    }
    return runCommand(attempt, worktree, setting);
  }

  async function runAttempt(attempt: Attempt): Promise<void> {
    const { id, check, signal } = attempt;
    const sleep = deps.sleepWatch.start();
    let { repository } = check;
    let outcome: AttemptOutcome = "failed";
    let slept = false;
    try {
      const checked = await deps.checkRepository(
        check.productId,
        check.repository,
        { reuse: false },
      );
      if (checked.kind === "allowed" && !signal.aborted) {
        repository = checked.fullName;
        outcome = await runIn(attempt, repository);
      }
    } catch (error) {
      if (!signal.aborted) deps.onError(error);
    } finally {
      slept = sleep.slept();
      sleep.stop();
    }
    if (signal.aborted) return;
    const result = resultOf(outcome, slept, check.interruptions);
    rounds.settle(id, result);
    deps.log(
      `Scheduled check ${check.id} finished: ${result?.outcome ?? "skipped"}`,
    );
    await cleanUp(id, repository, signal);
  }

  // 寝た回は、成功だけを受ける。失敗は、寝たせいかもしれないので、途切れたとする。
  function resultOf(
    outcome: AttemptOutcome,
    slept: boolean,
    interruptions: number,
  ): ScheduledCheckResult | null {
    if (outcome === "skipped") return null;
    return outcome === "failed" && slept
      ? interrupted(interruptions)
      : finished(outcome);
  }

  function listDue(): readonly ActiveScheduledCheck[] {
    const now = clock.now();
    return rounds
      .listActive()
      .filter(
        (check) => check.attemptId === null && isScheduledCheckDue(check, now),
      );
  }

  return async (signal) => {
    if (signal.aborted) return;
    noticeChangedFiles();
    await cleanUpLeftovers(signal);
    if (signal.aborted) return;
    for (const { id: checkId } of listDue()) {
      if (signal.aborted || deps.hold.active()) return;
      // 前の確認を待つ間に、人が流し方を変えたか、リポジトリの名前が変わったことがあるので、始める直前の行を使う。
      const check = listDue().find((candidate) => candidate.id === checkId);
      if (check === undefined) continue;
      const id = deps.ids.generate();
      rounds.begin(check.id, {
        id,
        at: clock.now(),
        nextDueAt: nextDueAt(deps, check.schedule),
      });
      await runAttempt({ id, check, signal });
    }
  };
}
