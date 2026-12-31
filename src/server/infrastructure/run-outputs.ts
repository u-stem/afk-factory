import { mkdir, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

import type { RunOutputs } from "@/server/application/ports/run-outputs";

// コマンドが、何も書かなかったか。
function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * コマンドが書いたものを、名前を替えて受け取る `RunOutputs` を作る。
 *
 * @param logError 書かれたものを移せなかったときの、ログの書き先。
 * @returns 受け渡しの ports。
 */
export function createRunOutputs(
  logError: (message: string, error: unknown) => void,
): RunOutputs {
  return {
    async prepare({ written, kept }) {
      // コマンドが同じ名前のフォルダを作っていても消す。
      for (const path of [written, kept]) {
        await rm(path, { recursive: true, force: true });
      }
      await mkdir(dirname(written), { recursive: true });
    },
    async take({ written, kept }) {
      try {
        await rename(written, kept);
      } catch (error) {
        // 残す場所は `prepare` が空にしてあるので、何も残らない。
        if (!isMissing(error)) logError(`Failed to take ${written}:`, error);
      }
    },
  };
}
