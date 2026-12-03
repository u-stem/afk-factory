// glob の記号と、それに当たる正規表現。`**/` を `**` より先に見つけるため、長いものから並べる。
const WILDCARDS: ReadonlyMap<string, string> = new Map([
  ["**/", "(?:.*/)?"],
  ["**", ".*"],
  ["*", "[^/]*"],
]);

const WILDCARD = /(\*\*\/|\*\*|\*)/;

const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/**
 * パスが glob に合うかを答える。
 *
 * `*` は `/` をまたがない0文字以上に、`**` は `/` をまたぐ0文字以上に合う。
 * `/` が続く `**` は0個以上のフォルダに合うので、`**` と `/a` を続けた glob は直下の `a` にも合う。
 * ほかの文字は、そのまま比べる。パスの全体が合うときだけ合うとする。
 * domain では `Bun.Glob` を使えないので、ここで照合する。
 *
 * @param pattern glob。リポジトリ直下からのパス。
 * @param path リポジトリ直下からのパス。
 */
export function matchesGlob(pattern: string, path: string): boolean {
  const source = pattern
    .split(WILDCARD)
    .map((part) => WILDCARDS.get(part) ?? part.replace(REGEXP_SPECIAL, "\\$&"))
    .join("");
  return new RegExp(`^${source}$`).test(path);
}
