import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";

/**
 * Docker を使う作業の、準備と VM の様子のルート。画面と `afktory setup` だけの読み出しである。
 *
 * ファクトリーの状態(`GET /factory`)には足さない。数秒ごとに読まれ、読むたびに `sbx` を動かすためである。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function dockerRoutes(useCases: ApiUseCases) {
  return new Hono().get("/docker", async (c) =>
    c.json(await useCases.getDockerOverview(), 200),
  );
}
