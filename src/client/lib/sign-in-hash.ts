// サーバー(`server/domain/sign-in.ts`)が作る形の写し。食い違いは `cli/sign-in-hash-parity.small.test.ts` が見つける。
const PREFIX = "#sign-in=";

/**
 * URL のハッシュから、サインインの番号を読む。
 *
 * @param hash `window.location.hash`。
 * @returns 番号。サインインのハッシュでなければ undefined。
 */
export function takeSignInCode(hash: string): string | undefined {
  if (!hash.startsWith(PREFIX)) return undefined;
  const code = hash.slice(PREFIX.length);
  return code === "" ? undefined : code;
}

/**
 * `localhost` で開いた画面の、`127.0.0.1` の URL。
 *
 * サーバーは 127.0.0.1 だけで待ち受ける。`localhost` は `::1` にも解決されうるので、そのオリジンには、アクセスキーを置かない。
 * `::1` で待ち受けるほかのもの(コンテナが公開したポートなど)が、同じオリジンとして鍵を読めるためである。
 *
 * @param href 開いた画面の URL。
 * @returns 移る先。`localhost` でなければ undefined。
 */
export function loopbackLocation(href: string): string | undefined {
  const url = new URL(href);
  if (url.hostname !== "localhost") return undefined;
  url.hostname = "127.0.0.1";
  return url.href;
}
