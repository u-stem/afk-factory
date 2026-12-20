import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  toAwaySummaryResponse,
  toAwayViewResponse,
} from "@/server/presentation/responses/away";
import { NOT_FOUND } from "@/server/presentation/responses/errors";
import { jsonBody } from "@/server/presentation/routes/validators";
import { awayReturnBody } from "@/server/presentation/schemas/away";
import { emptyBody } from "@/server/presentation/schemas/common";

/**
 * 離席のルート。3つとも画面だけの操作である。
 *
 * 離席の始め(`POST /away`)は、切れている自動進行を入れ、離席を始める。続いている離席があれば、何も変えずにその様子を返す。
 * 終え(`POST /away/return`)は、本文の ID が続いている離席と合うときだけ終え、要約を返す。
 * 終えた離席の ID なら、何も変えずに、その要約を返す。それ以外の ID は 404 を返す。
 * 最後の要約(`GET /away/last`)は、終えた離席がなければ null を返す。
 * 状態は、ファクトリーの状態(`GET /factory`)の `away` と `hasLastAway` にもある。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function awayRoutes(useCases: ApiUseCases) {
  return new Hono()
    .post("/away", jsonBody(emptyBody), (c) =>
      c.json(toAwayViewResponse(useCases.startAway()), 200),
    )
    .post("/away/return", jsonBody(awayReturnBody), (c) => {
      const result = useCases.returnFromAway(c.req.valid("json").id);
      if (!result.ok) return c.json(NOT_FOUND, 404);
      return c.json(toAwaySummaryResponse(result.summary), 200);
    })
    .get("/away/last", (c) => {
      const summary = useCases.getLastAway();
      return c.json(
        summary === null ? null : toAwaySummaryResponse(summary),
        200,
      );
    });
}
