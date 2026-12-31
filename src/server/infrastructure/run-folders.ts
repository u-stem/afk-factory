import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type { RunFolders } from "@/server/application/ports/run-folders";
import { screenshotsAsidePath } from "@/server/infrastructure/screenshot-files";

// 実行の ID は UUID。ほかの形の値で、実行の場所の外を消さないよう確かめる。
const RUN_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 実行の場所を `rm` で消す `RunFolders` を作る。
 *
 * @param options `runsDir` は、実行の場所を置くフォルダの絶対パス。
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
    async create(runId) {
      const folder = path(runId);
      await mkdir(folder, { recursive: true });
      return folder;
    },
    async remove(runId) {
      const folder = path(runId);
      await rm(folder, { recursive: true, force: true });
      // 画像を選ぶ途中で止まり、再開もされなかった実行は、画像が隣に残っている。
      await rm(screenshotsAsidePath(folder), { recursive: true, force: true });
    },
  };
}
