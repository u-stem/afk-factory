import { Hono } from "hono";

import type { SavedFilterFieldError } from "@/server/domain/saved-filter";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  type InvalidType,
  NOT_FOUND,
} from "@/server/presentation/responses/errors";
import { jsonBody, pathParams } from "@/server/presentation/routes/validators";
import { idPath } from "@/server/presentation/schemas/common";
import {
  changeSavedFilterBody,
  saveFilterBody,
} from "@/server/presentation/schemas/work-filter";

type ApiSavedFilterError = SavedFilterFieldError | InvalidType;

/**
 * 保存したフィルターのルート。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function savedFilterRoutes(useCases: Pick<ApiUseCases, "savedFilters">) {
  return new Hono()
    .get("/saved-filters", (c) =>
      c.json({ filters: [...useCases.savedFilters.list()] }, 200),
    )
    .post("/saved-filters", jsonBody(saveFilterBody), (c) => {
      const result = useCases.savedFilters.add(c.req.valid("json"));
      if (result.ok) return c.json({ id: result.id }, 201);
      const errors: readonly ApiSavedFilterError[] = result.errors;
      // 状態ごとに分けて返す。まとめると、クライアントの型が、状態と本文を結べない。
      return result.reason === "conflict"
        ? c.json({ errors }, 409)
        : c.json({ errors }, 400);
    })
    .patch(
      "/saved-filters/:id",
      pathParams(idPath),
      jsonBody(changeSavedFilterBody),
      (c) => {
        const result = useCases.savedFilters.update(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiSavedFilterError[] = result.errors;
        return result.reason === "conflict"
          ? c.json({ errors }, 409)
          : c.json({ errors }, 400);
      },
    )
    .delete("/saved-filters/:id", pathParams(idPath), (c) =>
      useCases.savedFilters.remove(c.req.valid("param").id)
        ? c.body(null, 204)
        : c.json(NOT_FOUND, 404),
    );
}
