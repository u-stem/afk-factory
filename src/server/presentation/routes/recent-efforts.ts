import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";

/**
 * 最近の実行で使われた effort のルート。画面だけの読み出しである。
 *
 * `GET /recent-efforts` は、effort を頼まなかった最近の起動で実際に使われた値を、モデルごとに返す。記録がなければ空の並びである。
 * ファクトリーの状態(`GET /factory`)には足さない。設定のページだけが使う値を、ほかの画面でも繰り返し読ませないため。
 * このページを開いている間は、画面の読み直し(数秒ごと)のたびに読まれる。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function recentEffortRoutes(useCases: ApiUseCases) {
  return new Hono().get("/recent-efforts", (c) =>
    c.json(
      {
        efforts: useCases
          .getRecentEfforts()
          .map(({ model, effort }) => ({ model, effort })),
      },
      200,
    ),
  );
}
