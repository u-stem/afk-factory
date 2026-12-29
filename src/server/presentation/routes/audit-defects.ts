import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  toAuditDefectResponse,
  toAuditDefectsResponse,
} from "@/server/presentation/audit-defects-response";
import {
  type ApiFieldError,
  NOT_FOUND,
} from "@/server/presentation/responses/errors";
import { jsonBody, pathParams } from "@/server/presentation/routes/validators";
import {
  auditDefectPath,
  auditDefectTreatmentBody,
} from "@/server/presentation/schemas/audit-defects";

/**
 * 監査が見つけた不具合のルート。読む操作(一覧、詳細)と、扱いを選ぶ操作がある。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function auditDefectRoutes(useCases: ApiUseCases) {
  return new Hono()
    .get("/audit-defects", (c) =>
      c.json(toAuditDefectsResponse(useCases.getAuditDefects()), 200),
    )
    .get("/audit-defects/:number", pathParams(auditDefectPath), (c) => {
      const defect = useCases.getAuditDefect(c.req.valid("param").number);
      return defect === undefined
        ? c.json(NOT_FOUND, 404)
        : c.json(toAuditDefectResponse(defect), 200);
    })
    .patch(
      "/audit-defects/:number",
      pathParams(auditDefectPath),
      jsonBody(auditDefectTreatmentBody),
      (c) => {
        const result = useCases.setAuditDefectTreatment(
          c.req.valid("param").number,
          c.req.valid("json").treatment,
        );
        if (result.ok) {
          // タスクを追加しなかったときは、本文がない。
          return result.workItem === undefined
            ? c.body(null, 204)
            : c.json({ workItem: result.workItem }, 200);
        }
        // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
        switch (result.reason) {
          case "not_found":
            return c.json(NOT_FOUND, 404);
          case "invalid": {
            const errors: readonly ApiFieldError[] = result.errors;
            return c.json({ errors }, 400);
          }
        }
      },
    );
}
