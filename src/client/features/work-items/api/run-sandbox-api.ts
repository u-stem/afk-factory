import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";
import type { RunSandbox } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/work-items` のような、オリジンからのパスになる。
const workItems = createApiClient<AppType>().api["work-items"];

/**
 * タスクの最新の実行が使う VM の様子を読む。
 *
 * @param id タスクの ID。URL から来た値で、UUID の形とは限らない。
 * @returns VM の様子。VM がなければ null。読めなかったときは undefined。例外は投げない。
 */
export async function fetchRunSandbox(
  id: string,
): Promise<RunSandbox | null | undefined> {
  const result = await settle(
    workItems[":id"].sandbox.$get({ param: { id: encodeURIComponent(id) } }),
    {
      200: ({ sandbox }) => ({ ok: true, sandbox }) as const,
      404: () => ({ ok: false }) as const,
      503: () => ({ ok: false }) as const,
    },
  );
  return result.ok ? result.sandbox : undefined;
}
