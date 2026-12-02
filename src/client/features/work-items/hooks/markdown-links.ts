// 相対の URL を解決するための、どこにもつながらない基準。
const BASE = new URL("https://base.invalid/");

const SAFE_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * 説明の Markdown のリンクの URL のうち、開いてよいものだけを残す。
 *
 * react-markdown の既定は `mailto:` なども通すので、`urlTransform` に渡して絞る。
 *
 * @param url Markdown に書かれた URL。
 * @returns `http:` と `https:` の URL と、同じオリジンを指す相対の URL はそのまま返す。
 *     それ以外は undefined を返し、react-markdown はその属性を外す。
 */
export function toSafeHref(url: string): string | undefined {
  if (URL.canParse(url)) {
    return SAFE_PROTOCOLS.has(new URL(url).protocol) ? url : undefined;
  }
  // `//evil.test` や `/\evil.test` は、相対に見えて別のホストを指すので、解決した先で確かめる。
  if (!URL.canParse(url, BASE)) return undefined;
  return new URL(url, BASE).origin === BASE.origin ? url : undefined;
}
