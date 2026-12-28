import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  toAuditProposalResponse,
  toAuditProposalsResponse,
} from "@/server/presentation/audit-proposals-response";
import { jstPeriod } from "@/server/presentation/jst-date";
import {
  type ApiFieldError,
  NOT_FOUND,
} from "@/server/presentation/responses/errors";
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
 * 監査の改善案のルート。読む操作(一覧、詳細、タスクの下書き)と、扱いを選ぶ操作がある。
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
      // 画面の詳細が読む。指摘の文は、監査のエージェントが書いた文である。MCP の入口には出さない。
      .get("/audit-proposals/:number", pathParams(auditProposalPath), (c) => {
        const proposal = useCases.getAuditProposal(c.req.valid("param").number);
        return proposal === undefined
          ? c.json(NOT_FOUND, 404)
          : c.json(toAuditProposalResponse(proposal), 200);
      })
      // 画面の「タスクにする」が、足すダイアログの初めの入力にする下書き。読むだけで、何も書かない。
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
          const { treatment, source } = c.req.valid("json");
          const result = useCases.setAuditProposalTreatment(
            c.req.valid("param").number,
            treatment,
            { source: source ?? "ui" },
          );
          if (result.ok) {
            // タスクを作らなかったときは、本文がない。作ったときは、足したタスクを返す。
            return result.workItem === undefined
              ? c.body(null, 204)
              : c.json({ workItem: result.workItem }, 200);
          }
          // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
          switch (result.reason) {
            case "not_found":
              return c.json(NOT_FOUND, 404);
            case "invalid": {
              // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
              const errors: readonly ApiFieldError[] = result.errors;
              return c.json({ errors }, 400);
            }
          }
        },
      )
  );
}
