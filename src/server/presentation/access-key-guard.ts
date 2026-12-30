import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

import { APP_NAME } from "@/server/domain/app-name";
import { bearerToken } from "@/server/presentation/bearer-token";

/**
 * アクセスキーが合っているかを答える関数。
 *
 * かかる時間が値によらない方法で比べるものを、`server/main.ts` が渡す。
 */
export type Authorize = (token: string) => boolean;

/**
 * 鍵がないか、合わない要求への答え。
 *
 * `WWW-Authenticate` には、認可サーバーの場所を書かない。OAuth は使わないためである(`oauth-refusal.ts`)。
 *
 * @param c 断る要求。
 */
export function unauthorized(c: Context): Response {
  return c.json({ error: "Unauthorized" }, 401, {
    "WWW-Authenticate": `Bearer realm="${APP_NAME}"`,
  });
}

/**
 * API と MCP の入口を、アクセスキーで守る middleware。
 *
 * `Authorization: Bearer <鍵>` のない要求は、本文を読まずに 401 で断る。`requestGuard` の後に置く。
 *
 * 守る相手は、この Mac のループバックに届き、`Host` を偽れるが、ホストのファイルを読めず、利用者のブラウザも動かせないもの
 * (コンテナの中のプログラムなど)である。`requestGuard` は、ブラウザでない送信を通すので、これだけでは防げない。
 *
 * @param authorize アクセスキーが合っているかを答える関数。
 */
export function accessKeyGuard(authorize: Authorize) {
  return createMiddleware(async (c, next) => {
    const token = bearerToken(c.req.header("Authorization"));
    if (token === null || !authorize(token)) {
      return unauthorized(c);
    }
    return next();
  });
}
