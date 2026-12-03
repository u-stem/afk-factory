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
  // XDG Base Directory の決まりに従い、相対パスの XDG_DATA_HOME は無視する。
  const xdgDataHome = env["XDG_DATA_HOME"];
  const dataHome =
    xdgDataHome !== undefined && isAbsolute(xdgDataHome)
      ? xdgDataHome
      : join(homeDirectory, ".local", "share");
  return join(dataHome, "afk-factory");
}

/** ファクトリーが作業に使うフォルダ。どれも絶対パス。 */
type FactoryDirs = {
  /** リポジトリの bare の複製を、`<owner>/<name>.git` に置く。 */
  readonly repos: string;
  /** 実行ごとの作業場所を、`<実行の ID>/` に置く。 */
  readonly runs: string;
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
 * - それ以外では、リポジトリの `data/` に置く。開発のサーバーが、普段使う複製と実行に触れないようにするため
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
        : join(repositoryRoot, "data");
  return {
    repos: join(base, "repos"),
    runs: join(base, "runs"),
    login: join(dataHome, "claude"),
    emptyGhConfig: join(base, "gh-empty"),
  };
}
