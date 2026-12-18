/**
 * 画面のコードが、サーバーが今配っているものと同じかを、読み込んだ資産の URL で決める。
 *
 * 本番のサーバーは、HTML が指すスクリプトと CSS の名前に、中身のハッシュを入れる(例: `/chunk-rs94xej7.js`)。
 * 中身が変わらなければ、サーバーを起こし直しても、名前は変わらない。中身が変われば、名前も変わる。
 * HTML 自体は、毎回確かめさせる(`Cache-Control: no-cache`)ので、配られている HTML が指す名前は、いつも最新である。
 * 開発用のサーバー(`bun dev`)は、ファイルを直すたびに名前が変わる。そこでは使わない。
 */

/** `querySelectorAll` が返す要素のうち、このファイルが使う口。 */
type AssetElement = { getAttribute(name: string): string | null };

// 画面のコードを運ぶもの。スクリプトと、スタイルシート。アイコンや manifest は、コードではないので含めない。
const ASSET_SELECTOR = 'script[src], link[rel="stylesheet"][href]';

/**
 * 文書が読み込む、スクリプトとスタイルシートの URL を集める。
 *
 * 同じサイトの URL(`/` で始まる)だけを集める。拡張機能などが足す、別のサイトのものを、含めないため。
 *
 * @param root 文書。サーバーが配った HTML を解析した文書でもよい。
 * @returns 並べ替えて、重複を除いた URL。
 */
export function assetUrls(root: {
  querySelectorAll(selectors: string): Iterable<AssetElement>;
}): readonly string[] {
  const urls = new Set<string>();
  for (const element of root.querySelectorAll(ASSET_SELECTOR)) {
    const url = element.getAttribute("src") ?? element.getAttribute("href");
    if (url?.startsWith("/") === true && !url.startsWith("//")) urls.add(url);
  }
  return [...urls].toSorted();
}

/**
 * 画面を開いたときの資産と、サーバーが今配っている資産を比べて、画面のコードが古いかを決める。
 *
 * どちらかが分からないとき(取れなかった、1つも見つからなかった)は、古いと決めない。
 *
 * @param loaded 画面を開いたときの URL。比べない場合は null。
 * @param served サーバーが今配っている HTML が指す URL。取れなければ null。
 */
export function assetsOutdated(
  loaded: readonly string[] | null,
  served: readonly string[] | null,
): boolean {
  if (loaded === null || served === null) return false;
  if (loaded.length === 0 || served.length === 0) return false;
  return loaded.join("\n") !== served.join("\n");
}
