/** リポジトリの設定のファイルの、リポジトリ直下からのパス。 */
export const CONFIG_PATH = ".afk-factory/config.json";

/** コマンドの出どころ。読んだファイルのパスと、その中の場所(例: `scripts.test`)。場所を挙げなければ null。 */
type DraftSource = {
  readonly path: string;
  readonly key: string | null;
};

/** 案の1つのコマンドと、エージェントが書いた、選んだ理由と出どころ。理由と出どころは確かめていない。 */
type DraftCommand = {
  readonly run: string;
  /** 出どころ。挙げていないか、挙げたパスが読んだコミットになければ null。 */
  readonly source: DraftSource | null;
  readonly reason: string;
};

/** 案の1つの検証。 */
export type DraftCheck = DraftCommand & { readonly name: string };

/** エージェントが返した、形を確かめた後の案。ファクトリーの仕上げの前。 */
export type AgentDraft = {
  readonly setup: readonly DraftCommand[];
  readonly checks: readonly DraftCheck[];
  readonly prTemplate: string | null;
  readonly protectedPaths: readonly string[];
  /** エージェントが入れなかったコマンドと、その理由。 */
  readonly excluded: readonly {
    readonly run: string;
    readonly reason: string;
  }[];
};

/**
 * 案に入れなかったコマンド。
 *
 * `agent` はエージェントが外したもので、`reason` は外した理由。
 * `factory` はシェルの記号を含むのでファクトリーが外したもので、`reason` はエージェントが入れた理由。
 */
type ExcludedCommand = {
  readonly by: "agent" | "factory";
  readonly run: string;
  readonly reason: string;
};

/** 人に見せる、仕上げた案。 */
export type ConfigDraft = {
  readonly setup: readonly DraftCommand[];
  readonly checks: readonly DraftCheck[];
  readonly prTemplate: string | null;
  readonly protectedPaths: readonly string[];
  readonly excluded: readonly ExcludedCommand[];
  /** 前の案にあり、この案にない検証の名前。前の案がなければ空。 */
  readonly removedChecks: readonly string[];
};

/** 人が承認した設定。リポジトリの `.afk-factory/config.json` の中身になる。 */
export type ApprovedConfig = {
  readonly setup: readonly string[];
  readonly checks: readonly {
    readonly name: string;
    readonly run: string;
  }[];
  readonly prTemplate: string | null;
  readonly protectedPaths: readonly string[];
};

// シェルが特別に扱う記号。含むコマンドは、エージェントの案に入れない(人が必要なら手で足す)。
// `~` は利用者のホームに展開され、worktree の外に届くので含める。グロブ(`*`、`?`、`[`、`]`、`{`、`}`)は含めない。
const SHELL_SYMBOLS = /[;&|$`<>()\\'"~]/;

/** コマンドが、シェルの記号を含むかを答える。 */
export function hasShellSymbols(command: string): boolean {
  return SHELL_SYMBOLS.test(command);
}

/**
 * エージェントの案を、人に見せる案に仕上げる。
 *
 * シェルの記号を含むコマンドは、入れなかったコマンドへ回す。
 * 出どころのパスが、読んだコミットのファイルになければ、出どころを出さない。
 * 前の案にあった検証が消えていれば、その名前を並べる。
 *
 * @param agent 形を確かめた、エージェントの案。
 * @param paths 読んだコミットで追跡しているファイルのパス。
 * @param previous 同じリポジトリの、前の試みの案。なければ null。
 * @returns 仕上げた案。
 */
export function finishDraft(
  agent: AgentDraft,
  paths: ReadonlySet<string>,
  previous: ConfigDraft | null,
): ConfigDraft {
  const moved: ExcludedCommand[] = [];
  const keep = <T extends DraftCommand>(commands: readonly T[]): T[] =>
    commands.flatMap((command) => {
      if (hasShellSymbols(command.run)) {
        moved.push({
          by: "factory",
          run: command.run,
          reason: command.reason,
        });
        return [];
      }
      const known = command.source !== null && paths.has(command.source.path);
      return [{ ...command, source: known ? command.source : null }];
    });
  const setup = keep(agent.setup);
  const checks = keep(agent.checks);
  const names = new Set(checks.map((check) => check.name));
  const byAgent = agent.excluded.map((command): ExcludedCommand => ({
    by: "agent",
    ...command,
  }));
  return {
    setup,
    checks,
    prTemplate: agent.prTemplate,
    protectedPaths: agent.protectedPaths,
    excluded: [...byAgent, ...moved],
    removedChecks:
      previous === null
        ? []
        : previous.checks
            .map((check) => check.name)
            .filter((name) => !names.has(name)),
  };
}
