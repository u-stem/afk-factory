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
 * @returns モデルごとの値。最近使った順で、記録がなければ空。読めなかったときは null で、例外は投げない。添えるだけの文なので、読めなくてもページを開くため。
 */
export async function fetchRecentEfforts(): Promise<RecentEfforts | null> {
  const result = await settle(recentEfforts.$get(), {
    200: ({ efforts }) => ({ ok: true, efforts }) as const,
  });
  return result.ok ? result.efforts : null;
}
