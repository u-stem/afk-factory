import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { RunFolders } from "@/server/application/ports/run-folders";

// 実行の ID は UUID。ほかの形の値で、実行の場所の外を消さないよう確かめる。
const RUN_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 読むだけの実行の場所を、途中で残ったものとみなすまでの時間。
// 読むだけの実行の時間の上限は、設定で最大 60 分なので、準備と片付けの分を見込んでも、動いている実行の場所はこれより新しい。
const STALE_READ_ONLY_MS = 2 * 60 * 60 * 1000;

/**
 * 実行の場所を `rm` で消す `RunFolders` を作る。
 *
 * @param options `runsDir` は、実行ごとの場所を置くフォルダの絶対パス。
 * @returns 実行の場所の ports。UUID の形でない ID には、パスを返さず、何も消さずに例外を投げる。
 */
export function createRunFolders(options: {
  readonly runsDir: string;
}): RunFolders {
  const path = (runId: string) => {
    if (!RUN_ID.test(runId)) throw new Error(`Invalid run id: ${runId}`);
    return join(options.runsDir, runId);
  };
  return {
    path,
    async remove(runId) {
      await rm(path(runId), { recursive: true, force: true });
    },
  };
}

/**
 * 読むだけの実行の場所のうち、途中で残って古くなったものを消す。
 *
 * 開発用のサーバーは、いくつ起動しても同じデータの置き場を使うので、ほかのサーバーが動かしている実行の場所を消さないよう、変更の時刻が 2 時間より前のものだけを消す。
 * 消すのは、名前が実行の ID の形をしたフォルダだけである。ファイルとシンボリックリンクには触れない。
 * 残った worktree の git の記録は、ここでは片付けない。次の `removeWorktree` が流す `worktree prune` が片付ける。
 *
 * @param options `dir` は、読むだけの実行の場所を置くフォルダの絶対パス。なければ何もしない。`now` は、古さを測る基準の時刻。
 */
export function removeStaleReadOnlyFolders(options: {
  readonly dir: string;
  readonly now: Date;
}): void {
  if (!existsSync(options.dir)) return;
  for (const name of readdirSync(options.dir)) {
    if (!RUN_ID.test(name)) continue;
    const path = join(options.dir, name);
    // 一覧を読んだ後に、その実行が自分の場所を消していれば、何もしない。
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats?.isDirectory() !== true) continue;
    if (options.now.getTime() - stats.mtimeMs <= STALE_READ_ONLY_MS) continue;
    rmSync(path, { recursive: true, force: true });
  }
}
