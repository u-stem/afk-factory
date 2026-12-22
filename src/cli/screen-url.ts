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
