import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { z } from "zod";
import type { AddWorkItem } from "@/server/application/add-work-item";
import type { GetWorkItem } from "@/server/application/get-work-item";
import type { ListWorkItems } from "@/server/application/list-work-items";
import type { FieldError } from "@/server/domain/validation";
import type { WorkItem, WorkItemSummary } from "@/server/domain/work-item";
import { requestGuard } from "@/server/presentation/request-guard";

/** API が呼ぶユースケース。`main.ts` が組み立てて渡す。 */
export type ApiUseCases = {
  readonly addWorkItem: AddWorkItem;
  readonly listWorkItems: ListWorkItems;
  readonly getWorkItem: GetWorkItem;
};

// 400 の本文の1件。業務の決まりのエラーに、zod が見つけた形の違いを足したもの。
type ApiFieldError =
  FieldError | { readonly field: string; readonly code: "invalid_type" };

const NOT_FOUND = { error: "Not Found" } as const;

// 例外のメッセージ、SQL、入力の中身は含めない。
const INTERNAL_SERVER_ERROR = { error: "Internal Server Error" } as const;

// 400 以外の HTTPException に付ける本文。例外のメッセージは使わない。
// 表にない状態には、汎用の文言を付ける。
const STATUS_MESSAGES = new Map<number, string>([
  [401, "Unauthorized"],
  [403, "Forbidden"],
  [404, "Not Found"],
  [405, "Method Not Allowed"],
  [409, "Conflict"],
  [413, "Payload Too Large"],
  [415, "Unsupported Media Type"],
  [422, "Unprocessable Content"],
  [429, "Too Many Requests"],
]);
const FALLBACK_MESSAGE = "Request Failed";

// 形だけを見る。文字数や件数などの決まりは、domain とユースケースが見る。
const addWorkItemBody = z.object({
  title: z.string(),
  kind: z.string(),
  description: z.string().default(""),
  acceptanceCriteria: z.array(z.string()),
});

const workItemId = z.uuid();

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
    acceptanceCriterionCount: item.acceptanceCriterionCount,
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
    acceptanceCriteria: item.acceptanceCriteria.map((criterion) => ({
      id: criterion.id,
      text: criterion.text,
    })),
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
      const message = STATUS_MESSAGES.get(error.status) ?? FALLBACK_MESSAGE;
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
    );
}
