import type { InferResponseType } from "hono/client";

import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/stage-usage` のような、オリジンからのパスになる。
const stageUsage = createApiClient<AppType>().api["stage-usage"];

/** 工程ごとの、最近の実績。記録のない工程は null。 */
export type StageUsages = InferResponseType<
  typeof stageUsage.$get,
  200
>["stages"];

/**
 * 工程ごとの、最近の費用と時間と、上限で止まった回数を読む。
 *
 * @returns 工程ごとの実績。記録のない工程は null。
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchStageUsage(): Promise<StageUsages> {
  const result = await settle(stageUsage.$get(), {
    200: ({ stages }) => ({ ok: true, stages }) as const,
  });
  if (!result.ok) throw new Error("Failed to load the stage usage");
  return result.stages;
}
