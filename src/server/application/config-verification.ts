import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunStop } from "@/server/application/run-control";
import { outputTail } from "@/server/application/run-work-item-context";
import { CLAUDE_MD_PATH } from "@/server/domain/claude-md";
import { type ApprovedConfig, CONFIG_PATH } from "@/server/domain/config-draft";
import {
  type ClaudeMdOutcome,
  noticePaths,
  type VerificationRecord,
} from "@/server/domain/preparation-verification";
import {
  type ClaudeMdPlan,
  configFileContent,
  NOTHING_ADDED,
  type SetupNotice,
} from "@/server/domain/setup-run";

/** 承認した設定のコマンドを流す1つの手順。`setup` は準備のコマンド、`checks` は検証のコマンド。 */
type VerificationStep = {
  readonly phase: "setup" | "checks";
  readonly name: string | null;
  readonly run: string;
};

/** コマンドを1つ流した結果。出力は、落ちたときの知らせの末尾にだけ使う。 */
type StepResult = { readonly ok: boolean; readonly output: string };

/** 承認した設定を流した結果。 */
export type ConfigRun =
  | {
      /** 落ちたか、変更が残った。承認を待つ状態へ戻る。 */
      readonly kind: "returned";
      readonly notice: SetupNotice;
      readonly verification: VerificationRecord;
    }
  | {
      readonly kind: "passed";
      readonly verification: VerificationRecord;
      /** コミットに足す `CLAUDE.md` の中身。足さないなら null。 */
      readonly claudeMd: string | null;
    };

type ConfigRunDeps = {
  readonly git: Pick<
    GitWorkspace,
    | "writeWorktreeFile"
    | "removeWorktreeFile"
    | "readWorktreeFile"
    | "isIgnored"
    | "changedPaths"
  >;
};

/** 承認した設定を流すための値。 */
type ConfigRunInput = {
  readonly worktree: string;
  readonly config: ApprovedConfig;
  readonly plan: ClaudeMdPlan;
  readonly stop: RunStop;
  /** コマンドを1つ流す。時間の上限の数え方は、呼ぶ側が決める。 */
  readonly runStep: (step: VerificationStep) => Promise<StepResult>;
  /** `checks` が落ちた後に、`CLAUDE.md` を外して流し直す時間が残っているか。 */
  readonly canRerun: () => boolean;
};

// 1回の流しの間、段をまたいで持つもの。
type Pass = {
  readonly deps: ConfigRunDeps;
  readonly input: ConfigRunInput;
  /** 今の流しで、流したコマンドと結果。 */
  commands: VerificationRecord["commands"][number][];
};

/**
 * 設定のファイルと、あれば `CLAUDE.md` を書き、`setup` と `checks` を順に流す。
 *
 * 落ちたか、変更が残れば、承認を待つ状態へ戻る終わり方を返す。
 * `checks` のコマンドが落ち、`CLAUDE.md` を書いていれば、`CLAUDE.md` を消して `checks` を最初から流し直す。通れば、`CLAUDE.md` を足さずに進む(`dropped`)。
 * git が作業のフォルダで `CLAUDE.md` を無視していれば、消して足さない(`ignored`)。
 * 各段(最後の `setup` と、最後の `checks`)の終わりに、設定のファイルのほかに作業ツリーの変更が残っていれば、戻る。書いたままの `CLAUDE.md` は除く。
 * リポジトリの準備の確かめ(`verify-preparation.ts`)と、初期設定の実行(`run-work-item-setup.ts`)が同じ流しを使う。
 *
 * @param deps 作業のフォルダを読み書きする git。
 * @param input `runStep` と `canRerun` で、時間の上限の数え方を呼ぶ側に任せる。
 * @returns 流した結果。止める合図が出たときは、`stop.check` が投げる。
 */
export async function runApprovedConfig(
  deps: ConfigRunDeps,
  input: ConfigRunInput,
): Promise<ConfigRun> {
  const { worktree, config, plan, stop } = input;
  if (
    !(await deps.git.writeWorktreeFile(
      worktree,
      CONFIG_PATH,
      configFileContent(config),
    ))
  ) {
    throw new Error(`Could not write ${CONFIG_PATH} into ${worktree}`);
  }
  // 書いたままの中身。無視されたか、検証が落ちて消したら null にする。
  let written = plan.text;
  let outcome: ClaudeMdOutcome = plan.outcome;
  if (written !== null) {
    if (
      !(await deps.git.writeWorktreeFile(worktree, CLAUDE_MD_PATH, written))
    ) {
      throw new Error(`Could not write ${CLAUDE_MD_PATH} into ${worktree}`);
    }
    // git が無視していれば(実行する人の全体の除外の設定も含む。足さない向きにだけ働く)、マージの後の取り込みが、人の手元の無視された `CLAUDE.md` を黙って上書きしうる。足さない。
    if (await deps.git.isIgnored(worktree, CLAUDE_MD_PATH)) {
      await removeClaudeMd(deps, worktree);
      written = null;
      outcome = { kind: "ignored" };
    }
  }
  stop.check();
  const pass: Pass = { deps, input, commands: [] };
  const setup: VerificationStep[] = config.setup.map((run) => ({
    phase: "setup",
    name: null,
    run,
  }));
  const checks: VerificationStep[] = config.checks.map(({ name, run }) => ({
    phase: "checks",
    name,
    run,
  }));
  const setupReturned = await runPhase(pass, setup, written);
  if (setupReturned !== undefined) return setupReturned;
  const checksReturned = await runPhase(pass, checks, written);
  if (checksReturned === undefined) {
    return passed(
      pass,
      written === null ? outcome : { kind: "added" },
      written,
    );
  }
  // 落ちたコマンドがあり、`CLAUDE.md` を書いていて、時間が残っていれば、`CLAUDE.md` を消して流し直す。
  // 変更が残ったときは、流し直さない。時間がなければ、落ちたコマンドをそのまま返す(流し直しの最初の検証が、時間切れで落ちたと取り違えないため)。
  if (
    written === null ||
    checksReturned.notice.kind !== "check_failed" ||
    !input.canRerun()
  ) {
    return checksReturned;
  }
  await removeClaudeMd(deps, worktree);
  // 結果は、決めた流しのものにする。最初の流しの `checks` の結果は捨てる。
  pass.commands = pass.commands.slice(0, setup.length);
  const rerun = await runPhase(pass, checks, null);
  return rerun ?? passed(pass, { kind: "dropped" }, null);
}

function passed(
  pass: Pass,
  claudeMd: ClaudeMdOutcome,
  written: string | null,
): ConfigRun {
  return {
    kind: "passed",
    verification: { commands: pass.commands, claudeMd },
    claudeMd: written,
  };
}

async function removeClaudeMd(
  deps: ConfigRunDeps,
  worktree: string,
): Promise<void> {
  if (!(await deps.git.removeWorktreeFile(worktree, CLAUDE_MD_PATH))) {
    throw new Error(`Could not remove ${CLAUDE_MD_PATH} from ${worktree}`);
  }
}

// 1つの段のコマンドを順に流し、段の終わりに、作業ツリーに残った変更を確かめる。
// 落ちたコマンドか、残った変更があれば、戻る終わり方を返す。何もなければ undefined。
async function runPhase(
  pass: Pass,
  steps: readonly VerificationStep[],
  written: string | null,
): Promise<Extract<ConfigRun, { kind: "returned" }> | undefined> {
  const { deps, input } = pass;
  for (const step of steps) {
    const result = await input.runStep(step);
    // 止めたコマンドを、落ちたコマンドと取り違えないようにする。
    input.stop.check();
    pass.commands.push({ ...step, ok: result.ok });
    if (!result.ok) {
      return {
        kind: "returned",
        notice: {
          kind: "check_failed",
          ...step,
          outputTail: outputTail(result.output),
        },
        verification: returnedRecord(pass),
      };
    }
  }
  // 段の終わり(最後の `setup` と、最後の `checks`)で、作業ツリーに残った変更を確かめる。
  const phase = steps[0]?.phase;
  if (phase === undefined) return undefined;
  const leftover = await leftoverPaths(deps, input.worktree, written);
  input.stop.check();
  if (leftover.length === 0) return undefined;
  return {
    kind: "returned",
    notice: { kind: "leftover", phase, ...noticePaths(leftover) },
    verification: returnedRecord(pass),
  };
}

// 戻るときの、確かめの結果。足したものがないので、`CLAUDE.md` は `none` にする。
function returnedRecord(pass: Pass): VerificationRecord {
  return { commands: [...pass.commands], claudeMd: NOTHING_ADDED };
}

// 作業ツリーの、設定のファイルのほかの変更。
// `CLAUDE.md` は、書いたままの中身である間だけ除く。中身が違えば(整形の道具が書き換えた、消したなど)、残った変更に数える。
async function leftoverPaths(
  deps: ConfigRunDeps,
  worktree: string,
  written: string | null,
): Promise<readonly string[]> {
  const paths = await deps.git.changedPaths(worktree);
  if (paths === undefined) {
    throw new Error(`Could not read the changes in ${worktree}`);
  }
  const intact =
    written !== null &&
    (await deps.git.readWorktreeFile(worktree, CLAUDE_MD_PATH)) === written;
  const left = paths.filter(
    (path) => path !== CONFIG_PATH && !(intact && path === CLAUDE_MD_PATH),
  );
  // 書いた `CLAUDE.md` が消えていれば、git の状態には出ないが、書いたままではない。
  if (written !== null && !intact && !left.includes(CLAUDE_MD_PATH)) {
    left.push(CLAUDE_MD_PATH);
  }
  return left;
}
