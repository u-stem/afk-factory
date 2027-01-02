import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  toAuditProposalResponse,
  toAuditProposalsResponse,
} from "@/server/presentation/audit-proposals-response";
import { jstPeriod } from "@/server/presentation/jst-date";
import { NOT_FOUND } from "@/server/presentation/responses/errors";
import {
  pathParams,
  queryParams,
} from "@/server/presentation/routes/validators";
import { auditProposalPath } from "@/server/presentation/schemas/audit-proposals";
import {
  metricsScopeOf,
  scopedMetricsQuery,
} from "@/server/presentation/schemas/metrics";

/**
 * 監査の提案のルート。一覧と詳細を読むだけである。案からタスクを足すのは、ファクトリーである(`createAddProposalItems`)。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function auditProposalRoutes(useCases: ApiUseCases) {
  return (
    new Hono()
      .get("/audit-proposals", queryParams(scopedMetricsQuery), (c) => {
        const { since, until, ...scope } = c.req.valid("query");
        return c.json(
          toAuditProposalsResponse(
            useCases.getAuditProposals(
              jstPeriod(since, until),
              metricsScopeOf(scope),
            ),
          ),
          200,
        );
      })
      // 画面の詳細が読む。指摘の文は、監査のエージェントが書いた文である。MCP の入口には出さない。
      .get("/audit-proposals/:number", pathParams(auditProposalPath), (c) => {
        const proposal = useCases.getAuditProposal(c.req.valid("param").number);
        return proposal === undefined
          ? c.json(NOT_FOUND, 404)
          : c.json(toAuditProposalResponse(proposal), 200);
      })
  );
}
