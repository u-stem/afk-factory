import { isAbsolute, join, resolve } from "node:path";

const IN_MEMORY = ":memory:";

/**
 * サーバーが使う DB の場所を決める。
 *
 * - `DATABASE_PATH` があれば、それを使う。相対パスはリポジトリ直下を基準にする
 * - `NODE_ENV` が `production` なら、リポジトリの外のデータの置き場に置く。
 *   `git clean -fdx` や worktree の削除で消えないようにするため
 * - それ以外では、リポジトリの `data/` に開発用の DB を置く。
 *   作業ブランチのマイグレーションが、普段使う DB に当たらないようにするため
 *
 * @param env 環境変数。`DATABASE_PATH`、`NODE_ENV`、`XDG_DATA_HOME` を読む。
 *     空文字の値は、ないものとみなす。
 * @param repositoryRoot リポジトリ直下の絶対パス。
 * @param homeDirectory ホームディレクトリの絶対パス。
 *     `XDG_DATA_HOME` がないか、絶対パスでないときの基準にする。
 * @returns DB のファイルの絶対パスか、`:memory:`。
 */
export function resolveDatabasePath(
  env: Readonly<Record<string, string | undefined>>,
  repositoryRoot: string,
  homeDirectory: string,
): string {
  const configured = env["DATABASE_PATH"];
  if (configured !== undefined && configured !== "") {
    return configured === IN_MEMORY
      ? configured
      : resolve(repositoryRoot, configured);
  }
  if (env["NODE_ENV"] !== "production") {
    return join(repositoryRoot, "data", "afk-factory.dev.db");
  }
  // XDG Base Directory の決まりに従い、相対パスの XDG_DATA_HOME は無視する。
  const xdgDataHome = env["XDG_DATA_HOME"];
  const dataHome =
    xdgDataHome !== undefined && isAbsolute(xdgDataHome)
      ? xdgDataHome
      : join(homeDirectory, ".local", "share");
  return join(dataHome, "afk-factory", "afk-factory.db");
}
