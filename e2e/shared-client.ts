/**
 * テストが自分で起こすサーバーに、共有のサーバーが作った画面を配らせる。サーバーの起動の前に読む(`--preload`)。
 *
 * サーバーは、画面を、最初に開かれたときに作る。テストごとに作ると、4つのワーカーが CI のコアを取り合い、ほかのテストの待ちが足りなくなる。
 * そこで、サーバーが読む `index.html` を、共有のサーバーへ取りに行く関数に差し替える。サーバーのコードは変えない。
 */

import { plugin } from "bun";

/** 画面を取りに行くサーバーの URL を渡す環境変数。 */
export const SHARED_CLIENT_VARIABLE = "AFK_E2E_CLIENT_URL";

const source = process.env[SHARED_CLIENT_VARIABLE];

if (source !== undefined) {
  plugin({
    name: "shared-client",
    setup(build) {
      build.onLoad({ filter: /\/src\/client\/index\.html$/ }, () => ({
        loader: "object",
        exports: {
          default: (request: Request) => {
            // パスだけを移す。`//` で始まるパスは、`new URL(パス, 元)` に渡すと、ホストの名前と読まれるため。
            const url = new URL(source);
            url.pathname = new URL(request.url).pathname;
            return fetch(url);
          },
        },
      }));
    },
  });
}
