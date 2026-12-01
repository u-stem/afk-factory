import { hc, type InferRequestType, type InferResponseType } from "hono/client";
import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/work-items` のような、オリジンからのパスになる。
const workItems = hc<AppType>("/").api["work-items"];

/** 一覧に並べる作業項目。受け入れ条件は件数だけを持つ。 */
type WorkItemSummary = InferResponseType<
  typeof workItems.$get,
  200
>["items"][number];

export type WorkItemKind = WorkItemSummary["kind"];

/** 追加の API に送る本文。 */
export type AddWorkItemBody = InferRequestType<typeof workItems.$post>["json"];

/** 追加の API が 400 で返す、項目ごとのエラー。 */
export type ApiFieldError = InferResponseType<
  typeof workItems.$post,
  400
>["errors"][number];
