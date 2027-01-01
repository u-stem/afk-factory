import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * 置き場に残った、古い使い捨てのフォルダを消す。
 *
 * 前に動いていたサーバーが、使っている途中で落ちると、使い捨てのフォルダが残る。起動のときに、残りを片付ける。
 * 消すのは、名前の形が合い、実際のフォルダ(リンクではない)で、更新が `staleMs` より古いものだけである。
 * 開発のサーバーは、置き場を分け合うので、ほかのサーバーが今使っているフォルダを消さないよう、新しいものは残す。
 * 置き場そのものは消さない。置き場がリンクなら、先を辿らず、何もしない。
 *
 * @param dir 置き場の絶対パス。ないときは、本人だけが読み書きできる権限(0700)で作る。
 * @param options.names 使い捨てのフォルダの名前の形。
 * @param options.staleMs 残りと見なす古さ(ミリ秒)。
 * @param options.now 今の時刻。フォルダの古さを決める。
 */
export async function removeStaleFolders(
  dir: string,
  options: {
    readonly names: RegExp;
    readonly staleMs: number;
    readonly now: Date;
  },
): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await lstat(dir)).isDirectory()) return;
  for (const name of await readdir(dir)) {
    if (!options.names.test(name)) continue;
    const path = join(dir, name);
    // lstat は、リンクを辿らない。リンクは、フォルダとして数えない。
    const stat = await lstat(path);
    if (!stat.isDirectory()) continue;
    if (options.now.getTime() - stat.mtimeMs <= options.staleMs) continue;
    await rm(path, { recursive: true, force: true });
  }
}
