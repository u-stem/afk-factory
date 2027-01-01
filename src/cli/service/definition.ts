import { isAbsolute, join, resolve } from "node:path";

import { usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { isXmlText } from "@/cli/service/plist";
import { APP_NAME } from "@/shared/app-name";

/** サービスが動かすサーバーの入口。`bun start` と同じファイルで、作業のフォルダからの相対パスで書く。 */
export const SERVER_ENTRY = "src/server/main.ts";

/**
 * サーバーの既定のポート。`bun start` と同じ。
 * `src/server/infrastructure/listen-port.ts` の `PRODUCTION_PORT` の写しで、食い違いは `definition-parity.small.test.ts` が見つける。
 */
export const DEFAULT_PORT = 23500;

// 場所を指す変数。サービスには、シェルの設定が渡らないので、書かないと、別の場所を見る。
// 絶対パスでなければ、サービスでは意味を持たないので、写さない。
const PATH_VARIABLES = [
  "XDG_DATA_HOME",
  "XDG_CONFIG_HOME",
  "GH_CONFIG_DIR",
] as const;

// インストールのシェルから、写す変数。言語の設定と、場所を指す変数である。
const COPIED = ["LANG", ...PATH_VARIABLES] as const;

/**
 * サービスの定義が、インストールのシェルから運ぶ変数の名前。`PATH` と、`LANG` と、場所を指す変数である。
 * 更新の job も、これだけを運ぶ。ほかの変数は、サーバーのためのものか、秘密の値を持ちうる。
 */
const CARRIED = ["PATH", ...COPIED] as const;

function isPathVariable(name: string): boolean {
  return PATH_VARIABLES.some((variable) => variable === name);
}

/**
 * シェルにあっても、写さない変数と、代わりに使うオプション。
 *
 * 場所とポートは、取り違えると、別のサーバーに触れる。オプションで、はっきり渡させる。
 */
const FLAG_ONLY = [
  { name: "DATABASE_PATH", flag: "--database" },
  { name: "AFKTORY_DATA_DIR", flag: "--data-dir" },
  { name: "PORT", flag: "--port" },
] as const;

/** 写さない変数。シェルにあっても、plist には、決して書かない。サービスは gh のログインを使う。 */
const TOKENS = ["GH_TOKEN", "GITHUB_TOKEN", "ANTHROPIC_API_KEY"] as const;

/** `install` の場所と、ポートのオプション。値は、書かれたままの文字列。 */
export type InstallFlags = {
  readonly database: string | undefined;
  readonly dataDir: string | undefined;
  readonly port: string | undefined;
};

/** `planEnvironment` の結果。 */
export type EnvironmentPlan = {
  /** サービスに書く PATH。`environment` の `PATH` と同じ。 */
  readonly path: string;
  /** plist の `EnvironmentVariables` に書く、すべて。 */
  readonly environment: Readonly<Record<string, string>>;
  /** シェルにあったが、写さなかったトークンの名前。 */
  readonly notCopiedTokens: readonly string[];
  /** シェルにあったが、絶対パスでないので写さなかった変数の名前。 */
  readonly notCopiedRelative: readonly string[];
  /** シェルにあったが、オプションを付けなかったので写さなかった変数と、代わりに使うオプション。 */
  readonly notCopiedWithoutFlag: readonly {
    readonly name: string;
    readonly flag: string;
  }[];
  /** PATH から除いた、空の要素と相対パスの要素の数。 */
  readonly droppedPathEntries: number;
};

// PATH から、空の要素と相対パスの要素を除く。サービスの中では、作業のフォルダの下を指してしまう。
function cleanPath(path: string): { path: string; dropped: number } {
  const entries = path.split(":");
  const kept = entries.filter((entry) => isAbsolute(entry));
  return { path: kept.join(":"), dropped: entries.length - kept.length };
}

function valueOf(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

/**
 * ポートの文字列を読む。サーバーの `PORT` の読み方と同じ形で、0 は受けない。
 *
 * @param text 書かれたポート。
 * @returns 1 から 65535 の整数。読めなければ undefined。
 */
export function parsePort(text: string): number | undefined {
  if (!/^[1-9]\d{0,4}$/.test(text)) return undefined;
  const port = Number(text);
  return port <= 65535 ? port : undefined;
}

// 絶対パスで、XML に書ける値だけを受ける。
function absolutePath(flag: string, value: string): string {
  if (!isAbsolute(value)) {
    throw usageError(
      `${flag} は絶対パスで指定してください: ${excerpt(value)}`,
      "サービスは、このシェルとは別の場所から動くので、相対パスの基準が変わります。",
    );
  }
  if (!isXmlText(value)) {
    throw usageError(`${flag} に、使えない文字があります: ${excerpt(value)}`);
  }
  return value;
}

function locationFlags(flags: InstallFlags): Record<string, string> {
  const { database, dataDir } = flags;
  if (database === undefined && dataDir === undefined) return {};
  if (database === undefined || dataDir === undefined) {
    throw usageError(
      "--database と --data-dir は、一緒に指定してください。",
      "片方だけだと、サーバーは起動しません。どちらも指定しなければ、初めて入れるときは既定の保存先を、入れ直すときは今の保存先を使います。",
    );
  }
  return {
    DATABASE_PATH: absolutePath("--database", database),
    AFKTORY_DATA_DIR: absolutePath("--data-dir", dataDir),
  };
}

function portFlag(flags: InstallFlags): Record<string, string> {
  if (flags.port === undefined) return {};
  const port = parsePort(flags.port);
  if (port === undefined) {
    throw usageError(
      `--port は 1 から 65535 の整数で指定してください: ${excerpt(flags.port)}`,
    );
  }
  return { PORT: String(port) };
}

/**
 * サービスに書く環境変数を決める。
 *
 * - `NODE_ENV=production` を、いつも書く。書き忘れると、開発のモードで別の DB を使う
 * - `PATH` は、インストールしたシェルのものを写す。launchd は、シェルの設定を読まず、PATH は最小である
 * - `LANG` と、データと設定の場所の変数(`XDG_DATA_HOME`、`XDG_CONFIG_HOME`、`GH_CONFIG_DIR`)は、あれば写す
 * - `DATABASE_PATH` と `AFKTORY_DATA_DIR` は、オプションで渡したときだけ書く。シェルの値は、写さない
 * - `PORT` は、オプションで渡したときだけ書く
 * - トークン(`GH_TOKEN`、`GITHUB_TOKEN`、`ANTHROPIC_API_KEY`)は、書かない
 *
 * @param env インストールしたシェルの環境変数。
 * @param flags 場所とポートのオプション。
 * @returns 書く環境変数と、写さなかったものの名前。
 * @throws {CliError} オプションの組み合わせか値が誤っているとき、PATH がないとき、XML に書けない文字があるとき。
 */
export function planEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  flags: InstallFlags,
): EnvironmentPlan {
  const given = valueOf(env, "PATH");
  if (given === undefined) {
    throw usageError(
      "PATH が空です。",
      "claude、gh、git を見つけられる PATH のシェルで、実行してください。",
    );
  }
  // 要素を除く前に調べる。書けない文字を含む要素が、黙って消えないように。
  if (!isXmlText(given)) {
    throw usageError(
      "PATH に、サービスの定義に書けない文字があります。",
      "制御文字を含まない値にして、もう一度実行してください。",
    );
  }
  const cleaned = cleanPath(given);
  if (cleaned.path === "") {
    throw usageError(
      "PATH に、絶対パスの要素がありません。",
      "claude、gh、git を見つけられる PATH のシェルで、実行してください。",
    );
  }
  const { path } = cleaned;
  const environment: Record<string, string> = {
    NODE_ENV: "production",
    PATH: path,
  };
  const notCopiedRelative: string[] = [];
  for (const name of COPIED) {
    const value = valueOf(env, name);
    if (value === undefined) continue;
    if (isPathVariable(name) && !isAbsolute(value)) {
      notCopiedRelative.push(name);
      continue;
    }
    environment[name] = value;
  }
  for (const [name, value] of Object.entries(environment)) {
    if (!isXmlText(value)) {
      throw usageError(
        `${name} に、サービスの定義に書けない文字があります。`,
        "制御文字を含まない値にして、もう一度実行してください。",
      );
    }
  }
  Object.assign(environment, locationFlags(flags), portFlag(flags));
  return {
    path,
    environment,
    notCopiedTokens: TOKENS.filter((name) => valueOf(env, name) !== undefined),
    notCopiedRelative,
    notCopiedWithoutFlag: FLAG_ONLY.filter(
      ({ name }) =>
        valueOf(env, name) !== undefined && environment[name] === undefined,
    ),
    droppedPathEntries: cleaned.dropped,
  };
}

/**
 * サービスの定義の環境から、更新の job に運ぶ変数だけを取り出す。
 *
 * `NODE_ENV`、`DATABASE_PATH`、`AFKTORY_DATA_DIR`、`PORT` は、サーバーを動かすためのもので、取り出さない。
 * トークンは、定義に書かない(`TOKENS`)が、手で書き足されていても、取り出さない。
 * job は、gh のログインを、`GH_CONFIG_DIR` と `XDG_CONFIG_HOME` の指す設定で使う。
 *
 * @param environment サービスの定義の `EnvironmentVariables`。
 * @returns job の plist に書く環境変数。
 */
export function carriedEnvironment(
  environment: Readonly<Record<string, string>>,
): Record<string, string> {
  const carried: Record<string, string> = {};
  for (const name of CARRIED) {
    const value = environment[name];
    if (value !== undefined) carried[name] = value;
  }
  return carried;
}

/**
 * 環境変数から、リポジトリの外のデータの置き場を求める。
 *
 * サーバーの `resolveDataHome` の写しで、食い違いは `definition-parity.small.test.ts` と `access-key-parity.medium.test.ts` が見つける。
 *
 * @param environment `XDG_DATA_HOME` を読む。
 * @param home ホームフォルダの絶対パス。
 */
export function dataHomeOf(
  environment: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  const xdg = valueOf(environment, "XDG_DATA_HOME");
  return join(
    xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, ".local", "share"),
    APP_NAME,
  );
}

/** サーバーが使う場所。 */
export type Locations = {
  readonly database: string;
  /** `repos/`、`runs/` などを置くフォルダ。 */
  readonly dataDir: string;
  /** ファクトリー専用の Claude のログインのフォルダ。 */
  readonly login: string;
  readonly port: number;
};

/**
 * サービスの環境変数から、サーバーが使う場所を求める。
 *
 * サーバーの本番モードの決め方(`resolveDatabasePath`、`resolveFactoryDirs`)の写しで、食い違いは `definition-parity.small.test.ts` が見つける。
 * ホームの下の既定の場所は、`XDG_DATA_HOME` が絶対パスならその下、そうでなければ `~/.local/share` の下の `afktory` である。
 *
 * @param environment サービスの環境変数。
 * @param root チェックアウトの絶対パス。相対パスの基準になる。
 * @param home ホームフォルダの絶対パス。
 */
export function locationsOf(
  environment: Readonly<Record<string, string | undefined>>,
  root: string,
  home: string,
): Locations {
  const dataHome = dataHomeOf(environment, home);
  const database = valueOf(environment, "DATABASE_PATH");
  const dataDir = valueOf(environment, "AFKTORY_DATA_DIR");
  const port = valueOf(environment, "PORT");
  return {
    database:
      database === undefined
        ? join(dataHome, `${APP_NAME}.db`)
        : resolve(root, database),
    dataDir: dataDir === undefined ? dataHome : resolve(root, dataDir),
    login: join(dataHome, "claude"),
    port: (port === undefined ? undefined : parsePort(port)) ?? DEFAULT_PORT,
  };
}

/**
 * 付けなかった場所とポートのオプションを、入っている定義の値で埋める。
 *
 * 付けないまま入れ直すと値が変わるものだけを埋める。黙って別の DB で動き、タスクが消えたように見えるのを防ぐため。
 * 変わらないものは埋めない。既定のまま入れた定義に、場所を書き足さないため。
 *
 * @param flags 付けられたオプション。
 * @param installed 入っている定義で、サーバーが使う場所。
 * @param next `flags` のまま入れ直すと、サーバーが使う場所。
 * @returns 入れ直しに使うオプション。埋めるものがなければ、`flags` と同じ値になる。
 */
export function keepPlaces(
  flags: InstallFlags,
  installed: Locations,
  next: Locations,
): InstallFlags {
  const placesGiven =
    flags.database !== undefined || flags.dataDir !== undefined;
  const placesMove =
    installed.database !== next.database || installed.dataDir !== next.dataDir;
  const portMoves = installed.port !== next.port;
  return {
    ...(placesGiven || !placesMove
      ? { database: flags.database, dataDir: flags.dataDir }
      : { database: installed.database, dataDir: installed.dataDir }),
    port: flags.port ?? (portMoves ? String(installed.port) : undefined),
  };
}
