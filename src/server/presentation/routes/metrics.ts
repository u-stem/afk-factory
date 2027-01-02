import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { jstPeriod } from "@/server/presentation/jst-date";
import { toRepeatedFailuresResponse } from "@/server/presentation/repeated-failures-response";
import { seriesFailureErrors } from "@/server/presentation/responses/errors";
import { queryParams } from "@/server/presentation/routes/validators";
import {
  metricsScopeOf,
  repeatedFailuresQuery,
  scopedMetricsQuery,
  scopedMetricsSeriesQuery,
} from "@/server/presentation/schemas/metrics";

/**
 * 期間の数字と、繰り返している失敗のルート。読むだけである。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function metricsRoutes(useCases: ApiUseCases) {
  return new Hono()
    .get("/metrics", queryParams(scopedMetricsQuery), (c) => {
      const { since, until, ...scope } = c.req.valid("query");
      return c.json(
        useCases.getMetrics(jstPeriod(since, until), metricsScopeOf(scope)),
        200,
      );
    })
    .get("/metrics/series", queryParams(scopedMetricsSeriesQuery), (c) => {
      const { since, until, by, ...scope } = c.req.valid("query");
      const result = useCases.getMetricsSeries(
        { since, until, by },
        metricsScopeOf(scope),
      );
      if (result.ok) return c.json(result.value, 200);
      const errors = seriesFailureErrors(result.reason);
      return c.json({ errors }, 400);
    })
    .get("/repeated-failures", queryParams(repeatedFailuresQuery), (c) => {
      const { since, until, claudeCodeVersion } = c.req.valid("query");
      return c.json(
        toRepeatedFailuresResponse(
          useCases.getRepeatedFailures(jstPeriod(since, until), {
            claudeCodeVersion,
          }),
        ),
        200,
      );
    });
}
