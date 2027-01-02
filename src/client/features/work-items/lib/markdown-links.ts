// 相対の URL を解決するための、どこにもつながらない基準。
const BASE = new URL("https://base.invalid/");

const SAFE_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * 説明の Markdown のリンクの URL のうち、開いてよいものだけを残す。
 *
 * react-markdown の既定は `mailto:` なども通すので、`urlTransform` に渡して絞る。
 * `notes/a` や `?q=1` のような相対の URL は、画面の URL(`/items/$id`)を基準に解くと
 * 書いた人が思った先にならないので、残さない。
 *
 * @param url Markdown に書かれた URL。
 * @returns `http:` と `https:` の URL、`/` で始まる同じオリジンのパス、`#` で始まる断片はそのまま返す。
 *     それ以外は undefined を返し、react-markdown はその属性を外す。
 */
export function toSafeHref(url: string): string | undefined {
  if (URL.canParse(url)) {
    return SAFE_PROTOCOLS.has(new URL(url).protocol) ? url : undefined;
  }
  if (url.startsWith("#")) return url;
  if (!url.startsWith("/")) return undefined;
  // `//evil.test` や `/\evil.test` は、相対に見えて別のホストを指すので、解決した先で確かめる。
  if (!URL.canParse(url, BASE)) return undefined;
  return new URL(url, BASE).origin === BASE.origin ? url : undefined;
}

/** `toSafeHref` を通ったリンクの行き先の種類。 */
export type LinkKind = "internal" | "server" | "fragment" | "external";

// サーバーが答える API の道。画面のルーターは知らないので、ルーターで移ると 404 の画面になる。
const SERVER_PATH = /^\/api(?:\/|$)/;

/**
 * `toSafeHref` を通ったリンクが、どこへ向かうかを分ける。
 *
 * @param href `toSafeHref` が返した URL。ほかの文字列は想定しない。
 * @returns `#` で始まるものは fragment、`/api` の下の同じオリジンのパスは server
 *     (全体を読み込み直して開く)、それ以外の `/` で始まるパスは internal(ルーターで移る)、
 *     絶対の URL は external。解決できないパスも external にする(ルーターへ渡さず、
 *     `rel` を付けた、ふつうのリンクにとどめるため)。
 */
export function classifyHref(href: string): LinkKind {
  if (href.startsWith("#")) return "fragment";
  if (!href.startsWith("/")) return "external";
  // `toSafeHref` を通った値は解決できるが、ここで投げないように守っておく。
  if (!URL.canParse(href, BASE)) return "external";
  // `/a/../api/x` のような書き方も、解決した先の道で見分ける。
  return SERVER_PATH.test(new URL(href, BASE).pathname) ? "server" : "internal";
}

/**
 * 入力の途中の画面で、押したリンクを新しいタブで開くための URL を決める。
 *
 * @param href 押したリンクの `href`。
 * @param page 今の画面の絶対の URL。
 * @returns 新しいタブで開く絶対の URL。同じ画面の中の `#` への移動と、解決できない URL は undefined で、リンクの動きに任せる。
 */
export function newTabUrl(href: string, page: string): string | undefined {
  if (href.startsWith("#") || !URL.canParse(href, page)) return undefined;
  const target = new URL(href, page);
  const withoutHash = ({ origin, pathname, search }: URL) =>
    origin + pathname + search;
  return target.hash !== "" &&
    withoutHash(target) === withoutHash(new URL(page))
    ? undefined
    : target.href;
}
