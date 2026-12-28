/**
 * テストが自分で起こすサーバーに、共有のサーバーが作った画面を配らせる。サーバーの起動の前に読む(`--preload`)。
 *
 * サーバーは、画面を、最初に開かれたときに作る。テストごとに作ると、4つのワーカーが CI のコアを取り合い、ほかのテストの待ちが足りなくなる。
 * そこで、サーバーが読む `index.html` を、共有のサーバーへ取りに行く関数に差し替える。サーバーのコードは変えない。
 */

import { plugin } from "bun";

/** 画面を取りに行くサーバーの URL を渡す環境変数。 */
export const SHARED_CLIENT_VARIABLE = "AFK_E2E_CLIENT_URL";

// 差し替えた応答に付ける印。
const MARK = "x-shared-client";

/**
 * サーバーが、共有のサーバーの画面を配っていることを確かめる。
 *
 * 差し替えが効かないと、サーバーは黙って自分で画面を作り、テストはそのまま通ってしまうため。
 *
 * @param url 確かめるサーバーの URL。
 * @throws 画面を配れないときと、自分で画面を作っているとき。
 */
export async function assertSharedClient(url: string): Promise<void> {
  const { ok, status, headers } = await fetch(url);
  if (!ok) {
    throw new Error(`The server did not serve the client: HTTP ${status}`);
  }
  if (!headers.has(MARK)) {
    throw new Error(
      "The server built the client by itself: e2e/shared-client.ts did not replace src/client/index.html",
    );
  }
}

const source = process.env[SHARED_CLIENT_VARIABLE];

if (source !== undefined) {
  plugin({
    name: "shared-client",
    setup(build) {
      build.onLoad({ filter: /\/src\/client\/index\.html$/ }, () => ({
        loader: "object",
        exports: {
          default: async (request: Request) => {
            // パスだけを移す。`//` で始まるパスは、`new URL(パス, 元)` に渡すと、ホストの名前と読まれるため。
            const url = new URL(source);
            url.pathname = new URL(request.url).pathname;
            const { body, status, headers } = await fetch(url);
            const marked = new Headers(headers);
            marked.set(MARK, "1");
            return new Response(body, { status, headers: marked });
          },
        },
      }));
    },
  });
}
