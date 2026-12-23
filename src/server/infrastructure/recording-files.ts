import { lstat, rm } from "node:fs/promises";

import type { RecordingFiles } from "@/server/application/ports/recording-files";

/**
 * 録画の台本と録画のファイルを、確かめて消す `RecordingFiles` を作る。
 *
 * 台本はエージェントが、録画はリポジトリのコマンドが書く。どちらも開かず、種類と大きさだけを見る。
 *
 * @returns 録画のファイルの ports。
 */
export function createRecordingFiles(): RecordingFiles {
  return {
    async sizeOf(path) {
      try {
        const stats = await lstat(path);
        return stats.isFile() ? stats.size : undefined;
      } catch {
        return undefined;
      }
    },
    async clear(path) {
      // コマンドが同じ名前のフォルダを作っていても消す。
      await rm(path, { recursive: true, force: true });
    },
  };
}
