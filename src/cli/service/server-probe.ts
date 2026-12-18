import { z } from "zod";

import type { Transport } from "@/cli/client";
import type { ServerFacts } from "@/cli/service/host";
import { isCommit, isReleaseTag } from "@/cli/version";

// サーバーの答えを待つ時間の上限(ミリ秒)。止めるかどうかを決める問い合わせなので、短く切る。
const TIMEOUT_MS = 2000;

// 読むのは、実行が進行中かと、版だけである。形の合わない版は、使わない。
const Body = z.object({
  running: z.boolean(),
  version: z.object({ tag: z.unknown(), commit: z.unknown() }).optional(),
});

function known(
  value: unknown,
  fits: (text: string) => boolean,
): string | undefined {
  return typeof value === "string" && fits(value) ? value : undefined;
}

/**
 * 127.0.0.1 の、そのポートのサーバーに、状態を問い合わせる。
 *
 * つながらないとき、時間内に答えないとき、答えが読めないときは、undefined にする。
 * 止める前の確かめに使うので、問い合わせられないことは、失敗にしない。守るものがないとみなす。
 *
 * @param port 問い合わせるポート。
 * @param transport HTTP を送る関数。
 * @param timeoutMs 待つ時間の上限(ミリ秒)。
 */
export async function probeServer(
  port: number,
  transport: Transport,
  timeoutMs = TIMEOUT_MS,
): Promise<ServerFacts | undefined> {
  try {
    const response = await transport(`http://127.0.0.1:${port}/api/factory`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return undefined;
    const body = Body.safeParse(await response.json());
    if (!body.success) return undefined;
    return {
      running: body.data.running,
      tag: known(body.data.version?.tag, isReleaseTag),
      commit: known(body.data.version?.commit, isCommit),
    };
  } catch {
    return undefined;
  }
}
