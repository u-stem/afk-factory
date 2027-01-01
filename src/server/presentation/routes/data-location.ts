import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";

/**
 * データの場所のルート。2つとも画面だけの読み出しである。
 *
 * 場所(`GET /data-location`)は、DB とデータのフォルダの絶対パスと、DB の大きさと、ディスクの空きを返す。すぐに答える。
 * 読めなかった大きさと空きは null で返す。DB がメモリのときは、パスも null である。
 * データのフォルダの大きさは、最後に測れた値(`lastBytes`)だけを添える。
 * データのフォルダの大きさ(`GET /data-location/usage`)は、測り終えてから答える。測れなかったときは null である。
 * 分けるのは、測るのに10秒以上かかることがあるため。ファクトリーの状態(`GET /factory`)には足さない。数秒ごとに読まれるため。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function dataLocationRoutes(useCases: ApiUseCases) {
  return new Hono()
    .get("/data-location", async (c) => {
      const { database, workspace, freeBytes, canceledWorkAt } =
        await useCases.getDataLocation();
      return c.json(
        {
          database: { path: database.path, bytes: database.bytes },
          workspace: { path: workspace.path, lastBytes: workspace.lastBytes },
          freeBytes,
          canceledWorkAt: canceledWorkAt.map((at) => at.toISOString()),
        },
        200,
      );
    })
    .get("/data-location/usage", async (c) => {
      const { workspaceBytes } = await useCases.getWorkspaceUsage();
      return c.json({ workspaceBytes }, 200);
    });
}
