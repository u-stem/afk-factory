import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";

/**
 * 工程ごとの最近の実績のルート。画面だけの読み出しである。
 *
 * `GET /stage-usage` は、工程ごとの費用と時間と、上限で止まった回数を返す。記録のない工程は null である。集計した数だけで、作業項目の題や本文は含まない。
 * ファクトリーの状態(`GET /factory`)には足さない。設定のページだけが使う値を、ほかの画面でも繰り返し読ませないためと、読めなくても設定を変えられるようにするため。
 * このページを開いている間は、画面の読み直し(数秒ごと)のたびに読まれる。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function stageUsageRoutes(useCases: ApiUseCases) {
  return new Hono().get("/stage-usage", (c) =>
    c.json({ stages: useCases.getStageUsage() }, 200),
  );
}
