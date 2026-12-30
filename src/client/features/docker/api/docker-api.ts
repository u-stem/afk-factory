import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";
import type { DockerOverview } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/docker` のような、オリジンからのパスになる。
const docker = createApiClient<AppType>().api.docker;

/**
 * Docker を使う作業の、準備と VM の様子を読む。答えるまで、1秒ほどかかる。
 *
 * @returns 様子。読めなかったときは undefined。例外は投げない。
 */
export async function fetchDockerOverview(): Promise<
  DockerOverview | undefined
> {
  const result = await settle(docker.$get(), {
    200: (overview) => ({ ok: true, overview }) as const,
  });
  return result.ok ? result.overview : undefined;
}
