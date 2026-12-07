import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { RunFolders } from "@/server/application/ports/run-folders";

// 実行の ID は UUID。ほかの形の値で、実行の場所の外を消さないよう確かめる。
const RUN_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 場所の名前。準備の確かめの場所は、`prep-` に試みの ID(UUID)を続ける(`verify-preparation.ts`)。
const FOLDER_ID =
  /^(?:prep-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 読むだけの実行の場所を、途中で残ったものとみなすまでの時間。
// 読むだけの実行の時間の上限は、設定で最大 60 分なので、エージェントが動いている間の場所は、これより新しい。
// エージェントが終わった後に、git の錠を待って片付けを待つ場所は、これより古くなりうる。
// その場所をほかのサーバーの起動が消しても、実行の側の片付けの失敗(`onError`)として知らせるだけで、記録は後の `worktree prune` が片付ける。
const STALE_READ_ONLY_MS = 2 * 60 * 60 * 1000;

/**
 * 実行の場所を `rm` で消す `RunFolders` を作る。
 *
 * @param options `runsDir` は、実行ごとの場所を置くフォルダの絶対パス。
 * @returns 実行の場所の ports。UUID の形でない ID(`prep-` を前に付けたものを除く)には、パスを返さず、何も消さずに例外を投げる。
 */
export function createRunFolders(options: {
  readonly runsDir: string;
}): RunFolders {
  const path = (runId: string) => {
    if (!FOLDER_ID.test(runId)) throw new Error(`Invalid run id: ${runId}`);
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
 * 消せない場所があっても、`onError` で知らせて、残りの場所を消し続ける。サーバーの起動を止めないため。
 *
 * @param options `dir` は、読むだけの実行の場所を置くフォルダの絶対パス。なければ何もしない。`now` は、古さを測る基準の時刻。
 *   `onError` は、場所を消せなかったときに、どの場所かを書いた英語の文と、その例外を受け取る。
 */
export function removeStaleReadOnlyFolders(options: {
  readonly dir: string;
  readonly now: Date;
  readonly onError: (message: string, error: unknown) => void;
}): void {
  if (!existsSync(options.dir)) return;
  for (const name of readdirSync(options.dir)) {
    if (!RUN_ID.test(name)) continue;
    const path = join(options.dir, name);
    // 一覧を読んだ後に、その実行が自分の場所を消していれば、何もしない。
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats?.isDirectory() !== true) continue;
    if (options.now.getTime() - stats.mtimeMs <= STALE_READ_ONLY_MS) continue;
    try {
      rmSync(path, { recursive: true, force: true });
    } catch (error) {
      options.onError(
        `Failed to remove the stale read-only run folder ${name}:`,
        error,
      );
    }
  }
}
