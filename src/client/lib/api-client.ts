import type { Env, Hono, Schema } from "hono";
import { hc } from "hono/client";

import { apiFetch } from "@/client/lib/api-fetch";

/**
 * 画面が API を呼ぶ、型付きのクライアントを作る。アクセスキーを添える。
 *
 * 画面の API の呼び出しは、すべてこれを通す。`hc` を直に呼ぶと鍵が付かないので、
 * `src/architecture.medium.test.ts` が断る。
 * 呼び出し先は画面と同じオリジンで、パスは `/api/factory` のような、オリジンからのパスになる。
 *
 * @typeParam App API の型(`AppType`)。共有の置き場はサーバーの型を読めないので、呼ぶ側が渡す。
 */
export function createApiClient<App extends Hono<Env, Schema, string>>() {
  return hc<App>("/", { fetch: apiFetch });
}
