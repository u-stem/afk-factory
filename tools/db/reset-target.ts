/**
 * `bun run db:reset` が、その DB を消してよいかの判断。
 */

import { isAbsolute, join, relative } from "node:path";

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
