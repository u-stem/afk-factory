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

export type WorkItemStatus = WorkItemSummary["status"];

/** 1件の作業項目の全体。説明と受け入れ条件を含む。 */
export type WorkItemDetail = InferResponseType<
  (typeof workItems)[":id"]["$get"],
  200
>;

/**
 * 作業項目を1件読む。
 *
 * @param id 作業項目の ID。URL から来た値で、UUID の形とは限らない。
 * @returns 作業項目。ない ID なら undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき。
 */
export async function fetchWorkItem(
  id: string,
): Promise<WorkItemDetail | undefined> {
  const response = await workItems[":id"].$get({ param: { id } });
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new Error(`Failed to load the work item: ${status}`);
}
