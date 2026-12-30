import type {
  RepoConfig,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import {
  outputTail,
  type RunContext,
} from "@/server/application/run-work-item-context";
import { findFailedService } from "@/server/application/run-work-item-place";
import {
  NO_CONFIG,
  type Problem,
  serviceProblem,
  type VerifiedConfig,
} from "@/server/application/run-work-item-verification";
import {
  CLAUDE_MD_PATH,
  claudeMdFileViolations,
  type ClaudeMdViolation,
  existingInstructionPath,
} from "@/server/domain/claude-md";
import {
  COMPOSE_PATH,
  CONFIG_PATH,
  type ConfigViolation,
  configViolations,
  isNoOpCheck,
  needsDocker,
} from "@/server/domain/config-rules";
import { setsUpDocker } from "@/server/domain/work-item";

// 初期設定のタスクが、変えてよいファイル。Docker を使うときだけ、サービスの定義も足せる。
function allowedPathsOf(item: RunContext["item"]): readonly string[] {
  return setsUpDocker(item)
    ? [CONFIG_PATH, CLAUDE_MD_PATH, COMPOSE_PATH]
    : [CONFIG_PATH, CLAUDE_MD_PATH];
}

// 問題の文に並べる、破った決まりの数の上限。
const MAX_SHOWN_VIOLATIONS = 10;

// 通常のファイルの mode。シンボリックリンクと実行ファイルは、足させない。
const REGULAR_FILE_MODE = "100644";

/** 初期設定のタスクの検証の結果。 */
export type SetupFindings = {
  readonly problems: readonly Problem[];
  /** 検証に使った設定。読めなかったときは、使われない空の設定。 */
  readonly config: VerifiedConfig;
};

/**
 * 初期設定のタスクの、エージェントが書いた設定を検証する。
 *
 * 検証するのは、検証のコマンドを流す前に確かめる5つと、流した結果である。
 * - 変えたファイルが、設定のファイルと `CLAUDE.md` だけで、通常のファイルであること。Docker を使うタスクでは、サービスの定義(`COMPOSE_PATH`)も足せる。
 *   リポジトリに人が書いた指示のファイル(`existingInstructionPath`)があるときは、`CLAUDE.md` も変えないこと
 * - `CLAUDE.md` を足すなら、git が無視していないことと、中身の決まりを守ること(`claudeMdFileViolations`)
 * - 設定のファイルが、検証するコミットにあり、形が合うこと。着手のコミットから読まず、エージェントがコミットした中身を読む
 * - 設定が、上限と形を守り、シェルの記号を含まず、`workflowChanges` を `allow` にしていないこと(`configViolations`)。
 *   守らない設定は、コマンドを流さずに返す
 * - 設定が Docker を求めるか(`needsDocker`)が、タスクの選び(`setsUpDocker`)と同じことと、囲いを求めていないこと。違う設定も、コマンドを流さずに返す
 * - 検証に、何も確かめないものがないこと(`isNoOpCheck`)。検証は、コミット済みのきれいな作業ツリーで流れるため。
 *   シェルの記号を断った後なので、最初の語を見るこの判定は、記号でつないだ迂回に破られない
 * 設定が読めれば、その `services`、`setup`、`checks` を、実行の上限の中で流す。前のものが落ちたら、後のものは流さない。
 * 流した後に、追跡していないファイルが作業ツリーに残れば、問題にする。流す前にきれいだったときだけ確かめる(流す前の問題と重ねない)。
 * 問題は、エージェントに直させる。直し方は、普通の検証と同じである(`verifyWithFixes`)。
 *
 * @param context 準備を終えた、初期設定の実行。
 * @param head 検証する HEAD のコミット。
 * @param clean 流す前に、作業ツリーがきれいだったか。
 * @param runChecks 設定の `checks` を流す。落ちた検証を、問題にして返す。
 * @returns 見つけた問題と、検証に使った設定。
 */
export async function findSetupProblems(
  context: RunContext,
  head: string,
  clean: boolean,
  runChecks: (config: RepoConfig) => Promise<readonly Problem[]>,
): Promise<SetupFindings> {
  const { deps, run, worktree } = context;
  const problems: Problem[] = [...(await changeProblems(context, head))];
  const read = deps.parseRepoConfig(
    await deps.git.readFile(run.repository, head, CONFIG_PATH),
  );
  context.stop.check();
  if (read.kind !== "present") {
    problems.push(unreadable(read));
    return { problems, config: NO_CONFIG };
  }
  const { config } = read;
  const broken = configViolations(config);
  if (broken.length > 0) {
    problems.push(brokenConfig(broken));
    return { problems, config: NO_CONFIG };
  }
  // 選びと違う設定と、囲いを求める設定は、書いたとおりの場所で確かめられない。囲いは、設定がマージされた後の実行から使う。
  if (
    needsDocker(config) !== setsUpDocker(context.item) ||
    config.requires?.includes("confinement") === true
  ) {
    problems.push(dockerProblem(context.item));
    return { problems, config: NO_CONFIG };
  }
  for (const check of config.checks) {
    if (isNoOpCheck(check.run)) problems.push(noOpProblem(check));
  }
  const failedService = await findFailedService(context.usage, config);
  const failed =
    failedService === undefined
      ? await runSetupCommands(context, config.setup)
      : serviceProblem(failedService);
  if (failed === undefined) problems.push(...(await runChecks(config)));
  else problems.push(failed);
  if (clean && !(await deps.git.isClean(worktree))) {
    problems.push(await leftoverProblem(context));
  }
  return { problems, config };
}

// 変えたファイルの問題。許していないファイルと、`CLAUDE.md` を足してはいけないとき、足した `CLAUDE.md` の中身。
// 問題の文には、パスを書かず、数だけを書く。パスは、エージェントが決めた名前を含むので、区切りの中だけで渡す(`fix.paths`)。
async function changeProblems(
  context: RunContext,
  head: string,
): Promise<readonly Problem[]> {
  const { deps, run, configSha } = context;
  const changes = await deps.git.changesSince(run.repository, configSha, head);
  const allowed = allowedPathsOf(context.item);
  const outside = changes
    .filter(
      (change) =>
        !allowed.includes(change.path) ||
        (change.status !== "D" && change.newMode !== REGULAR_FILE_MODE),
    )
    .map((change) => change.path);
  const problems: Problem[] = [];
  if (outside.length > 0) {
    const rule = `the setup item may change only ${allowed.join(" and ")}, as regular files`;
    problems.push({
      kind: "checks_failed",
      detail: `${rule}, but it changed ${outside.length} other file(s)`,
      fix: {
        detail: `${rule}: undo the changes to the files in the tag below`,
        paths: { label: "changed-paths", list: outside },
      },
    });
  }
  const claudeMd = changes.find((change) => change.path === CLAUDE_MD_PATH);
  if (claudeMd !== undefined) {
    problems.push(...(await claudeMdProblems(context, head, claudeMd.status)));
  }
  return problems;
}

// `CLAUDE.md` の問題。人が書いた指示のファイルがあるとき、git が無視するとき、中身が決まりを破るとき。
async function claudeMdProblems(
  context: RunContext,
  head: string,
  status: "A" | "M" | "D",
): Promise<readonly Problem[]> {
  const { deps, run, worktree, configSha } = context;
  const existing = existingInstructionPath(
    await deps.git.listPaths(run.repository, configSha),
  );
  if (existing !== null) {
    return [
      {
        kind: "checks_failed",
        detail: `${CLAUDE_MD_PATH} must not be changed because the repository already has an instruction file`,
        fix: {
          detail: `${CLAUDE_MD_PATH} must not be changed because the repository already has an instruction file (its path is in the tag below): undo the change to ${CLAUDE_MD_PATH}`,
          paths: { label: "instruction-file", list: [existing] },
        },
      },
    ];
  }
  // 消した `CLAUDE.md` は、足していないので、確かめない。
  if (status === "D") return [];
  const problems: Problem[] = [];
  // 追跡しているファイルも、無視の決まりに当てる。無視されたファイルを強制的に足しても、ほかの人の手元では、無視されたままになるため。
  if (await deps.git.isIgnored(worktree, CLAUDE_MD_PATH, true)) {
    problems.push({
      kind: "checks_failed",
      detail: `${CLAUDE_MD_PATH} is ignored by git: do not add a file that the repository ignores`,
    });
  }
  const text =
    (await deps.git.readFile(run.repository, head, CLAUDE_MD_PATH)) ?? "";
  const broken = claudeMdFileViolations(text);
  if (broken.length > 0) {
    problems.push({
      kind: "checks_failed",
      detail: `${CLAUDE_MD_PATH} breaks the content rules: ${broken.map(claudeMdViolationText).join("; ")}`,
    });
  }
  return problems;
}

// 破った決まりの文。行の中身は書かず、番号だけを書く。
function claudeMdViolationText(violation: ClaudeMdViolation): string {
  return violation.rule === "too_many_lines"
    ? `too_many_lines (at most ${violation.max})`
    : `${violation.rule} on line ${violation.lines.join(", ")}`;
}

// 設定が、上限、形、シェルの記号の決まりを破った問題。位置と決まりの名前だけを書く。
function brokenConfig(violations: readonly ConfigViolation[]): Problem {
  const shown = violations
    .slice(0, MAX_SHOWN_VIOLATIONS)
    .map((violation) =>
      violation.max === undefined
        ? `${violation.field}: ${violation.rule}`
        : `${violation.field}: ${violation.rule} (at most ${violation.max})`,
    );
  const omitted = violations.length - shown.length;
  const more = omitted > 0 ? [`and ${omitted} more`] : [];
  return {
    kind: "checks_failed",
    detail: `${CONFIG_PATH} breaks the rules of the config (no shell symbols, printable ASCII commands, the limits of the counts and the lengths, workflowChanges not set to allow): ${[...shown, ...more].join("; ")}`,
  };
}

// `requires` が、タスクの選びと違う問題。
function dockerProblem(item: RunContext["item"]): Problem {
  return {
    kind: "checks_failed",
    detail: setsUpDocker(item)
      ? `${CONFIG_PATH} must have exactly "requires": ["docker"], because this item sets up a repository that uses Docker`
      : `${CONFIG_PATH} must not have requires and services, because this item does not set up Docker`,
  };
}

// 設定のファイルを読めなかった問題。誤りの場所と種類だけを書く。リポジトリが書いた文は、書かない。
function unreadable(
  read: Exclude<RepoConfigRead, { kind: "present" }>,
): Problem {
  const detail =
    read.kind === "missing"
      ? `${CONFIG_PATH} is not in the commit`
      : `${CONFIG_PATH} is not valid: ${issueText(read)}`;
  return { kind: "checks_failed", detail };
}

function issueText(read: Extract<RepoConfigRead, { kind: "invalid" }>): string {
  const items = read.issues.items.map((issue) =>
    issue.kind === "json"
      ? "not JSON"
      : `${issue.path === "" ? "(root)" : issue.path}: ${issue.problem}`,
  );
  const omitted =
    read.issues.omitted > 0 ? [`and ${read.issues.omitted} more`] : [];
  return [...items, ...omitted].join("; ");
}

// 何も確かめない検証の問題。名前とコマンドは、エージェントが書いたので、区切りの中だけで渡す。
function noOpProblem(check: RepoConfig["checks"][number]): Problem {
  return {
    kind: "checks_failed",
    detail:
      "a check verifies nothing, because the checks run on a clean worktree where everything is committed: replace it with a command that can fail, or remove it:",
    check: { name: check.name, output: check.run },
  };
}

// `setup` のコマンドを順に流し、最初に落ちたところで止める。
async function runSetupCommands(
  context: RunContext,
  commands: readonly string[],
): Promise<Problem | undefined> {
  for (const command of commands) {
    const result = await context.usage.runCommand(command);
    if (!result.ok) {
      return {
        kind: "checks_failed",
        detail: "a setup command failed:",
        check: {
          name: "setup",
          output: outputTail(`$ ${command}\n${result.output}`),
        },
      };
    }
  }
  return undefined;
}

// 流した後に、作業ツリーに残ったファイルの問題。パスは、コマンドが作った名前なので、区切りの中だけで渡す。
async function leftoverProblem(context: RunContext): Promise<Problem> {
  const paths = await context.deps.git.changedPaths(context.worktree);
  return {
    kind: "checks_failed",
    detail:
      "running the setup and checks left changes in the worktree: use commands that do not leave files the repository does not ignore",
    fix: {
      detail:
        "running the setup and checks left changes in the worktree (the paths are in the tag below): use commands that do not leave files the repository does not ignore",
      paths: { label: "left-paths", list: paths ?? [] },
    },
  };
}
