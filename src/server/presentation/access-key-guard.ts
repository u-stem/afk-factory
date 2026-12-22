import { createMiddleware } from "hono/factory";

import { bearerToken } from "@/server/presentation/bearer-token";

/**
 * アクセスキーが合っているかを答える関数。
 *
 * かかる時間が値によらない方法で比べるものを、`server/main.ts` が渡す。
 */
export type Authorize = (token: string) => boolean;

/**
 * API と MCP の入口を、アクセスキーで守る middleware。
 *
 * `Authorization: Bearer <鍵>` のない要求は、本文を読まずに 401 で断る。`requestGuard` の後に置く。
 *
 * 守る相手は、この Mac のループバックに届き、`Host` を偽れるが、ホストのファイルを読めず、利用者のブラウザも動かせないもの
 * (コンテナの中のプログラムなど)である。`requestGuard` は、ブラウザでない送信を通すので、これだけでは防げない。
 *
 * `WWW-Authenticate` には、認可サーバーの場所を書かない。OAuth は使わないためである(`oauth-refusal.ts`)。
 *
 * @param authorize アクセスキーが合っているかを答える関数。
 */
export function accessKeyGuard(authorize: Authorize) {
  return createMiddleware(async (c, next) => {
    const token = bearerToken(c.req.header("Authorization"));
    if (token === null || !authorize(token)) {
      return c.json({ error: "Unauthorized" }, 401, {
        "WWW-Authenticate": 'Bearer realm="afk-factory"',
      });
    }
    return next();
  });
}
