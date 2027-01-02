import { chmodSync, mkdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import { APP_NAME } from "@/server/domain/app-name";

/**
 * リポジトリの外の、ファクトリーのデータの置き場を返す。
 *
 * `git clean -fdx` や worktree の削除で消えないよう、リポジトリの外に置く。
 *
 * @param env 環境変数。`XDG_DATA_HOME` を読む。
 * @param homeDirectory ホームディレクトリの絶対パス。
 *     `XDG_DATA_HOME` がないか、絶対パスでないときの基準にする。
 * @returns `<XDG_DATA_HOME か ~/.local/share>/afktory` の絶対パス。
 */
export function resolveDataHome(
  env: Readonly<Record<string, string | undefined>>,
  homeDirectory: string,
): string {
  return join(userDataHome(env, homeDirectory), APP_NAME);
}

/**
 * 開発のサーバーの、データの置き場を返す。`resolveDataHome` の隣にある。
 *
 * @param env 環境変数。`XDG_DATA_HOME` を読む。
 * @param homeDirectory ホームディレクトリの絶対パス。
 */
export function resolveDevelopmentDataHome(
  env: Readonly<Record<string, string | undefined>>,
  homeDirectory: string,
): string {
  return join(userDataHome(env, homeDirectory), `${APP_NAME}-dev`);
}

// XDG Base Directory の決まりに従い、相対パスの XDG_DATA_HOME は無視する。
function userDataHome(
  env: Readonly<Record<string, string | undefined>>,
  homeDirectory: string,
): string {
  const xdgDataHome = env["XDG_DATA_HOME"];
  return xdgDataHome !== undefined && isAbsolute(xdgDataHome)
    ? xdgDataHome
    : join(homeDirectory, ".local", "share");
}

/** ファクトリーが作業に使うフォルダ。どれも絶対パス。 */
type FactoryDirs = {
  /** リポジトリの bare の複製を、`<owner>/<name>.git` に置く。 */
  readonly repos: string;
  /** 実行の場所を、`<実行の ID>/` に置く。 */
  readonly runs: string;
  /** 登録の前の確かめの、使い捨ての作業の場所を、確かめごとの `<ID>/` に置く。起動のときに空にする。 */
  readonly scratch: string;
  /** サーバー自身の一時ファイルを置く。OS の一時フォルダには、囲いの中のコマンドも書けるため(`privateTemp`)。 */
  readonly temp: string;
  /** 起動した子のプロセスの記録を、`<pid>.json` に置く。サーバーが強制終了で終わった後の起動が、残った子を止めるのに読む。 */
  readonly children: string;
  /** エージェントだけに使わせる、ファクトリー専用の `CLAUDE_CONFIG_DIR`。 */
  readonly login: string;
  /** エージェントの codex のログインを置く(`CODEX_HOME`)。利用者がふだん使う `~/.codex` とは分ける。 */
  readonly codexLogin: string;
  /** 囲いの中で動かすコマンドの、道具のキャッシュを置く。利用者のキャッシュに書かせないため。 */
  readonly cache: string;
  /** エージェントの `GH_CONFIG_DIR` に渡す、空のフォルダ。利用者の gh のログインを隠すため。 */
  readonly emptyGhConfig: string;
  /** 囲いの中の点検のコマンドに貸す gh のログインを、貸す間だけ、`<pid>-<時刻>-<ID>/` に置く。 */
  readonly lentGhLogin: string;
};

/**
 * ファクトリーが作業に使うフォルダの場所を決める。フォルダは作らない。
 *
 * - `AFKTORY_DATA_DIR` があれば、ログイン以外をその下に置く。相対パスはリポジトリ直下を基準にする
 * - `NODE_ENV` が `production` なら、リポジトリの外のデータの置き場に置く
 * - それ以外では、データの置き場の隣の `afktory-dev` に置く。開発のサーバーが、普段使う複製と実行に触れないようにするため
 * - 開発でも、リポジトリの中には置かない。実行の中のコマンドが、afktory のフォルダを親としてたどらないようにするため
 *   (mise が `mise.toml` を、モジュールの解決が `node_modules` を、tsc が `tsconfig` を、親のフォルダへさかのぼって探す。対象のリポジトリにない設定で検証が通ってしまう)
 * - ログインは、どの場合もデータの置き場に置く。開発と本番で、二度ログインせずに済むようにするため
 *
 * @param env 環境変数。`AFKTORY_DATA_DIR`、`NODE_ENV`、`XDG_DATA_HOME` を読む。
 *     空文字の `AFKTORY_DATA_DIR` は、ないものとみなす。
 * @param repositoryRoot リポジトリ直下の絶対パス。
 * @param homeDirectory ホームディレクトリの絶対パス。
 * @returns 各フォルダの絶対パス。
 */
export function resolveFactoryDirs(
  env: Readonly<Record<string, string | undefined>>,
  repositoryRoot: string,
  homeDirectory: string,
): FactoryDirs {
  const dataHome = resolveDataHome(env, homeDirectory);
  const configured = env["AFKTORY_DATA_DIR"];
  const base =
    configured !== undefined && configured !== ""
      ? resolve(repositoryRoot, configured)
      : env["NODE_ENV"] === "production"
        ? dataHome
        : resolveDevelopmentDataHome(env, homeDirectory);
  return {
    repos: join(base, "repos"),
    runs: join(base, "runs"),
    scratch: join(base, "scratch"),
    temp: join(base, "tmp"),
    children: join(base, "children"),
    cache: join(base, "cache"),
    login: join(dataHome, "claude"),
    codexLogin: join(dataHome, "codex"),
    emptyGhConfig: join(base, "gh-empty"),
    lentGhLogin: join(base, "gh-lent"),
  };
}

/**
 * ファクトリーが作業に使うフォルダを作り、本人だけが読み書きできるようにする。
 *
 * 複製と実行の中身を、ほかの利用者に読ませないため。
 * すでにあるフォルダも、権限を本人だけ(0700)に直す。前の版や手で作ったフォルダが、ゆるい権限のまま残らないようにするため。
 * claude のログインのフォルダは作らない。利用者が `claude auth login` で作る。
 * codex のものは作る。`codex login` は、ないフォルダを指すと失敗する(0.180.0 で確かめた)。
 *
 * @param dirs `resolveFactoryDirs` が決めたフォルダ。
 */
export function ensureFactoryDirs(
  dirs: ReturnType<typeof resolveFactoryDirs>,
): void {
  for (const dir of [
    dirs.repos,
    dirs.runs,
    dirs.scratch,
    dirs.temp,
    dirs.children,
    dirs.cache,
    dirs.emptyGhConfig,
    dirs.lentGhLogin,
    dirs.codexLogin,
  ]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
}
