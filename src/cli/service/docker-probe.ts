import { z } from "zod";

import type { Transport } from "@/cli/client";
import { DOCKER_PROBLEMS, type DockerAnswer } from "@/cli/service/host";

const Body = z.object({
  version: z.string().nullable(),
  problem: z.enum(DOCKER_PROBLEMS).nullable(),
});

// サーバーは、`sbx` の答えを、1つごとに10秒まで待つ。
const TIMEOUT_MS = 30_000;

/**
 * 127.0.0.1 の、そのポートのサーバーに、VM を使う準備の様子を問い合わせる。
 *
 * @param port サーバーのポート。
 * @param transport HTTP を送る関数。
 * @returns 様子。答えないか、読めないか、この版の知らない様子なら undefined。投げない。
 */
export async function readDocker(
  port: number,
  transport: Transport,
): Promise<DockerAnswer | undefined> {
  try {
    const response = await transport(`http://127.0.0.1:${port}/api/docker`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? Body.parse(await response.json()) : undefined;
  } catch {
    return undefined;
  }
}
