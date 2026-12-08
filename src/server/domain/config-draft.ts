import { type ClaudeMdParts, finishClaudeMd } from "@/server/domain/claude-md";

/** リポジトリの設定のファイルの、リポジトリ直下からのパス。 */
export const CONFIG_PATH = ".afk-factory/config.json";

/**
 * 設定の案と、人が承認する設定の形の上限。
 * エージェントに渡す形(infrastructure)と、承認の本文の形(presentation)が、同じ値を読む。
 */
export const CONFIG_LIMITS = {
  setupCommands: 10,
  checkNameLength: 40,
  checks: 20,
  commandLength: 200,
  reasonLength: 300,
  pathLength: 200,
  keyLength: 100,
  protectedPaths: 20,
  excluded: 20,
  reviewPoints: 3,
  reviewPointLength: 200,
} as const;

// コマンドは、印字できる ASCII(0x20〜0x7E)だけにする。改行と制御文字を入れないため。
// 空白だけのコマンドも断るので、空白でない文字を1つ以上求める。
export const COMMAND_PATTERN = /^ *[\x21-\x7E][\x20-\x7E]*$/;
// 制御文字を含まない文。理由とパスは、日本語を許す。
export const NO_CONTROL_PATTERN = /^\P{Cc}+$/u;
// 検証の名前の文字。長さの上限は `CONFIG_LIMITS.checkNameLength` で、形と分けて掛ける。
// 長すぎることと、使えない文字を含むことを、承認の誤りで言い分けるため。
export const CHECK_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

/** 2つの承認した設定が、中身も並びも同じかを答える。 */
export function sameApprovedConfig(
  a: ApprovedConfig,
  b: ApprovedConfig,
): boolean {
  const sameList = (x: readonly string[], y: readonly string[]) =>
    x.length === y.length && x.every((value, index) => value === y[index]);
  return (
    a.prTemplate === b.prTemplate &&
    sameList(a.setup, b.setup) &&
    sameList(a.protectedPaths, b.protectedPaths) &&
    a.checks.length === b.checks.length &&
    a.checks.every(
      (check, index) =>
        check.name === b.checks[index]?.name &&
        check.run === b.checks[index]?.run,
    )
  );
}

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
  /** エージェントが、人に判断してほしいと挙げた点。確かめていない文である。 */
  readonly reviewPoints: readonly string[];
  /** `CLAUDE.md` の案の部品。足さないか、形に合わなければ null。 */
  readonly claudeMd: ClaudeMdParts | null;
};

/**
 * ファクトリーがコマンドを外した決まり。
 *
 * `shell_symbols` はシェルの記号を含むもの、`no_op` は何も確かめない検証(`isNoOpCheck`)。
 */
export const FACTORY_EXCLUSION_RULES = ["shell_symbols", "no_op"] as const;
export type FactoryExclusionRule = (typeof FACTORY_EXCLUSION_RULES)[number];

/**
 * 案に入れなかったコマンド。
 *
 * `agent` はエージェントが外したもので、`reason` は外した理由。
 * `factory` はファクトリーが `rule` の決まりで外したもので、`reason` はエージェントが入れた理由。
 */
type ExcludedCommand =
  | {
      readonly by: "agent";
      readonly run: string;
      readonly reason: string;
    }
  | {
      readonly by: "factory";
      readonly rule: FactoryExclusionRule;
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
  /** エージェントが、人に判断してほしいと挙げた点。確かめていない文である。 */
  readonly reviewPoints: readonly string[];
  /** 組み立てた `CLAUDE.md` の中身。足さないときは null。部品は持たない。 */
  readonly claudeMd: string | null;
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

// 最初の語だけで、何も確かめないと分かるコマンド。いつも通るか、文を出すだけである。`git status` も含める。
const NO_OP_PATTERN = /^ *(?:true|:|echo|printf|exit|git +status)(?: |$)/;
const GIT_DIFF_PATTERN = /^ *git +diff(?: |$)/;

/**
 * 検証のコマンドが、何も確かめないかを答える。
 *
 * ファクトリーは、作業ツリーがコミット済みできれいなことを確かめてから検証を流す。
 * そのため、作業ツリーと HEAD を比べる `git diff` と、`git status` は、いつも空の差分と状態を見る。
 * `git diff` は、`--` より前のオプションでない引数が、ないか `HEAD` だけのときに、何も確かめないとみなす。
 * `--` より後のパスは、比べる相手を変えないので見ない。`--no-index` は、2つのファイルを比べるので、何も確かめないとはみなさない。
 * 最初の語が `true`、`:`、`echo`、`printf`、`exit` のものは、いつも通るか、文を出すだけである。
 *
 * @param run 検証のコマンド。シェルの記号を含まないこと(`hasShellSymbols`)。
 */
export function isNoOpCheck(run: string): boolean {
  if (NO_OP_PATTERN.test(run)) return true;
  if (!GIT_DIFF_PATTERN.test(run)) return false;
  const args = run.trim().split(/ +/).slice(2);
  const end = args.indexOf("--");
  return (end === -1 ? args : args.slice(0, end)).every(
    (arg) => arg === "HEAD" || (arg.startsWith("-") && arg !== "--no-index"),
  );
}

/**
 * エージェントの案を、人に見せる案に仕上げる。
 *
 * シェルの記号を含むコマンドと、何も確かめない検証は、入れなかったコマンドへ回す。
 * 出どころのパスが、読んだコミットのファイルになければ、出どころを出さない。
 * 前の案にあった検証が消えていれば、その名前を並べる。
 * `CLAUDE.md` の部品は、確かめて組み立てた文にする(`finishClaudeMd`)。足さないときは null にする。
 *
 * @param agent 形を確かめた、エージェントの案。
 * @param paths 読んだコミットで追跡しているファイルのパス。
 * @param previous 同じリポジトリの、前の試みの案。なければ null。
 * @param repository 読むリポジトリの `owner/name`。`CLAUDE.md` の見出しに、owner を除いた名前を使う。
 * @returns 仕上げた案。
 */
export function finishDraft(
  agent: AgentDraft,
  paths: ReadonlySet<string>,
  previous: ConfigDraft | null,
  repository: string,
): ConfigDraft {
  const moved: ExcludedCommand[] = [];
  const keep = <T extends DraftCommand>(
    commands: readonly T[],
    isCheck: boolean,
  ): T[] =>
    commands.flatMap((command) => {
      const rule = exclusionRule(command.run, isCheck);
      if (rule !== null) {
        moved.push({
          by: "factory",
          rule,
          run: command.run,
          reason: command.reason,
        });
        return [];
      }
      const known = command.source !== null && paths.has(command.source.path);
      return [{ ...command, source: known ? command.source : null }];
    });
  const setup = keep(agent.setup, false);
  const checks = keep(agent.checks, true);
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
    reviewPoints: agent.reviewPoints,
    claudeMd: finishClaudeMd(
      agent.claudeMd,
      paths,
      repository.slice(repository.indexOf("/") + 1),
    ),
  };
}

/**
 * 仕上げた案が、検証なし(`no_checks`)の失敗になるかを答える。
 *
 * 検証が1つも残らず、シェルの記号で外したコマンドもないときに真になる。
 * シェルの記号で外したコマンドがあれば、人が承認のダイアログで手で足せるので、偽になる。
 */
export function isWithoutChecks(draft: ConfigDraft): boolean {
  return (
    draft.checks.length === 0 &&
    !draft.excluded.some(
      (command) => command.by === "factory" && command.rule === "shell_symbols",
    )
  );
}

// ファクトリーが外す決まり。外さなければ null。シェルの記号を先に見るので、`isNoOpCheck` には記号のないコマンドだけが渡る。
function exclusionRule(
  run: string,
  isCheck: boolean,
): FactoryExclusionRule | null {
  if (hasShellSymbols(run)) return "shell_symbols";
  return isCheck && isNoOpCheck(run) ? "no_op" : null;
}
