import { type ClaudeMdParts, finishClaudeMd } from "@/server/domain/claude-md";
import {
  COMMAND_LENGTH_LIMIT,
  COMMAND_PATTERN,
  hasShellSymbols,
} from "@/server/domain/command-rules";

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
  commandLength: COMMAND_LENGTH_LIMIT,
  reasonLength: 300,
  pathLength: 200,
  keyLength: 100,
  protectedPaths: 20,
  excluded: 20,
  reviewPoints: 3,
  reviewPointLength: 200,
} as const;

// 制御文字を含まない文。理由とパスは、日本語を許す。
export const NO_CONTROL_PATTERN = /^\P{Cc}+$/u;
// 検証の名前の文字。長さの上限は `CONFIG_LIMITS.checkNameLength` で、形と分けて掛ける。
// 長すぎることと、使えない文字を含むことを、承認の誤りで言い分けるため。
export const CHECK_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

/** エージェントが書いた設定が破った決まり1つ。`field` は、設定の中の位置(例: `checks.0.run`)。 */
export type ConfigViolation = {
  readonly field: string;
  readonly rule:
    | "too_long"
    | "invalid_command"
    | "shell_symbols"
    | "invalid_name"
    | "duplicate_name"
    | "invalid_path"
    | "too_many";
  /** `too_many` のときの、並びの上限。 */
  readonly max?: number;
};

// コマンド1つの決まり。長さ、形(印字できる ASCII の1行)、シェルの記号の順に見て、最初に破ったものを返す。
function commandRule(run: string): ConfigViolation["rule"] | null {
  if (run.length > CONFIG_LIMITS.commandLength) return "too_long";
  if (!COMMAND_PATTERN.test(run)) return "invalid_command";
  return hasShellSymbols(run) ? "shell_symbols" : null;
}

/**
 * エージェントが書いた設定が、人が承認する設定と同じ上限と形を守っているかを確かめる。
 *
 * 決まりは、リポジトリの準備の承認が掛けるもの(`CONFIG_LIMITS`、`COMMAND_PATTERN`、`CHECK_NAME_PATTERN`、`NO_CONTROL_PATTERN`)と同じである。
 * 加えて、シェルの記号を含むコマンドを断る(`hasShellSymbols`)。人が承認した設定は記号を含んでよいが、エージェントが書いた設定は、
 * 記号でつないだ「何も確かめない検証」(`isNoOpCheck` が見るのは最初の語だけ)を、通さないためである。
 * 並びの上限を超えたときは、並びの位置に `too_many` を挙げ、並びの中の行も確かめる。
 *
 * @param config 読めた設定。
 * @returns 破った決まりの一覧。守っていれば空。設定の中身の文は含めず、位置と決まりの名前だけを持つ。
 */
export function configViolations(config: {
  readonly setup: readonly string[];
  readonly checks: readonly { readonly name: string; readonly run: string }[];
  readonly prTemplate: string | null;
  readonly protectedPaths: readonly string[];
}): readonly ConfigViolation[] {
  const violations: ConfigViolation[] = [];
  const add = (
    field: string,
    rule: ConfigViolation["rule"] | null,
    max?: number,
  ) => {
    if (rule !== null) {
      violations.push(
        max === undefined ? { field, rule } : { field, rule, max },
      );
    }
  };
  const lists = [
    ["setup", config.setup.length, CONFIG_LIMITS.setupCommands],
    ["checks", config.checks.length, CONFIG_LIMITS.checks],
    [
      "protectedPaths",
      config.protectedPaths.length,
      CONFIG_LIMITS.protectedPaths,
    ],
  ] as const;
  for (const [field, length, max] of lists) {
    if (length > max) add(field, "too_many", max);
  }
  config.setup.forEach((run, index) => add(`setup.${index}`, commandRule(run)));
  const names = new Set<string>();
  config.checks.forEach(({ name, run }, index) => {
    const at = `checks.${index}`;
    if (name.length > CONFIG_LIMITS.checkNameLength) {
      add(`${at}.name`, "too_long");
    } else if (!CHECK_NAME_PATTERN.test(name)) {
      add(`${at}.name`, "invalid_name");
    } else if (names.has(name)) {
      add(`${at}.name`, "duplicate_name");
    }
    names.add(name);
    add(`${at}.run`, commandRule(run));
  });
  const paths = [
    ...(config.prTemplate === null
      ? []
      : [["prTemplate", config.prTemplate] as const]),
    ...config.protectedPaths.map(
      (path, index) => [`protectedPaths.${index}`, path] as const,
    ),
  ];
  for (const [field, path] of paths) {
    if (path.length > CONFIG_LIMITS.pathLength) add(field, "too_long");
    else if (!NO_CONTROL_PATTERN.test(path)) add(field, "invalid_path");
  }
  return violations;
}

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
