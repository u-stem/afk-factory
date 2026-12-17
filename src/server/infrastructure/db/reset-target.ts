/**
 * `bun run db:reset` が、その DB を消してよいかの判断。
 *
 * `tools/db/reset.ts` が消す前に確かめ、`main.ts` が作り直し方を示すかを決めるのに使う。
 * `main.ts` は `tools/` を import できないので、ここに置く。
 */

import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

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
  // `..foo.db` のような名前は data/ の中なので、`..` だけの要素で始まるときに限って外とみなす。
  const inside = relative(dataFolder, path);
  if (
    inside === "" ||
    inside === ".." ||
    inside.startsWith(`..${sep}`) ||
    isAbsolute(inside)
  ) {
    return `Refusing to reset ${path}: only files inside ${dataFolder} can be reset`;
  }
  return undefined;
}

// シンボリックリンクをたどった先の場所を返す。ファイル自身がリンクなら、それもたどる。
// まだないファイルやフォルダの分は、いちばん近くにある親をたどった先に、そのままつなぐ。
// 途中に切れたリンクがあれば undefined を返す。そのまま進むと、後の mkdirSync で失敗するため。
function realLocation(path: string): string | undefined {
  if (lstatSync(path, { throwIfNoEntry: false }) === undefined) {
    const parent = realLocation(dirname(path));
    return parent === undefined ? undefined : join(parent, basename(path));
  }
  // existsSync はリンクをたどるので、切れたリンクでは false になる。
  return existsSync(path) ? realpathSync(path) : undefined;
}

/**
 * `resetRefusal` に加えて、シンボリックリンクをたどった先でも確かめる。
 *
 * `data/` や DB のファイル自身がリンクで、普段使う DB を指していることがあるため。
 * 途中に切れたリンクがあるときと、パスをたどれないときも断る。例外は投げない。
 * パスをたどれないときの断る理由には、エラーのメッセージを載せず、エラーコードだけを載せる。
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
  const refusal = resetRefusal(env, repositoryRoot, path);
  if (refusal !== undefined) return refusal;
  let real: string | undefined;
  let realRoot: string;
  try {
    real = realLocation(path);
    realRoot = realpathSync(repositoryRoot);
  } catch (error) {
    // ファイルをフォルダとして使うパス（ENOTDIR）、リンクの輪（ELOOP）、読めないフォルダ（EACCES）など。
    // 投げたままだと、main.ts と db:reset が理由のないスタックトレースで落ちるので、断る理由にする。
    return `Refusing to reset ${path}: the path cannot be resolved (${resolutionFailure(error)})`;
  }
  if (real === undefined) {
    return `Refusing to reset ${path}: it goes through a broken symbolic link`;
  }
  return resetRefusal(env, realRoot, real);
}

/**
 * パスをたどれなかったときの理由を、短い言葉で返す。
 *
 * エラーのメッセージはパスを繰り返すので、断る理由にはエラーコードだけを載せる。
 *
 * @param error パスをたどる途中で投げられた値。
 * @returns `ENOTDIR` のようなエラーコード。コードがなければ `unknown error`。
 */
export function resolutionFailure(error: unknown): string {
  return error instanceof Error &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : "unknown error";
}
