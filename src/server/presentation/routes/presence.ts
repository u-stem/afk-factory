import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { jsonBody } from "@/server/presentation/routes/validators";
import { emptyBody } from "@/server/presentation/schemas/common";

/**
 * Mac の画面を、人が使っていることを受けるルート。画面を見ている人のデバイスに、同じことを通知しないために使う。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function presenceRoutes(useCases: Pick<ApiUseCases, "noteScreenUse">) {
  return new Hono().post("/presence", jsonBody(emptyBody), (c) => {
    useCases.noteScreenUse();
    return c.body(null, 204);
  });
}
