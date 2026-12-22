/**
 * 画面の URL を作る。
 *
 * 接続先は、`parseBaseUrl` を通した URL(ループバックの `http`)である。パスは、画面のルート(`/items/$id`)に合わせる。
 * ID は、そのまま入れずに符号化するので、ID の中身が、宛先やパスの区切りになることはない。
 *
 * @param base 接続先の URL(`parseBaseUrl` を通したもの)。
 * @param itemId 作業項目の ID。省くと、画面の入口。
 * @returns 画面の URL。
 */
export function screenUrl(base: string, itemId?: string): string {
  return itemId === undefined
    ? base
    : `${base}/items/${encodeURIComponent(itemId)}`;
}

/**
 * サインインの番号を添えた、画面の URL。画面は、番号をアクセスキーと取り替えてから表示する。
 *
 * ハッシュの形は、サーバー(`server/domain/sign-in.ts`)の写しである。食い違いは `sign-in-hash-parity.small.test.ts` が見つける。
 *
 * @param url 画面の URL。
 * @param code サーバーが作った番号。
 */
export function signInScreenUrl(url: string, code: string): string {
  const target = new URL(url);
  target.hash = `sign-in=${encodeURIComponent(code)}`;
  return target.href;
}
