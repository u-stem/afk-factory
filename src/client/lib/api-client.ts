import type { Env, Hono, Schema } from "hono";
import { hc } from "hono/client";

import { apiFetch, uncountedApiFetch } from "@/client/lib/api-fetch";

/**
 * 画面が API を呼ぶ、型付きのクライアントを作る。アクセスキーを添える。
 *
 * 画面の API の呼び出しは、すべてこれを通す。`hc` を直に呼ぶと鍵が付かないので、
 * `src/architecture.medium.test.ts` が断る。
 * 呼び出し先は画面と同じオリジンで、パスは `/api/factory` のような、オリジンからのパスになる。
 *
 * @typeParam App API の型(`AppType`)。共有の置き場はサーバーの型を読めないので、呼ぶ側が渡す。
 * @param options.uncounted 変えた回数(`apiChanges`)に数えないか。タスクと統計の内容を変えず、画面が自分から送る要求に付ける。
 *   数えると、送るたびに、前に読めた内容で開く画面(`createKeptScreens`)が、読み直しを待つ。
 */
export function createApiClient<App extends Hono<Env, Schema, string>>({
  uncounted = false,
}: { readonly uncounted?: boolean } = {}) {
  return hc<App>("/", {
    fetch: uncounted ? uncountedApiFetch : apiFetch,
  });
}
