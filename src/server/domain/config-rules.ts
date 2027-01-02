import { APP_NAME } from "@/server/domain/app-name";
import {
  COMMAND_LENGTH_LIMIT,
  COMMAND_PATTERN,
  hasShellSymbols,
} from "@/server/domain/command-rules";
import type { RunPlaceKind } from "@/server/domain/run-place";

/** リポジトリに置く、ファクトリーの設定のフォルダ。設定のファイルと、手法のファイルを置く。 */
export const CONFIG_DIR = `.${APP_NAME}`;

/** リポジトリの設定のファイルの、リポジトリ直下からのパス。画面と CLI の写しは `src/shared/config-path.ts` にある。 */
export const CONFIG_PATH = `${CONFIG_DIR}/config.json`;

/**
 * `workflowChanges` の値。ワークフローなど CI のファイルの変更を、push の前に止めるかを決める。
 *
 * `hold` は、承認したコミットでない限り止める。`allow` は、止めずに push する。省くと `hold` になる。
 * 値の SSOT は、この定数である。設定の読み方(`src/server/infrastructure/repo-config.ts`)が読む。
 */
export const WORKFLOW_CHANGES = ["hold", "allow"] as const;

/** `workflowChanges` の値。 */
export type WorkflowChanges = (typeof WORKFLOW_CHANGES)[number];

/**
 * CI のファイルの変更を、push の前に止めるかを答える。
 *
 * 設定のファイルは、準備で決めたコミット(PR を作る実行は着手のコミット、修正の実行は PR の基点)から読んだものを使う。エージェントが書き換えても、その実行の決まりは変わらない。
 * 初期設定のタスクは、設定のファイルがまだないので null で、止める。
 *
 * @param config 準備で決めたコミットから読んだ設定。なければ null。
 */
export function holdsWorkflowChanges(
  config: { readonly workflowChanges: WorkflowChanges } | null,
): boolean {
  return config?.workflowChanges !== "allow";
}

/**
 * 検証の `kind` の値。ファクトリーが、その検証に特別な扱いをするための印である。
 *
 * `format` は、整形の検証である。
 * 整形の検証が通らなくても、後ろの検証を流し続け、直させる問題に、後ろの失敗を一緒に載せる。
 * 整形の失敗だけを直させる回数は、直しの上限に数えない(`FIX_LIMITS.formatRounds`)。
 * 省くと、特別な扱いはない。
 * 値の SSOT は、この定数である。設定の読み方(`src/server/infrastructure/repo-config.ts`)が読む。
 */
export const CHECK_KINDS = ["format"] as const;

/** 検証の `kind` の値。 */
export type CheckKind = (typeof CHECK_KINDS)[number];

/**
 * `requires` の値。検証や準備のコマンドが要る、実行の場所の仕組みである。
 *
 * - `docker`: 実行を、Docker の入った VM の中で動かす
 * - `confinement`: コマンドを、利用者の認証とホームに届かない囲いの中で動かす。`docker` もあれば、実行は VM だけを使う
 *
 * 値の SSOT は、この定数である。設定の読み方(`src/server/infrastructure/repo-config.ts`)が読む。
 */
export const REPO_REQUIREMENTS = ["docker", "confinement"] as const;

/** Docker を使う初期設定が、サービスの定義を足してよいファイル。 */
export const COMPOSE_PATH = `${CONFIG_DIR}/compose.yaml`;

/** `requires` の値。 */
export type RepoRequirement = (typeof REPO_REQUIREMENTS)[number];

/**
 * 実行を、Docker の入った VM の中で動かすかを答える。
 *
 * @param config 準備で決めたコミットから読んだ設定。なければ null。
 */
export function needsDocker(
  config: {
    readonly requires?: readonly RepoRequirement[] | undefined;
  } | null,
): boolean {
  return config?.requires?.includes("docker") === true;
}

/**
 * 設定が、コマンドの囲いを求めているかを答える。
 *
 * @param config 決めたコミットから読んだ設定。なければ null。
 */
export function asksForConfinement(
  config: {
    readonly requires?: readonly RepoRequirement[] | undefined;
  } | null,
): boolean {
  return config?.requires?.includes("confinement") === true;
}

/**
 * 実行のコマンドを、囲いの中で動かすかを答える。Docker を使う実行は、VM が閉じ込めるので、囲いを使わない。
 *
 * @param config 準備で決めたコミットから読んだ設定。なければ null。
 */
export function needsConfinement(
  config: {
    readonly requires?: readonly RepoRequirement[] | undefined;
  } | null,
): boolean {
  return asksForConfinement(config) && !needsDocker(config);
}

/**
 * 実行のコマンドを動かす場所の種類を、設定から決める。
 *
 * @param config 準備で決めたコミットから読んだ設定。なければ null。
 */
export function placeKindOf(
  config: {
    readonly requires?: readonly RepoRequirement[] | undefined;
  } | null,
): RunPlaceKind {
  if (needsDocker(config)) return "sandbox";
  return needsConfinement(config) ? "confined" : "mac";
}

/**
 * 初期設定のタスクが書く設定の `requires`。書かせた設定の検証と、その実行の場所は、どちらもこの値から決める。
 *
 * Docker を使う設定にも囲いを入れる。実行は VM だけを使うが、点検は VM を使わずに Mac で動くため。
 *
 * @param docker Docker を使う初期設定か。
 */
export function setupRequirements(docker: boolean): readonly RepoRequirement[] {
  return docker ? ["docker", "confinement"] : ["confinement"];
}

/**
 * 設定の `requires` が、求める仕組みとちょうど同じかを答える。並びの順は問わない。
 *
 * @param config 確かめる設定。
 * @param expected 求める仕組み。
 */
export function requiresExactly(
  config: { readonly requires?: readonly RepoRequirement[] | undefined },
  expected: readonly RepoRequirement[],
): boolean {
  return REPO_REQUIREMENTS.every(
    (name) =>
      (config.requires?.includes(name) === true) === expected.includes(name),
  );
}

/**
 * 設定のファイルの形の上限。
 * 初期設定のタスクの検証(`configViolations`)と、本体の初期設定の skill が、同じ値を持つ。skill の数は、検査(`initial-setup-skill.medium.test.ts`)が、この値と突き合わせる。
 */
export const CONFIG_LIMITS = {
  setupCommands: 10,
  serviceCommands: 10,
  checkNameLength: 40,
  checks: 20,
  commandLength: COMMAND_LENGTH_LIMIT,
  pathLength: 200,
  protectedPaths: 20,
} as const;

// 制御文字を含まない文。パスは、日本語を許す。
const NO_CONTROL_PATTERN = /^\P{Cc}+$/u;
// 検証の名前の文字。長さの上限は `CONFIG_LIMITS.checkNameLength` で、形と分けて掛ける。
// 長すぎることと、使えない文字を含むことを、言い分けるため。
const CHECK_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * 検証の名前が、設定のファイルの決まり(長さと使える文字)に合うかを答える。
 *
 * 検証の名前は、リポジトリが書いた文なので、ファクトリーが書く文に写すときは、これに合うものだけを写す。
 * `configViolations` は、名前の誤りを、長すぎることと使えない文字を含むことに言い分けて挙げる。この関数は、合うか合わないかだけを答える。
 *
 * @param name 検証の名前。
 */
export function isCheckName(name: string): boolean {
  return (
    name.length <= CONFIG_LIMITS.checkNameLength &&
    CHECK_NAME_PATTERN.test(name)
  );
}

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
    | "too_many"
    | "must_be_hold";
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
 * エージェントが書いた設定が、上限と形の決まりを守っているかを確かめる。
 *
 * 決まりは、上限(`CONFIG_LIMITS`)と、コマンドの形(`COMMAND_PATTERN`)と、検証の名前の形と、パスの形と、シェルの記号を含むコマンドを断ること(`hasShellSymbols`)である。
 * `workflowChanges` を `allow` にすることも断る(`must_be_hold`)。エージェントが、自分の足す設定で、ワークフローの変更を止める決まりを緩めないため。
 * 記号を断るのは、記号でつないだ「何も確かめない検証」(`isNoOpCheck` が見るのは最初の語だけ)を、通さないためである。
 * 並びの上限を超えたときは、並びの位置に `too_many` を挙げ、並びの中の行も確かめる。
 *
 * @param config 読めた設定。
 * @returns 破った決まりの一覧。守っていれば空。設定の中身の文は含めず、位置と決まりの名前だけを持つ。
 */
export function configViolations(config: {
  readonly services?: readonly string[] | undefined;
  readonly setup: readonly string[];
  readonly checks: readonly { readonly name: string; readonly run: string }[];
  readonly mutation?: { readonly run: string } | undefined;
  readonly recording?: { readonly run: string } | undefined;
  readonly prTemplate: string | null;
  readonly protectedPaths: readonly string[];
  readonly workflowChanges: WorkflowChanges;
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
  const services = config.services ?? [];
  const lists = [
    ["services", services.length, CONFIG_LIMITS.serviceCommands],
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
  services.forEach((run, index) => add(`services.${index}`, commandRule(run)));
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
  if (config.mutation !== undefined) {
    add("mutation.run", commandRule(config.mutation.run));
  }
  if (config.recording !== undefined) {
    add("recording.run", commandRule(config.recording.run));
  }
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
  if (config.workflowChanges !== "hold") add("workflowChanges", "must_be_hold");
  return violations;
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
