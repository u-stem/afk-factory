import { z } from "zod";

import type { Transport } from "@/cli/client";
import { type PhonesAnswer, TUNNEL_KINDS } from "@/cli/service/host";

// サーバーは、次に流すコマンドも答えるが、読まない。`afkctl` は、管理者の権限で動かすものを、自分の表から組み立てる。
const Body = z.object({
  phones: z.array(z.unknown()),
  tunnel: z.object({ kind: z.enum(TUNNEL_KINDS), host: z.string().nullable() }),
});

// サーバーは、Tailscale の答えを3秒まで待つ。
const TIMEOUT_MS = 8000;

/**
 * 127.0.0.1 の、そのポートのサーバーに、デバイスをつなぐ様子を問い合わせる。
 *
 * @param port サーバーのポート。
 * @param transport HTTP を送る関数。
 * @returns 様子。答えないか、読めないか、この版の知らない様子なら undefined。投げない。
 */
export async function readPhones(
  port: number,
  transport: Transport,
): Promise<PhonesAnswer | undefined> {
  try {
    const response = await transport(`http://127.0.0.1:${port}/api/phones`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const { phones, tunnel } = Body.parse(await response.json());
    return { kind: tunnel.kind, host: tunnel.host, registered: phones.length };
  } catch {
    return undefined;
  }
}
