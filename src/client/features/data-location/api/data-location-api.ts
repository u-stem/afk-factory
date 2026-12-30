import type { InferResponseType } from "hono/client";

import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/data-location` のような、オリジンからのパスになる。
const dataLocation = createApiClient<AppType>().api["data-location"];

/** データの場所と、DB の大きさと、ディスクの空き。データのフォルダの大きさは、最後に測れた値だけを持つ。 */
export type DataLocation = InferResponseType<typeof dataLocation.$get, 200>;

/**
 * データの場所を読む。すぐに答える。
 *
 * @returns 場所。読めなかったときは null。例外は投げない。画面は、行ごと出さないことにする。
 */
export async function fetchDataLocation(): Promise<DataLocation | null> {
  const result = await settle(dataLocation.$get(), {
    200: (location) => ({ ok: true, location }) as const,
  });
  return result.ok ? result.location : null;
}

/**
 * データのフォルダの大きさを読む。サーバーが測り終えてから答えるので、10秒以上かかることがある。
 *
 * @param signal 待つのをやめる合図。出たら、通信を切る。
 * @returns 大きさ(バイト)。サーバーが測れなかったときと、読めなかったときは null。例外は投げない。
 */
export async function fetchWorkspaceBytes(
  signal: AbortSignal,
): Promise<number | null> {
  const result = await settle(
    dataLocation.usage.$get(undefined, { init: { signal } }),
    { 200: (usage) => ({ ok: true, usage }) as const },
  );
  return result.ok ? result.usage.workspaceBytes : null;
}
