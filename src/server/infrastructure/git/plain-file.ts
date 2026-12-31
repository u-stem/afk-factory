import { constants } from "node:fs";
import { open } from "node:fs/promises";

/**
 * 作業のコマンドが書き換えられるファイルを読む。
 *
 * リンクはたどらない。名前付きパイプに替わっていても、書く相手を待たない。待つと、サーバーの全体が止まる。
 *
 * @param path ファイルの絶対パス。
 * @returns 中身。なければ undefined。
 * @throws ふつうのファイルでないか、読めなければ。
 */
export async function readPlainFile(path: string): Promise<Buffer | undefined> {
  const flags =
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const file = await open(path, flags).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  });
  if (file === undefined) return undefined;
  try {
    if (!(await file.stat()).isFile()) {
      throw new Error(`${path} is not a plain file`);
    }
    return await file.readFile();
  } finally {
    await file.close();
  }
}
