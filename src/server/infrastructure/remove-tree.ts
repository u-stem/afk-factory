import { chmod, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

// フォルダと、その中のフォルダを、中身を消せるようにする。リンクの先には触れない。
async function openFolders(folder: string): Promise<void> {
  await chmod(folder, 0o700);
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) await openFolders(join(folder, entry.name));
  }
}

/**
 * フォルダを、中身ごと消す。なければ、何もしない。
 *
 * Go は、取り寄せたモジュールのフォルダを書けないようにするので、消せなければ、書けるようにしてからもう1度消す。
 * 作業のコマンドが書いたフォルダは、`rm` ではなく、これで消す。
 *
 * @param folder 消すフォルダの絶対パス。
 * @throws 書けるようにしても、消せないとき。
 */
export async function removeTree(folder: string): Promise<void> {
  const options = { recursive: true, force: true };
  try {
    await rm(folder, options);
  } catch {
    await openFolders(folder);
    await rm(folder, options);
  }
}
