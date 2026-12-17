import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { toAuditProposalsResponse } from "@/server/presentation/audit-proposals-response";
import { jstPeriod } from "@/server/presentation/jst-date";
import { NOT_FOUND } from "@/server/presentation/responses/errors";
import {
  jsonBody,
  pathParams,
  queryParams,
} from "@/server/presentation/routes/validators";
import {
  auditProposalPath,
  auditProposalTreatmentBody,
} from "@/server/presentation/schemas/audit-proposals";
import { metricsQuery } from "@/server/presentation/schemas/metrics";

/**
 * 監査の改善の案のルート。読む操作(一覧と、未決の数と、作業項目の下書き)と、扱いを選ぶ操作がある。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function auditProposalRoutes(useCases: ApiUseCases) {
  return (
    new Hono()
      .get("/audit-proposals", queryParams(metricsQuery), (c) => {
        const { since, until } = c.req.valid("query");
        return c.json(
          toAuditProposalsResponse(
            useCases.getAuditProposals(jstPeriod(since, until)),
          ),
          200,
        );
      })
      // 画面のサイドバーの数のための、軽い読み取り。一覧と同じ案を数え、根拠と監査の数は読まない。
      .get("/audit-proposals/open-count", (c) =>
        c.json({ open: useCases.getOpenAuditProposalCount() }, 200),
      )
      // 画面の「作業項目を足す」が、足すダイアログの初めの入力にする下書き。読むだけで、何も書かない。
      // 本文は、監査のエージェントが書いた文を引用に含む。MCP の入口には出さない。
      .get(
        "/audit-proposals/:number/draft",
        pathParams(auditProposalPath),
        (c) => {
          const result = useCases.getAuditProposalDraft(
            c.req.valid("param").number,
          );
          if (result.ok) return c.json(result.value, 200);
          // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
          switch (result.reason) {
            case "not_found":
              return c.json(NOT_FOUND, 404);
          }
        },
      )
      .patch(
        "/audit-proposals/:number",
        pathParams(auditProposalPath),
        jsonBody(auditProposalTreatmentBody),
        (c) => {
          const result = useCases.setAuditProposalTreatment(
            c.req.valid("param").number,
            c.req.valid("json").treatment,
          );
          if (result.ok) return c.body(null, 204);
          // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
          switch (result.reason) {
            case "not_found":
              return c.json(NOT_FOUND, 404);
          }
        },
      )
  );
}
