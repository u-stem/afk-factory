import { z } from "zod";

import type { WorkspaceUsageStore } from "@/server/application/ports/data-location";
import { replaceFile } from "@/server/infrastructure/replace-file";

const UsageSchema = z.object({ bytes: z.int().nonnegative() });

/**
 * 最後に測れたデータのフォルダの大きさを、1つの JSON のファイルに残す `WorkspaceUsageStore` を作る。
 *
 * DB ではなく、測ったフォルダの中に置く。別のフォルダに替えたときに、前のフォルダの大きさを出さないためである。
 * 読めない中身は、一度も測れていないのと同じに扱う。
 *
 * @param path ファイルの絶対パス。
 * @returns 大きさの置き場。
 */
export function createWorkspaceUsageFile(path: string): WorkspaceUsageStore {
  return {
    async read() {
      try {
        return UsageSchema.parse(await Bun.file(path).json()).bytes;
      } catch {
        return null;
      }
    },
    async write(bytes) {
      try {
        await replaceFile(path, JSON.stringify({ bytes }));
      } catch {
        // 残せなくても、画面には測れた値が出ている。次に測れたときに、また残す。
      }
    },
  };
}
