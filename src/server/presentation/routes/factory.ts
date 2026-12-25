import { Hono } from "hono";

import type { FactorySettingsFieldError } from "@/server/domain/factory-settings";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { jstPeriod } from "@/server/presentation/jst-date";
import {
  conflict,
  type InvalidType,
} from "@/server/presentation/responses/errors";
import {
  toFactoryResponse,
  toGithubIntakeResponse,
  toUpdateResponse,
} from "@/server/presentation/responses/factory";
import { jsonBody, queryParams } from "@/server/presentation/routes/validators";
import { emptyBody } from "@/server/presentation/schemas/common";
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
 * 更新(`/factory/update`)は、画面だけの操作である。
 * 予約(`POST`)は、新しい作業の開始を止め、動いている作業が終わるのを待ってから、更新を始める。
 * 受けるのは、新しい版があり妨げがないときと、前の更新が失敗して、もう一度始められるときだけで、ほかは 409 を返す。
 * 版も、パスも、急ぐ指定も、受けない。入れる版は、始めた時点の最新のリリースである。
 * 予約していて、まだ更新を始めていなければ、取り消せる(`DELETE`)。始めた後は 409 を返す。
 * 取り消しは、予約がなくても 204 を返す。
 * 進み具合は、ファクトリーの状態(`GET /factory`)の `update` にある。
 *
 * 今すぐ読む操作(`POST /github-intake`)は、ラベルを付けた Issue と PR を、次の間隔を待たずに読むよう、見張りに頼む。
 * 読み終えるのは待たず、頼んだ直後の様子を返す。設定が切れている種類は読まない。読んでいる最中に頼んでも、読み込みは重ならない。
 * 読み込みの様子は、ファクトリーの状態(`GET /factory`)の `githubIntake` にもある。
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
    .post("/factory/update", jsonBody(emptyBody), async (c) => {
      const result = await useCases.reserveUpdate();
      if (!result.ok) return c.json(conflict(result.reason), 409);
      return c.json(toUpdateResponse(result.view), 200);
    })
    .delete("/factory/update", (c) => {
      const result = useCases.cancelUpdate();
      if (!result.ok) return c.json(conflict(result.reason), 409);
      return c.body(null, 204);
    })
    .post("/github-intake", jsonBody(emptyBody), (c) =>
      c.json(toGithubIntakeResponse(useCases.readGithubNow()), 200),
    )
    .patch("/factory/settings", jsonBody(factorySettingsBody), (c) => {
      const result = useCases.updateFactorySettings(c.req.valid("json"));
      if (result.ok) return c.body(null, 204);
      // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
      const errors: readonly (FactorySettingsFieldError | InvalidType)[] =
        result.errors;
      return c.json({ errors }, 400);
    });
}
