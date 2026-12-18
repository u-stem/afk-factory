import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { jstPeriod } from "@/server/presentation/jst-date";
import type { ApiFieldError } from "@/server/presentation/responses/errors";
import { toFactoryResponse } from "@/server/presentation/responses/factory";
import { jsonBody, queryParams } from "@/server/presentation/routes/validators";
import {
  factoryHoldBody,
  factorySettingsBody,
  settingChangesQuery,
} from "@/server/presentation/schemas/factory";
import { toSettingChangesResponse } from "@/server/presentation/setting-changes-response";

/**
 * ファクトリーの状態と設定と、設定の履歴と、更新の準備の止めのルート。
 *
 * 止め(`/factory/hold`)は、新しい作業の開始を、期限つきで止める。期限は必ず持ち、置き直すと延びる。進行中の実行は止めない。
 * 止める操作は、期限だけを返す。止めている印は、ファクトリーの状態(`GET /factory`)の `hold` にもある。
 * 止めるのをやめる操作は、止めていなくても 204 を返す。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function factoryRoutes(useCases: ApiUseCases) {
  return new Hono()
    .get("/factory", async (c) =>
      c.json(toFactoryResponse(await useCases.getFactory()), 200),
    )
    .get("/setting-changes", queryParams(settingChangesQuery), (c) => {
      const { since, until, limit } = c.req.valid("query");
      return c.json(
        toSettingChangesResponse(
          useCases.listSettingChanges({
            period: jstPeriod(since, until),
            limit,
          }),
        ),
        200,
      );
    })
    .put("/factory/hold", jsonBody(factoryHoldBody), (c) => {
      const untilMs = useCases.setFactoryHold(c.req.valid("json").seconds);
      // ファクトリーの状態は読まない。ログインの読み出しで、数秒待たせないため。更新する側が、止めた期限を知れば足りる。
      return c.json({ until: new Date(untilMs).toISOString() }, 200);
    })
    .delete("/factory/hold", (c) => {
      useCases.clearFactoryHold();
      return c.body(null, 204);
    })
    .patch("/factory/settings", jsonBody(factorySettingsBody), (c) => {
      const result = useCases.updateFactorySettings(c.req.valid("json"));
      if (result.ok) return c.body(null, 204);
      // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
      const errors: readonly ApiFieldError[] = result.errors;
      return c.json({ errors }, 400);
    });
}
