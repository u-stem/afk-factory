import type { CheckRepository } from "@/server/application/check-repository";
import type { FactoryHold } from "@/server/application/factory-hold";
import type { OpenConfinement } from "@/server/application/open-confinement";
import type { Clock } from "@/server/application/ports/clock";
import type { Connectivity } from "@/server/application/ports/connectivity";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { LocalCalendar } from "@/server/application/ports/local-calendar";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunFolders } from "@/server/application/ports/run-folders";
import type { ScheduledCheckProblemStore } from "@/server/application/ports/scheduled-check-problem-store";
import type {
  ActiveScheduledCheck,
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
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import { asksForConfinement } from "@/server/domain/config-rules";
import type { ConfinedPaths } from "@/server/domain/run-place";
import {
  matchRegistration,
  type ScheduledCheckSetting,
} from "@/server/domain/scheduled-check";
import {
  checkOutputOf,
  type CommandEnd,
  type CommandVerdict,
  comparableProblem,
  judgeCommand,
} from "@/server/domain/scheduled-check-failure";
import {
  type OutputScan,
  partsToScan,
  scheduledCheckItemText,
} from "@/server/domain/scheduled-check-item";
import {
  isScheduledCheckDue,
  SCHEDULED_CHECK_TIMEOUTS_MS,
  type ScheduledCheckEnd,
  settleInterrupted,
  settleRound,
} from "@/server/domain/scheduled-check-round";

type Deps = {
  readonly products: Pick<
    ProductRepository,
    "listRepositoryChecks" | "findById"
  >;
  readonly rounds: Pick<
    ScheduledCheckRoundStore,
    | "listActive"
    | "listAttempts"
    | "begin"
    | "findAttemptSetting"
    | "settle"
    | "release"
    | "setConfigBlock"
    | "clearBlock"
  >;
  readonly problems: ScheduledCheckProblemStore;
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
  readonly openConfinement: OpenConfinement;
  readonly commands: ScheduledCommandRunner;
  readonly connectivity: Connectivity;
  /** タスクの説明に載せる出力を、秘密の値の走査にかける。 */
  readonly leaks: Pick<LeakScanner, "scanText">;
  readonly sleepWatch: SleepWatch;
  readonly hold: Pick<FactoryHold, "active">;
  readonly calendar: LocalCalendar;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** タスクを足したときに呼ぶ。パターンの判断と着手を、次の間隔を待たずに始めるため。 */
  readonly onItemAdded: () => void;
  /** 結果の語と、登録の ID と、囲いが効かない訳だけを渡す。名前、コマンド、出力は渡さない。 */
  readonly log: (message: string) => void;
  /** 例外の文は、リポジトリが書いた文を含みうるので、名前だけを残すものを渡す。 */
  readonly onError: (error: unknown) => void;
};

/** 点検のコマンドの失敗。`prompt` は、そのとき読んだ登録の頼み。 */
type Failed = Extract<CommandVerdict, { readonly kind: "failed" }> & {
  readonly prompt: string;
};

/** `setup` の終わり方。失敗は、動かせなかったことにする。 */
type SetupEnd = Exclude<CommandVerdict, { readonly kind: "failed" }>;

/** フォルダを1つ作って流してみた結果。`skipped` は、流してはいけないと分かって、流さずに終えたこと。 */
type TrialEnd =
  | SetupEnd
  | Failed
  | { readonly kind: "skipped" }
  | { readonly kind: "interrupted" };

/** 流してみた結果と、確かめた後のリポジトリの名前。 */
type Trial = { readonly end: TrialEnd; readonly repository: string };

/** コマンドを流すフォルダ。`confined` は、囲いの中で流すときの、使ってよい場所。囲わなければ null。 */
type CheckPlace = {
  readonly worktree: string;
  readonly confined: ConfinedPaths | null;
};

/** 動いている1回。 */
type Attempt = {
  readonly id: string;
  readonly check: ActiveScheduledCheck;
  readonly signal: AbortSignal;
};

function branchOf(attemptId: string): string {
  return `afk-check/${attemptId}`;
}

/**
 * 時刻の来た点検を、1つずつ流すユースケースを作る。
 *
 * 1回は、次の順に進む。どこで失敗しても、次の予定は、始めたときに先へ進めてある。
 *
 * 1. リポジトリを GitHub の ID で確かめ、今の名前で既定のブランチを取り込む
 * 2. 設定のファイルのコマンドが、人の認めたものと同じかを確かめる。違えば流さない
 * 3. 取り込んだコミットから、新しい作業のフォルダを作り、`setup`、コマンドの順に流す。設定が求めていれば、囲いの中で流す
 * 4. コマンドが失敗したら、フォルダを消し、1 からもう1回だけ流す。また失敗したら、タスクを足す
 * 5. 結果を書き、作業のフォルダとブランチを消す
 *
 * 同じ登録が前に足したタスクが終わっていなければ、流さない。人が見送った問題と同じなら、足さない(`ScheduledCheckProblemStore`)。
 * つながらずに確かめられなかった回は、間を空けて流し直す。待つ時刻は行に書き、待つ間は動いているものに数えない。
 * 前のプロセスが途中で終わった回は、始めに片付けて、途切れたとする。
 * 止める合図の後は、何も書かず、何も消さない。接続が閉じているため。残りは、次の起動の回が片付ける。
 * 更新の準備で止めている間は、次の点検も、失敗を確かめる2回目も始めない。
 *
 * @param deps 流し方と流した様子と見つけた問題の保存先、リポジトリの確かめ、設定のファイル、git と錠、囲い、コマンド、つながるかの確かめ、秘密の値の走査、暦と時刻、スリープの見張り、記録先。
 * @returns 止める合図を受け取り、1回分を流す関数。重ねて呼ばないこと。
 */
export function createRunScheduledChecks(
  deps: Deps,
): (signal: AbortSignal) => Promise<void> {
  const { rounds, problems, clock } = deps;
  const lastRegistrations = createLastRegistrations(deps);
  const assembler = createWorkItemAssembler({
    products: deps.products,
    clock,
    idGenerator: deps.ids,
  });

  // 登録と認めたコマンドを比べた答えから、人に知らせる理由を決める。
  function applyConfigState(
    checkId: string,
    state: ReturnType<typeof matchRegistration>,
  ): void {
    switch (state) {
      case "command_changed":
      case "config_invalid":
        rounds.setConfigBlock(checkId, state, clock.now());
        return;
      case "ready":
        rounds.clearBlock(checkId, "config");
        return;
      // 消えた登録は、もう流れないので、画面の行だけで伝える。
      case "not_in_config":
        rounds.clearBlock(checkId, "all");
        return;
      // 前に決めた理由を、確かめずに変えない。
      case "config_unread":
      case "config_unreadable":
        return;
    }
  }

  // ほかの用事でファイルが読まれていれば、予定の時刻を待たずに、流せないことに気づく。
  function noticeChangedFiles(): void {
    for (const check of rounds.listActive()) {
      const read = lastRegistrations(check.productId)({
        id: check.repositoryId,
        fullName: check.repository,
      });
      applyConfigState(
        check.id,
        matchRegistration(read, {
          name: check.name,
          command: check.approvedCommand,
        }),
      );
    }
  }

  // 作業のフォルダとブランチを消し、消せたかを返す。
  // フォルダを作る途中で git が止められると、git のロックが残る。コマンドは終わっているので、ロックがあっても消す。
  async function removeFolder(
    attemptId: string,
    repository: string,
    signal: AbortSignal,
  ): Promise<boolean> {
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
      return !signal.aborted;
    } catch (error) {
      if (!signal.aborted) deps.onError(error);
      return false;
    }
  }

  // 終えた回のフォルダを消す。消せなければ、回の ID を残し、次の回にまた消す。
  // 消し終えるまで、フォルダを増やし続けないよう、この点検は流れない。片付けは点検の結果ではないので、書いた結果と流し直しの予定は変えない。
  async function cleanUp(
    attemptId: string,
    repository: string,
    signal: AbortSignal,
  ): Promise<void> {
    if (await removeFolder(attemptId, repository, signal)) {
      rounds.release(attemptId);
    }
  }

  async function cleanUpLeftovers(signal: AbortSignal): Promise<void> {
    for (const attempt of rounds.listAttempts()) {
      if (signal.aborted) return;
      if (attempt.running) {
        rounds.settle(
          attempt.id,
          settleInterrupted(attempt.streaks),
          clock.now(),
        );
      }
      await cleanUp(attempt.id, attempt.repository, signal);
    }
  }

  // 終わり方だけでは訳の分からない失敗は、つながるかを確かめて分ける。
  async function judge(
    step: "setup" | "command",
    end: CommandEnd,
  ): Promise<CommandVerdict> {
    const verdict = judgeCommand(step, end);
    if (verdict.kind !== "failed") return verdict;
    return (await deps.connectivity.reachable())
      ? verdict
      : { kind: "unverified" };
  }

  // `setup` を、合わせて1つの上限の中で流す。gh のログインは渡さない。
  async function runSetup(
    { signal }: Attempt,
    { worktree, confined }: CheckPlace,
    setup: readonly string[],
  ): Promise<SetupEnd> {
    const deadline = clock.now().getTime() + SCHEDULED_CHECK_TIMEOUTS_MS.setup;
    for (const command of setup) {
      const timeoutMs = deadline - clock.now().getTime();
      if (timeoutMs <= 0) return { kind: "cannot_run", reason: "timed_out" };
      const verdict = await judge(
        "setup",
        await deps.commands.run(worktree, command, {
          timeoutMs,
          signal,
          passGhLogin: false,
          confined,
        }),
      );
      if (verdict.kind === "failed") {
        return { kind: "cannot_run", reason: "setup_failed" };
      }
      if (verdict.kind !== "passed") return verdict;
    }
    return { kind: "passed" };
  }

  // 回の流し方を読み直す。始めた後に、切にしたか、消したか、別のコマンドを認めていれば undefined。
  function settingOf({
    id,
    check,
  }: Attempt): ScheduledCheckSetting | undefined {
    const setting = rounds.findAttemptSetting(id);
    return setting?.approvedCommand === check.approvedCommand
      ? setting
      : undefined;
  }

  async function runCommand(
    attempt: Attempt,
    { worktree, confined }: CheckPlace,
    prompt: string,
  ): Promise<TrialEnd> {
    // gh のログインを渡すかも、`setup` の後の、今の決めを使う。
    const setting = settingOf(attempt);
    if (setting === undefined) return { kind: "skipped" };
    const verdict = await judge(
      "command",
      await deps.commands.run(worktree, setting.approvedCommand, {
        timeoutMs: SCHEDULED_CHECK_TIMEOUTS_MS.command,
        signal: attempt.signal,
        passGhLogin: setting.passGhLogin,
        confined,
      }),
    );
    return verdict.kind === "failed" ? { ...verdict, prompt } : verdict;
  }

  // コマンドを流す場所を決める。囲いは、macOS の更新で効かなくなりうるので、流すたびに確かめる。効かなければ undefined。
  async function openPlace(
    { id, check }: Attempt,
    repository: string,
    config: Parameters<typeof asksForConfinement>[0],
  ): Promise<CheckPlace | undefined> {
    const worktree = workTreePath(deps.dirs, id);
    if (!asksForConfinement(config)) return { worktree, confined: null };
    const opened = await deps.openConfinement({
      id,
      originRunId: null,
      continuesRunId: null,
      repository,
    });
    if (opened.ok) return { worktree, confined: opened.place.paths };
    deps.log(
      `The confinement of scheduled check ${check.id} does not work: ${opened.detail}`,
    );
    return undefined;
  }

  // 使ってよいと確かめたリポジトリ(`repository`)で、フォルダを作って流す。
  async function runIn(
    attempt: Attempt,
    repository: string,
  ): Promise<TrialEnd> {
    const { id, check, signal } = attempt;
    const synced = await syncConfig(deps, repository);
    if (signal.aborted || synced.kind !== "checked") {
      return { kind: "unverified" };
    }
    // 確かめる間に、人が切にしたか、設定を消したことがある。
    const setting = settingOf(attempt);
    if (setting === undefined) return { kind: "skipped" };
    const read = registrationsOf(synced.read);
    const state = matchRegistration(read, {
      name: setting.name,
      command: setting.approvedCommand,
    });
    applyConfigState(check.id, state);
    if (state === "config_unreadable") return { kind: "unverified" };
    const registration =
      read.kind === "present"
        ? read.registrations.find(({ name }) => name === setting.name)
        : undefined;
    if (
      state !== "ready" ||
      synced.read.kind !== "present" ||
      registration === undefined
    ) {
      return { kind: "skipped" };
    }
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
    if (!created) return { kind: "cannot_run", reason: "folder_failed" };
    const { config } = synced.read;
    const place = await openPlace(attempt, repository, config);
    if (place === undefined) {
      return { kind: "cannot_run", reason: "confinement_failed" };
    }
    const setup = await runSetup(attempt, place, config.setup);
    return setup.kind === "passed"
      ? runCommand(attempt, place, registration.prompt)
      : setup;
  }

  // リポジトリの確かめから、コマンドの終わりまでを、1回流してみる。
  // 寝た回は、成功だけを受ける。失敗は、寝たせいかもしれないので、途切れたとする。
  async function tryOnce(attempt: Attempt, known: string): Promise<Trial> {
    const { check, signal } = attempt;
    const sleep = deps.sleepWatch.start();
    let repository = known;
    let end: TrialEnd = { kind: "cannot_run", reason: "internal_error" };
    try {
      const checked = await deps.checkRepository(check.productId, known, {
        reuse: false,
      });
      if (checked.kind === "allowed") {
        repository = checked.fullName;
        if (!signal.aborted) end = await runIn(attempt, repository);
      } else {
        end =
          checked.kind === "denied"
            ? { kind: "cannot_run", reason: "repository_denied" }
            : { kind: "unverified" };
      }
      if (end.kind !== "passed" && end.kind !== "skipped" && sleep.slept()) {
        end = { kind: "interrupted" };
      }
    } catch (error) {
      if (!signal.aborted) deps.onError(error);
      if (sleep.slept()) end = { kind: "interrupted" };
    } finally {
      sleep.stop();
    }
    return { end, repository };
  }

  async function scanOutput(
    output: string,
    signal: AbortSignal,
  ): Promise<OutputScan> {
    try {
      for (const body of partsToScan(output)) {
        const { kind } = await deps.leaks.scanText({ title: "", body, signal });
        if (kind !== "clean") return kind;
      }
      return "clean";
    } catch (error) {
      deps.onError(error);
      return "failed";
    }
  }

  // 2回とも失敗した問題を、タスクとして足す。足してよいかは、保存先が、足すのと同じトランザクションで確かめる。
  async function addItem(
    { id, check, signal }: Attempt,
    first: Failed,
    second: Failed,
  ): Promise<ScheduledCheckEnd> {
    const folder = { path: workTreePath(deps.dirs, id), attemptId: id };
    const problemOf = ({ failure }: Failed) => ({
      exitCode: failure.exitCode,
      output: checkOutputOf(failure, folder),
    });
    const problem = problemOf(second);
    const scan = await scanOutput(problem.output, signal);
    // 走査の間に、切にしたか、消したか、リポジトリの名前が変わったことがある。
    const current = rounds
      .listActive()
      .find(({ attemptId }) => attemptId === id);
    if (signal.aborted || current === undefined) return { kind: "skipped" };
    const command = check.approvedCommand;
    const fields = assembler.validate({
      ...scheduledCheckItemText(
        { name: check.name, prompt: second.prompt, command },
        { ...problem, scan },
        () => deps.ids.generate(),
      ),
      kind: "chore",
      productId: current.productId,
      repository: current.repository,
    });
    if (!fields.ok) return { kind: "cannot_run", reason: "internal_error" };
    const item = assembler.assemble(fields.value, {
      source: "scheduled_check",
      status: "todo",
    });
    const kind = problems.add({
      id: deps.ids.generate(),
      attemptId: id,
      command,
      comparable: comparableProblem(problemOf(first), problem),
      item,
    });
    if (kind !== "item_added") return { kind };
    deps.onItemAdded();
    return { kind, workItemId: item.id };
  }

  // 失敗したら、新しいフォルダでもう1回流し、どちらも失敗したときだけ、問題があるとする。
  async function runTrials(
    attempt: Attempt,
  ): Promise<{ readonly end: ScheduledCheckEnd; readonly repository: string }> {
    const first = await tryOnce(attempt, attempt.check.repository);
    const { end, repository } = first;
    if (end.kind !== "failed") return { end, repository };
    const removed = await removeFolder(attempt.id, repository, attempt.signal);
    if (!removed || deps.hold.active()) {
      return { end: { kind: "postponed" }, repository };
    }
    const second = await tryOnce(attempt, repository);
    return {
      end:
        second.end.kind === "failed"
          ? await addItem(attempt, end, second.end)
          : second.end,
      repository: second.repository,
    };
  }

  async function runAttempt(attempt: Attempt): Promise<void> {
    const { id, check, signal } = attempt;
    const trials = problems.hasOpenItem(check)
      ? ({
          end: { kind: "previous_open" },
          repository: check.repository,
        } as const)
      : await runTrials(attempt);
    if (signal.aborted) return;
    // 流す間に、切にしたか別のコマンドを認めた回の成功は、今のコマンドの成功ではない。
    if (trials.end.kind === "passed" && settingOf(attempt) !== undefined) {
      problems.resolve(check, clock.now());
    }
    // 流す間に、人が決め直したことがある。別のコマンドを認めていれば、前のコマンドの終わり方を、その結果にしない。
    // 切にしたか消した回は、見つからない。続いた回数は書かれないので、始めたときの行を使う。
    const current =
      rounds.listActive().find(({ attemptId }) => attemptId === id) ?? check;
    const end: ScheduledCheckEnd =
      current.approvedCommand === check.approvedCommand
        ? trials.end
        : { kind: "skipped" };
    rounds.settle(
      id,
      settleRound(end, current.streaks, current.schedule.cadence),
      clock.now(),
    );
    deps.log(`Scheduled check ${check.id} finished: ${end.kind}`);
    await cleanUp(id, trials.repository, signal);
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
      // 前の点検を待つ間に、人が流し方を変えたか、リポジトリの名前が変わったことがあるので、始める直前の行を使う。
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
