import { STATUS_CODES } from "node:http";

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { z } from "zod";

import type { AddWorkItem } from "@/server/application/add-work-item";
import type { DeleteWorkItem } from "@/server/application/delete-work-item";
import type { GetWorkItem } from "@/server/application/get-work-item";
import type { ListWorkItems } from "@/server/application/list-work-items";
import type { MoveWorkItem } from "@/server/application/move-work-item";
import type { RestoreWorkItem } from "@/server/application/restore-work-item";
import type { UpdateWorkItem } from "@/server/application/update-work-item";
import type { FieldError } from "@/server/domain/validation";
import type { WorkItem, WorkItemSummary } from "@/server/domain/work-item";
import { requestGuard } from "@/server/presentation/request-guard";

/** API が呼ぶユースケース。`main.ts` が組み立てて渡す。 */
export type ApiUseCases = {
  readonly addWorkItem: AddWorkItem;
  readonly listWorkItems: ListWorkItems;
  readonly getWorkItem: GetWorkItem;
  readonly updateWorkItem: UpdateWorkItem;
  readonly deleteWorkItem: DeleteWorkItem;
  readonly restoreWorkItem: RestoreWorkItem;
  readonly moveWorkItem: MoveWorkItem;
};

// 400 の本文の1件。業務の決まりのエラーに、zod が見つけた形の違いを足したもの。
type ApiFieldError =
  FieldError | { readonly field: string; readonly code: "invalid_type" };

const NOT_FOUND = { error: "Not Found" } as const;

// 並べ替えで、直前に置く項目がないか消してあるとき。画面が古くなっていることを表す。
const CONFLICT = { error: "Conflict" } as const;

// 例外のメッセージ、SQL、入力の中身は含めない。
const INTERNAL_SERVER_ERROR = { error: "Internal Server Error" } as const;

// 標準の状態の文言にない状態に付ける本文。
const FALLBACK_MESSAGE = "Request Failed";

// 形だけを見る。文字数などの決まりは domain が見る。
const addWorkItemBody = z.object({
  title: z.string(),
  kind: z.string(),
  description: z.string().default(""),
});

// 送った項目だけを変える。省いた項目は変えない。
// 追加の定義と分けるのは、追加は説明を省くと空文字にするため。共有すると、説明が黙って消える。
const updateWorkItemBody = z
  .object({
    title: z.string().optional(),
    kind: z.string().optional(),
    description: z.string().optional(),
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.kind !== undefined ||
      body.description !== undefined,
    // 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
    { path: [] },
  );

const workItemId = z.uuid();

const workItemParam = z.object({ id: workItemId });

// 元に戻すの本文。中身は使わない。
// requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを受け取る。
const restoreWorkItemBody = z.object({});

// 並べ替えの本文。`afterId` は直前に来る項目の ID で、先頭へ動かすときは null を送る。キーは省けない。
// 自分自身の直後へは動かせないので、パスの ID と同じ値も、形の違いとして 400 にする。
// 400 の判定は、ここだけに置く。
function moveWorkItemBody(id: string) {
  return z
    .object({ afterId: workItemId.nullable() })
    .refine((body) => body.afterId !== id, { path: ["afterId"] });
}

// ID の形を、本文より先に見る。UUID の形でなければ、本文も DB も見ずに 404 を返す。
function idParam() {
  return validator("param", (value, c) => {
    const parsed = workItemParam.safeParse(value);
    if (!parsed.success) return c.json(NOT_FOUND, 404);
    return parsed.data;
  });
}

function toInvalidTypes(error: z.ZodError): ApiFieldError[] {
  return error.issues.map((issue) => ({
    field: issue.path.join("."),
    code: "invalid_type",
  }));
}

function toSummaryResponse(item: WorkItemSummary) {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    status: item.status,
    createdAt: item.createdAt.toISOString(),
  };
}

function toDetailResponse(item: WorkItem) {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    description: item.description,
    status: item.status,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

/**
 * `/api` の下の Hono のアプリを作る。
 *
 * 先頭の middleware でリクエストを検査する。未知のパスは JSON の 404 を返す。
 * 400 以外の HTTPException は、その状態と、状態ごとに固定の文言の JSON を返す。
 * それ以外の予期しない例外は、中身を出さずに固定の JSON の 500 を返す。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `Bun.serve` の `/api` と `/api/*` から `fetch` を呼ぶアプリ。
 */
export function createApi(useCases: ApiUseCases) {
  const app = new Hono().basePath("/api");
  app.use(requestGuard);
  app.notFound((c) => c.json(NOT_FOUND, 404));
  app.onError((error, c) => {
    // このアプリで 400 の HTTPException を投げるのは、hono/validator だけである。
    // 本文を JSON として読めなかったときに投げる。
    if (error instanceof HTTPException && error.status === 400) {
      const errors: ApiFieldError[] = [{ field: "", code: "invalid_type" }];
      return c.json({ errors }, 400);
    }
    // 他の HTTPException は、例外の状態をそのまま返す。
    if (error instanceof HTTPException) {
      // 例外のメッセージは使わず、状態ごとに決まった標準の文言を返す。
      const message = STATUS_CODES[error.status] ?? FALLBACK_MESSAGE;
      return c.json({ error: message }, error.status);
    }
    console.error("Unexpected error in the API:", error);
    return c.json(INTERNAL_SERVER_ERROR, 500);
  });

  // RPC の型を後で取り出せるように、ルートは1つの式でつなげる。
  return app
    .get("/work-items", (c) =>
      c.json({ items: useCases.listWorkItems().map(toSummaryResponse) }, 200),
    )
    .get("/work-items/:id", (c) => {
      const id = c.req.param("id");
      // UUID の形でなければ、DB に問い合わせずに 404 を返す。
      if (!workItemId.safeParse(id).success) return c.json(NOT_FOUND, 404);
      const item = useCases.getWorkItem(id);
      if (item === undefined) return c.json(NOT_FOUND, 404);
      return c.json(toDetailResponse(item), 200);
    })
    .post(
      "/work-items",
      validator("json", (value, c) => {
        const parsed = addWorkItemBody.safeParse(value);
        if (!parsed.success) {
          return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
        }
        return parsed.data;
      }),
      (c) => {
        const result = useCases.addWorkItem(c.req.valid("json"));
        if (!result.ok) {
          // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
          const errors: readonly ApiFieldError[] = result.errors;
          return c.json({ errors }, 400);
        }
        return c.json({ id: result.value.id }, 201);
      },
    )
    .patch(
      "/work-items/:id",
      idParam(),
      validator("json", (value, c) => {
        const parsed = updateWorkItemBody.safeParse(value);
        if (!parsed.success) {
          return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
        }
        return parsed.data;
      }),
      (c) => {
        const { id } = c.req.valid("param");
        const result = useCases.updateWorkItem(id, c.req.valid("json"));
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      },
    )
    .delete("/work-items/:id", idParam(), (c) => {
      const result = useCases.deleteWorkItem(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      return c.json(NOT_FOUND, 404);
    })
    .post(
      "/work-items/:id/restore",
      idParam(),
      validator("json", (value, c) => {
        const parsed = restoreWorkItemBody.safeParse(value);
        if (!parsed.success) {
          return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
        }
        return parsed.data;
      }),
      (c) => {
        const result = useCases.restoreWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        return c.json(NOT_FOUND, 404);
      },
    )
    .post(
      "/work-items/:id/move",
      idParam(),
      validator("json", (value, c) => {
        // idParam が UUID の形を先に確かめているので、ここで読めないことはない。
        // hono の validator の中では、パスの ID の型が付かないため、ここで読み直す。
        const { id } = workItemParam.parse(c.req.param());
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
        return c.json(CONFLICT, 409);
      },
    );
}

/** Hono RPC の型。`client/features/<機能名>/api/` だけが `import type` で参照する。 */
export type AppType = ReturnType<typeof createApi>;
