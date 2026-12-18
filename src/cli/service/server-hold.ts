import type { Transport } from "@/cli/client";
import type { HoldResult } from "@/cli/service/host";

// 止める頼みの答えを待つ時間の上限(ミリ秒)。止める操作は、ログインを読まないので、短くてよい。
const HOLD_TIMEOUT_MS = 5000;

// 止める口の URL。サーバーが 127.0.0.1 だけで待ち受けるので、ホストは固定する。
function holdUrl(port: number): string {
  return `http://127.0.0.1:${port}/api/factory/hold`;
}

/**
 * 127.0.0.1 の、そのポートのサーバーに、新しい作業の開始を止めてもらう。
 *
 * 止める口がない古いサーバーは、404 で答える。その答えだけを `unsupported` にする。
 * つながらないか、時間内に答えないか、404 以外の失敗は、`failed` にする。投げない。
 *
 * @param port サーバーのポート。
 * @param seconds 止める長さ(秒)。サーバーが決める範囲の中の整数。
 * @param transport HTTP を送る関数。
 */
export async function holdServer(
  port: number,
  seconds: number,
  transport: Transport,
): Promise<HoldResult> {
  try {
    const response = await transport(holdUrl(port), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seconds }),
      signal: AbortSignal.timeout(HOLD_TIMEOUT_MS),
    });
    if (response.ok) return "held";
    return response.status === 404 ? "unsupported" : "failed";
  } catch {
    return "failed";
  }
}

/**
 * 127.0.0.1 の、そのポートのサーバーに、頼んだ止めをやめてもらう。
 *
 * 届かなくても、投げない。止めには期限があり、サーバーが自分で解くため。
 *
 * @param port サーバーのポート。
 * @param transport HTTP を送る関数。
 */
export async function releaseServer(
  port: number,
  transport: Transport,
): Promise<void> {
  try {
    await transport(holdUrl(port), {
      method: "DELETE",
      signal: AbortSignal.timeout(HOLD_TIMEOUT_MS),
    });
  } catch {
    // 期限が来れば、サーバーが自分で解く。
  }
}
