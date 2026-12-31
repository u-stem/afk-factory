import { constants } from "node:fs";
import { type FileHandle, open, utimes, writeFile } from "node:fs/promises";

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

// 作業のコマンドが書き換えられるファイルを開き、`use` に渡して、閉じる。なければ undefined。
// リンクはたどらない。名前付きパイプに替わっていても、書く相手を待たない。待つと、サーバーの全体が止まる。
async function withPlainFile<T>(
  path: string,
  use: (file: FileHandle, modifiedAt: Date) => Promise<T>,
): Promise<T | undefined> {
  const flags =
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const file = await open(path, flags).catch((error: unknown) => {
    if (isMissing(error)) return undefined;
    throw error;
  });
  if (file === undefined) return undefined;
  try {
    const stats = await file.stat();
    if (stats.isDirectory()) return undefined;
    if (!stats.isFile()) throw new Error(`${path} is not a plain file`);
    return await use(file, stats.mtime);
  } finally {
    await file.close();
  }
}

/**
 * 作業のコマンドが書き換えられるファイルを読む。リンクはたどらず、名前付きパイプでは待たない。
 *
 * @param path ファイルの絶対パス。
 * @returns 中身。なければ undefined。フォルダか、途中のフォルダがファイルに替わっているときも、ないものとする。
 * @throws ふつうのファイルでないか、読めなければ。
 */
export function readPlainFile(path: string): Promise<Buffer | undefined> {
  return withPlainFile(path, (file) => file.readFile());
}

/**
 * 作業のコマンドが書き換えられるファイルを、更新時刻と一緒に写す。なければ、写さない。
 *
 * git は、索引の更新時刻より新しいファイルの中身を読み直す。写しの時刻が進むと、索引を書いたのと同じ秒の変更を見落とす。
 *
 * @param from 写す元の絶対パス。
 * @param to 写す先の絶対パス。フォルダはあること。
 * @throws ふつうのファイルでないか、読めないか、書けなければ。
 */
export async function copyPlainFile(from: string, to: string): Promise<void> {
  await withPlainFile(from, async (file, modifiedAt) => {
    await writeFile(to, await file.readFile());
    await utimes(to, modifiedAt, modifiedAt);
  });
}
