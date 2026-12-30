// 画面のファイルの名前。Bun が、HTML の指すスクリプトなどに、中身のハッシュを入れて付ける(例: `/chunk-rs94xej7.js`)。
// 直下の、この形のものだけを渡す。`/api` や `/mcp` など、ほかの入口には当たらない。
const FILE = /^\/[\w-]+\.(?:js|css|woff2|png|svg)$/;

const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/**
 * 画面のファイルを、それを持つサーバーから取り、そのまま返す関数を作る。
 *
 * Bun が HTML の取り込みから作るファイルは、サーバーの関数を通らずに返る。
 * 圧縮など、返す前に手を加えたい入口が、ファイルを自分の関数で返せるようにする。
 *
 * ファイルの名前でないパスには、すべて画面の HTML を返す。画面の中のどの場所を開いても、同じ HTML だからである。
 * パスをそのまま渡すと、持つ側のサーバーの、ほかの入口に届く。
 * 渡すヘッダーは `If-None-Match` だけである。鍵などを、別の入口へ運ばないためである。
 *
 * @param load ファイルを持つサーバーから、パスの中身を取る関数。
 * @returns 要求に、ファイルか HTML を返す関数。読むだけでない要求には、405 を返す。
 */
export function createClientFiles(
  load: (
    path: string,
    init: { readonly method: string; readonly headers: Headers },
  ) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (!READ_METHODS.has(request.method)) {
      return new Response(null, {
        status: 405,
        headers: { Allow: [...READ_METHODS].join(", ") },
      });
    }
    const { pathname } = new URL(request.url);
    const headers = new Headers();
    const known = request.headers.get("If-None-Match");
    if (known !== null) headers.set("If-None-Match", known);
    return load(FILE.test(pathname) ? pathname : "/", {
      method: request.method,
      headers,
    });
  };
}
