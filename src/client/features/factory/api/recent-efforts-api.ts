import type { InferResponseType } from "hono/client";

import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/recent-efforts` のような、オリジンからのパスになる。
const recentEfforts = createApiClient<AppType>().api["recent-efforts"];

/** effort を指定していない最近の実行で使われた、モデルと effort の組の並び。 */
export type RecentEfforts = InferResponseType<
  typeof recentEfforts.$get,
  200
>["efforts"];

/**
 * effort を指定していない最近の実行で、実際に使われた effort を読む。
 *
 * @returns モデルごとの値。最近使った順で、記録がなければ空。
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchRecentEfforts(): Promise<RecentEfforts> {
  const result = await settle(recentEfforts.$get(), {
    200: ({ efforts }) => ({ ok: true, efforts }) as const,
  });
  if (!result.ok) throw new Error("Failed to load the recent efforts");
  return result.efforts;
}
