import { chmodSync, mkdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

/**
 * リポジトリの外の、ファクトリーのデータの置き場を返す。
 *
 * `git clean -fdx` や worktree の削除で消えないよう、リポジトリの外に置く。
 *
 * @param env 環境変数。`XDG_DATA_HOME` を読む。
 * @param homeDirectory ホームディレクトリの絶対パス。
 *     `XDG_DATA_HOME` がないか、絶対パスでないときの基準にする。
 * @returns `<XDG_DATA_HOME か ~/.local/share>/afk-factory` の絶対パス。
 */
export function resolveDataHome(
  env: Readonly<Record<string, string | undefined>>,
  homeDirectory: string,
): string {
  return join(userDataHome(env, homeDirectory), "afk-factory");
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
  /** 実行ごとの作業場所を、`<実行の ID>/` に置く。 */
  readonly runs: string;
  /** 読むだけの実行ごとの作業場所を、`<実行の ID>/` に置く。 */
  readonly readOnly: string;
  /** エージェントだけに使わせる、ファクトリー専用の `CLAUDE_CONFIG_DIR`。 */
  readonly login: string;
  /** エージェントの `GH_CONFIG_DIR` に渡す、空のフォルダ。利用者の gh のログインを隠すため。 */
  readonly emptyGhConfig: string;
};

/**
 * ファクトリーが作業に使うフォルダの場所を決める。フォルダは作らない。
 *
 * - `AFK_FACTORY_DATA_DIR` があれば、ログイン以外をその下に置く。相対パスはリポジトリ直下を基準にする
 * - `NODE_ENV` が `production` なら、リポジトリの外のデータの置き場に置く
 * - それ以外では、データの置き場の隣の `afk-factory-dev` に置く。開発のサーバーが、普段使う複製と実行に触れないようにするため
 * - 開発でも、リポジトリの中には置かない。実行の中のコマンドが、afk-factory のフォルダを親としてたどらないようにするため
 *   (mise が `mise.toml` を、モジュールの解決が `node_modules` を、tsc が `tsconfig` を、親のフォルダへさかのぼって探す。対象のリポジトリにない設定で検証が通ってしまう)
 * - ログインは、どの場合もデータの置き場に置く。開発と本番で、二度ログインせずに済むようにするため
 *
 * @param env 環境変数。`AFK_FACTORY_DATA_DIR`、`NODE_ENV`、`XDG_DATA_HOME` を読む。
 *     空文字の `AFK_FACTORY_DATA_DIR` は、ないものとみなす。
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
  const configured = env["AFK_FACTORY_DATA_DIR"];
  const base =
    configured !== undefined && configured !== ""
      ? resolve(repositoryRoot, configured)
      : env["NODE_ENV"] === "production"
        ? dataHome
        : join(userDataHome(env, homeDirectory), "afk-factory-dev");
  return {
    repos: join(base, "repos"),
    runs: join(base, "runs"),
    readOnly: join(base, "read-only"),
    login: join(dataHome, "claude"),
    emptyGhConfig: join(base, "gh-empty"),
  };
}

/**
 * ファクトリーが作業に使うフォルダを作り、本人だけが読み書きできるようにする。
 *
 * 複製と実行の中身を、ほかの利用者に読ませないため。
 * すでにあるフォルダも、権限を本人だけ(0700)に直す。前の版や手で作ったフォルダが、ゆるい権限のまま残らないようにするため。
 * ログインのフォルダは作らない。利用者が `claude auth login` で作る。
 *
 * @param dirs `resolveFactoryDirs` が決めたフォルダ。
 */
export function ensureFactoryDirs(
  dirs: ReturnType<typeof resolveFactoryDirs>,
): void {
  for (const dir of [
    dirs.repos,
    dirs.runs,
    dirs.readOnly,
    dirs.emptyGhConfig,
  ]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
}
