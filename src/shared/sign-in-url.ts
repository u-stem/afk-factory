/**
 * サインインの番号を画面に渡す URL。`afkctl` が作り、画面が読む。
 *
 * ハッシュの形は、サーバー(`server/domain/sign-in.ts`)にも写しがある。サーバーは `shared` を import できないためである。
 * 食い違いは、`sign-in-url-server-parity.small.test.ts` が見つける。
 */

const PREFIX = "#sign-in=";

/**
 * サインインの番号を添えた、画面の URL。画面は、番号をアクセスキーと取り替えてから表示する。
 *
 * @param url 画面の URL。
 * @param code サーバーが作った番号。
 */
export function signInScreenUrl(url: string, code: string): string {
  const target = new URL(url);
  target.hash = `${PREFIX}${encodeURIComponent(code)}`;
  return target.href;
}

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
