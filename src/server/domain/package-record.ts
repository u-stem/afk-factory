import type { PackageLookupFailure } from "@/server/domain/added-dependencies";

/**
 * パッケージの `exports` の入口1つ。
 *
 * `key` は `.` か `./vercel` のような書き方のまま持つ。`*` を含むこともある。
 * `blocked` は、`null` を書いて、入口を閉じたもの。
 */
export type PackageEntry = {
  readonly key: string;
  readonly blocked: boolean;
};

/** npm のレジストリの記録にある、1つの版の中身のうち、使うもの。文字列は、どれもパッケージを作った人が書いた文である。 */
export type PackageManifest = {
  readonly version: string;
  /** 公開した日時。記録になければ null。 */
  readonly publishedAt: Date | null;
  /** 非推奨の印に添えた文。文のない印は空の文字列。印がなければ null。 */
  readonly deprecated: string | null;
  readonly engines: ReadonlyMap<string, string>;
  /** `exports` の入口。`exports` を持たない版は null で、どのファイルも読める。 */
  readonly entries: readonly PackageEntry[] | null;
  /** `peerDependencies` の、名前と範囲。 */
  readonly peers: ReadonlyMap<string, string>;
};

/**
 * パッケージ1つの記録を読んだ結果。
 *
 * `versions` は、頼んだ範囲と同じ順の版の中身である。範囲に合う版がなければ null。
 * `latest` は、dist-tag の `latest` が指す版の中身である。決まらなければ null。
 */
export type PackageRecord =
  | {
      readonly kind: "found";
      readonly versions: readonly (PackageManifest | null)[];
      readonly latest: PackageManifest | null;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown"; readonly reason: PackageLookupFailure };

/**
 * `package.json` の `exports` の値から、入口を読む。
 *
 * キーが `.` で始まらない値(文字列、配列、条件の表)は、`.` だけを開いた書き方である。
 *
 * @param value `exports` の値。
 * @returns 入口。`exports` がなければ null。
 */
export function exportedEntries(
  value: unknown,
): readonly PackageEntry[] | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "object" && !Array.isArray(value)) {
    const entries = Object.entries(value);
    if (entries.some(([key]) => key.startsWith("."))) {
      return entries.map(([key, target]) => ({
        key,
        blocked: target === null,
      }));
    }
  }
  return [{ key: ".", blocked: false }];
}

// キーを、`*` の前と後に分ける。末尾が `/` のキーは、フォルダを開く古い書き方で、`/*` と同じである。
function patternOf(
  key: string,
): { readonly prefix: string; readonly suffix: string } | undefined {
  if (key.endsWith("/")) return { prefix: key, suffix: "" };
  const star = key.indexOf("*");
  return star < 0
    ? undefined
    : { prefix: key.slice(0, star), suffix: key.slice(star + 1) };
}

// 入口が開いているか。Node と同じく、同じキーを先に、次に `*` の前が長いもの、同じ長さならキー全体が長いものを見る。
function isOpen(key: string, entries: readonly PackageEntry[]): boolean {
  const exact = entries.find((entry) => entry.key === key);
  if (exact !== undefined) return !exact.blocked;
  const best = entries
    .flatMap((entry) => {
      const pattern = patternOf(entry.key);
      return pattern !== undefined &&
        key.startsWith(pattern.prefix) &&
        key.endsWith(pattern.suffix)
        ? [
            {
              blocked: entry.blocked,
              length: pattern.prefix.length,
              keyLength: entry.key.length,
            },
          ]
        : [];
    })
    .toSorted((a, b) => b.length - a.length || b.keyLength - a.keyLength)[0];
  return best !== undefined && !best.blocked;
}

// 2つの `*` のキーの両方に当たる入口の見本。重ならなければ undefined。
function commonKey(a: string, b: string): string | undefined {
  const [first, second] = [patternOf(a), patternOf(b)];
  if (first === undefined || second === undefined) return undefined;
  const [prefix, shortPrefix] =
    first.prefix.length >= second.prefix.length
      ? [first.prefix, second.prefix]
      : [second.prefix, first.prefix];
  const [suffix, shortSuffix] =
    first.suffix.length >= second.suffix.length
      ? [first.suffix, second.suffix]
      : [second.suffix, first.suffix];
  return prefix.startsWith(shortPrefix) && suffix.endsWith(shortSuffix)
    ? `${prefix}*${suffix}`
    : undefined;
}

// 後の版が閉じたキーに当たる入口のうち、前の版で開いていて、後の版で開いていないものがあるか。
function isNewlyBlocked(
  key: string,
  before: readonly PackageEntry[],
  after: readonly PackageEntry[],
): boolean {
  // `*` のキーは、前の版の開いたキーと重なる所(`./features/*.js` と `./features/internal/*` なら `./features/internal/*.js`)で見る。
  const samples = [
    key,
    ...before
      .filter((entry) => !entry.blocked)
      .flatMap((entry) => commonKey(key, entry.key) ?? []),
  ];
  return samples.some(
    (sample) => isOpen(sample, before) && !isOpen(sample, after),
  );
}

/**
 * `*` を含む、開いた入口があるか答える。
 *
 * そのような版が開いているファイルは、`exports` だけでは決まらないので、入口をすべて並べて照らせない。
 *
 * @param entries 版の入口。
 */
export function opensPattern(entries: readonly PackageEntry[]): boolean {
  return entries.some(
    (entry) => !entry.blocked && patternOf(entry.key) !== undefined,
  );
}

/**
 * 前の版で開いていて、後の版で開いていない入口を返す。
 *
 * 前の版のキーのほかに、後の版が新しく閉じたキー(`null`)も返す。前の版が `./*` だけを持つときも、閉じた入口が分かるようにするため。
 *
 * @param before 前の版の入口。
 * @param after 後の版の入口。
 * @returns 入口のキー。前の版のキーが先で、`before` の順。続けて、後の版が閉じたキーを、`after` の順。
 */
export function removedEntries(
  before: readonly PackageEntry[],
  after: readonly PackageEntry[],
): readonly string[] {
  const gone = before.filter(
    (entry) => !entry.blocked && !isOpen(entry.key, after),
  );
  const closed = after.filter(
    (entry) => entry.blocked && isNewlyBlocked(entry.key, before, after),
  );
  return [...new Set([...gone, ...closed].map((entry) => entry.key))];
}
