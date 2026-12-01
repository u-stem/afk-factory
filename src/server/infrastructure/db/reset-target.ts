/**
 * `bun run db:reset` が、その DB を消してよいかの判断。
 *
 * `tools/db/reset.ts` が消す前に確かめ、`main.ts` が作り直し方を示すかを決めるのに使う。
 */

import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";

const IN_MEMORY = ":memory:";

/**
 * DB を作り直してはいけない理由を返す。
 *
 * 作り直してよいのは、リポジトリの `data/` の中のファイルだけである。
 * 普段使う DB や、`DATABASE_PATH` で指した外の場所は、消さないようにするため。
 *
 * @param env 環境変数。`NODE_ENV` を読む。
 * @param repositoryRoot リポジトリ直下の絶対パス。
 * @param path `resolveDatabasePath` が決めた DB の場所。
 * @returns 断る理由の英語のメッセージ。作り直してよいときは undefined。
 */
export function resetRefusal(
  env: Readonly<Record<string, string | undefined>>,
  repositoryRoot: string,
  path: string,
): string | undefined {
  if (env["NODE_ENV"] === "production") {
    return "Refusing to reset the database: NODE_ENV is production";
  }
  if (path === IN_MEMORY) {
    return "Refusing to reset the database: it is in memory (DATABASE_PATH=:memory:)";
  }
  const dataFolder = join(repositoryRoot, "data");
  // relative は両方を正規化するので、`..` で data/ の外に出るパスも外として扱える。
  const inside = relative(dataFolder, path);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    return `Refusing to reset ${path}: only files inside ${dataFolder} can be reset`;
  }
  return undefined;
}

// シンボリックリンクをたどった先の場所を返す。
// まだないフォルダの分は、いちばん近くにある親をたどった先に、そのままつなぐ。
function realLocation(path: string): string {
  const parent = dirname(path);
  if (existsSync(parent)) return join(realpathSync(parent), basename(path));
  return join(realLocation(parent), basename(path));
}

/**
 * `resetRefusal` に加えて、シンボリックリンクをたどった先でも確かめる。
 *
 * `data/` がリンクで、普段使う DB のフォルダを指していることがあるため。
 *
 * @param env 環境変数。`NODE_ENV` を読む。
 * @param repositoryRoot リポジトリ直下の絶対パス。
 * @param path `resolveDatabasePath` が決めた DB の場所。
 * @returns 断る理由の英語のメッセージ。作り直してよいときは undefined。
 */
export function resetRefusalOnDisk(
  env: Readonly<Record<string, string | undefined>>,
  repositoryRoot: string,
  path: string,
): string | undefined {
  return (
    resetRefusal(env, repositoryRoot, path) ??
    resetRefusal(env, realpathSync(repositoryRoot), realLocation(path))
  );
}
