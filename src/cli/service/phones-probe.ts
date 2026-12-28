import type { hc, InferResponseType } from "hono/client";
import { z } from "zod";

import type { Transport } from "@/cli/client";
import type { PhonesAnswer, TunnelKind } from "@/cli/service/host";
import type { AppType } from "@/server/presentation/api";

type PhonesRoute = ReturnType<typeof hc<AppType>>["api"]["phones"]["$get"];

// サーバーが答える様子の名前。サーバーが増やすと、型が合わなくなって気づく。
const KINDS: Readonly<
  Record<InferResponseType<PhonesRoute, 200>["tunnel"]["kind"], true>
> = {
  missing: true,
  not_running: true,
  signed_out: true,
  no_owner: true,
  no_https: true,
  not_served: true,
  public: true,
  shared: true,
  moved: true,
  ready: true,
};

function isTunnelKind(text: string): text is TunnelKind {
  return Object.hasOwn(KINDS, text);
}

// サーバーは、次に流すコマンドも答えるが、読まない。`afkctl` は、管理者の権限で動かすものを、自分の表から組み立てる。
const Body = z.object({
  phones: z.array(z.unknown()),
  tunnel: z.object({ kind: z.string(), host: z.string().nullable() }),
});

// サーバーは、Tailscale の答えを3秒まで待つ。
const TIMEOUT_MS = 8000;

/**
 * 127.0.0.1 の、そのポートのサーバーに、スマホをつなぐ様子を問い合わせる。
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
    if (!isTunnelKind(tunnel.kind)) return undefined;
    return { kind: tunnel.kind, host: tunnel.host, registered: phones.length };
  } catch {
    return undefined;
  }
}
