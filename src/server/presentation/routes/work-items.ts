import { Hono } from "hono";
import { validator } from "hono/validator";
import type { z } from "zod";

import type { WorkItemImageError } from "@/server/domain/work-item-image";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { WITH_IMAGES_PATH } from "@/server/presentation/body-limit";
import {
  type ApiFieldError,
  conflict,
  type InvalidType,
  NOT_FOUND,
  toInvalidTypes,
} from "@/server/presentation/responses/errors";
import {
  toDetailResponse,
  toLeftoverIssueResponse,
  toReadinessResponse,
  toSummaryResponse,
} from "@/server/presentation/responses/work-items";
import {
  formBody,
  jsonBody,
  pathParams,
  queryParams,
} from "@/server/presentation/routes/validators";
import {
  emptyBody,
  idPath,
  imagePath,
} from "@/server/presentation/schemas/common";
import {
  addWorkItemApiBody,
  addWorkItemWithImagesBody,
  changeRequestBody,
  finishedWorkItemsQuery,
  finishedWorksQuery,
  moveWorkItemBody,
  unfinishedMatchesQuery,
  updateWorkItemApiBody,
  withStartAfter,
  workItemReadinessBody,
} from "@/server/presentation/schemas/work-items";

// 画像の応答のヘッダー。形式は、保存のときに中身から決めたものだけなので、ブラウザに推し量らせない。
// 外した画像と、秘密の値が写った画像を、ブラウザに残さない。
const IMAGE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
} as const;

// 画像つきの追加の形の違いを、決まりの違い(`addWorkItemWithImages`)と同じ欄の名前にする。
// タスクの欄は `item.` を除き、画像は `images` にする。`item` そのものが読めないときは、`item` のままにする。
function toImageUploadErrors(error: z.ZodError): InvalidType[] {
  return toInvalidTypes(error).map(({ field, code }) => ({
    field: /^image(?:\.|$)/.test(field)
      ? "images"
      : field.replace(/^item\./, ""),
    code,
  }));
}

/**
 * タスクの一覧、追加、変更、並べ替えと、画像と、修正依頼のルート。
 *
 * 状態を変える操作は `work-item-actions.ts`、実行の下のルートは `runs.ts` にある。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @param liftIdleTimeout 登録の前の確かめが、検査と本文の検証を通った後に呼ぶ。`createApi` の同名の選択である。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function workItemRoutes(
  useCases: ApiUseCases,
  liftIdleTimeout: ((request: Request) => void) | undefined,
) {
  return new Hono()
    .get("/work-items", (c) => {
      const list = useCases.listWorkItems();
      return c.json(
        {
          items: list.items.map(toSummaryResponse),
          doneCount: list.doneCount,
          doneCountByProduct: Object.fromEntries(list.doneCountByProduct),
        },
        200,
      );
    })
    .get("/work-items/done", queryParams(finishedWorkItemsQuery), (c) => {
      // このルートは `/work-items/:id` より先に置く。後に置くと、`done` を ID として読み、404 を返すため。
      const { limit, productId, search } = c.req.valid("query");
      const page = useCases.listFinishedWorkItems({
        limit,
        productId,
        ...(search === undefined ? {} : { search }),
      });
      return c.json(
        { items: page.items.map(toSummaryResponse), hasMore: page.hasMore },
        200,
      );
    })
    .get("/work-items/finished-works", queryParams(finishedWorksQuery), (c) => {
      // このルートも、`/work-items/:id` より先に置く。後に置くと、名前を ID として読むため。
      const { limit, productId, filter } = c.req.valid("query");
      const page = useCases.listFinishedWorks({ limit, productId, filter });
      return c.json(
        {
          works: page.works.map(toSummaryResponse),
          hasMore: page.hasMore,
        },
        200,
      );
    })
    .get(
      "/work-items/unfinished-matches",
      queryParams(unfinishedMatchesQuery),
      (c) => {
        // このルートも、`/work-items/:id` より先に置く。後に置くと、名前を ID として読むため。
        const ids = useCases.listUnfinishedMatches(c.req.valid("query").filter);
        return c.json({ ids: [...ids] }, 200);
      },
    )
    .get("/work-items/leftover-issues", (c) => {
      // このルートも、`/work-items/:id` より先に置く。後に置くと、名前を ID として読むため。
      const items = useCases.listLeftoverIssues();
      return c.json({ items: items.map(toLeftoverIssueResponse) }, 200);
    })
    .get("/work-items/:id", pathParams(idPath), (c) => {
      const item = useCases.getWorkItem(c.req.valid("param").id);
      if (item === undefined) return c.json(NOT_FOUND, 404);
      return c.json(toDetailResponse(item), 200);
    })
    .post("/work-items", jsonBody(addWorkItemApiBody), (c) => {
      const { source, hold, ...input } = c.req.valid("json");
      const result = useCases.addWorkItem(withStartAfter(input), {
        source: source ?? "ui",
        ...(hold === true ? { status: "on_hold" as const } : {}),
      });
      if (!result.ok) {
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      }
      return c.json({ id: result.value.id }, 201);
    })
    .post(
      WITH_IMAGES_PATH,
      formBody(addWorkItemWithImagesBody, toImageUploadErrors),
      async (c) => {
        const { item, image } = c.req.valid("form");
        const { hold, ...input } = item;
        const images = await Promise.all(image.map((file) => file.bytes()));
        const result = useCases.addWorkItemWithImages(
          withStartAfter(input),
          images,
          {
            source: "ui",
            ...(hold === true ? { status: "on_hold" as const } : {}),
          },
        );
        if (!result.ok) {
          const errors: readonly (ApiFieldError | WorkItemImageError)[] =
            result.errors;
          return c.json({ errors }, 400);
        }
        return c.json({ id: result.value.id }, 201);
      },
    )
    .get("/work-items/:id/images/:imageId", pathParams(imagePath), (c) => {
      const { id, imageId } = c.req.valid("param");
      const image = useCases.readWorkItemImage(id, imageId);
      if (image === undefined) return c.json(NOT_FOUND, 404);
      return c.body(new Uint8Array(image.data), 200, {
        ...IMAGE_HEADERS,
        "Content-Type": image.mediaType,
      });
    })
    .delete("/work-items/:id/images/:imageId", pathParams(imagePath), (c) => {
      const { id, imageId } = c.req.valid("param");
      const result = useCases.removeWorkItemImage(id, imageId);
      if (result.ok) return c.body(null, 204);
      // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
      switch (result.reason) {
        case "not_found":
          return c.json(NOT_FOUND, 404);
      }
    })
    .post(
      "/work-items/readiness",
      jsonBody(workItemReadinessBody),
      async (c) => {
        // 検査と本文の検証を通った。ここから先は、エージェントを待って長引くので、idleTimeout を外す。
        liftIdleTimeout?.(c.req.raw);
        // 画面が確かめの途中でダイアログを閉じると、接続が切れ、この合図が出て、エージェントが止まる。
        const result = await useCases.checkWorkItemReadiness(
          c.req.valid("json"),
          c.req.raw.signal,
        );
        if (result.ok) return c.json(toReadinessResponse(result.value), 200);
        if (result.reason === "invalid") {
          // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .patch(
      "/work-items/:id",
      pathParams(idPath),
      jsonBody(updateWorkItemApiBody),
      (c) => {
        const { id } = c.req.valid("param");
        const result = useCases.updateWorkItem(
          id,
          withStartAfter(c.req.valid("json")),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      },
    )
    .delete("/work-items/:id", pathParams(idPath), (c) => {
      const result = useCases.deleteWorkItem(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
      switch (result.reason) {
        case "not_found":
          return c.json(NOT_FOUND, 404);
      }
    })
    .post(
      "/work-items/:id/restore",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.restoreWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        // 理由を足すと、型検査が、ここの扱いの不足を知らせる。
        switch (result.reason) {
          case "not_found":
            return c.json(NOT_FOUND, 404);
        }
      },
    )
    .post(
      "/work-items/:id/move",
      pathParams(idPath),
      validator("json", (value, c) => {
        // pathParams が UUID の形を先に確かめているので、ここで読めないことはない。
        // hono の validator の中では、パスの ID の型が付かないため、ここで読み直す。
        const { id } = idPath.parse(c.req.param());
        const parsed = moveWorkItemBody(id).safeParse(value);
        if (!parsed.success) {
          return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
        }
        return parsed.data;
      }),
      (c) => {
        const result = useCases.moveWorkItem(
          c.req.valid("param").id,
          c.req.valid("json").afterId,
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/change-request",
      pathParams(idPath),
      jsonBody(changeRequestBody),
      (c) => {
        const result = useCases.requestChanges(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        if (result.reason === "invalid") {
          // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/conflict-resolution",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.requestConflictResolution(
          c.req.valid("param").id,
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .delete("/work-items/:id/change-request", pathParams(idPath), (c) => {
      const result = useCases.withdrawChangeRequest(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
      return c.json(conflict(result.reason), 409);
    });
}
