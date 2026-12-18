// リリースのタグは、セマンティックバージョンの `vX.Y.Z` に固定する。
// 先頭に 0 を付けた数と、プレリリースやビルドの印は、受けない。タグの名前が、版の1つに決まるようにするため。
// 次の版の決め方(コミットの書き方から上げる桁を選ぶ)は、`tools/release/` が持つ。ここには、名前の形と並びの決まりだけを書く。
const RELEASE_TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/** リリースの版。 */
export type ReleaseVersion = {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
};

/**
 * タグの名前から、版を読む。
 *
 * @param name タグの名前。
 * @returns 版。`vX.Y.Z` の形でないか、数が安全な整数に収まらなければ null。
 */
export function parseReleaseTag(name: string): ReleaseVersion | null {
  const match = RELEASE_TAG.exec(name);
  if (match === null) return null;
  const [major, minor, patch] = [match[1], match[2], match[3]].map(Number);
  if (
    major === undefined ||
    minor === undefined ||
    patch === undefined ||
    ![major, minor, patch].every(Number.isSafeInteger)
  ) {
    return null;
  }
  return { major, minor, patch };
}

/**
 * タグの名前から、先頭の `v` を除いた版(`X.Y.Z`)を作る。
 *
 * @param tag タグの名前。
 * @returns `X.Y.Z`。`vX.Y.Z` の形でなければ null。
 */
export function releaseVersionOf(tag: string): string | null {
  const version = parseReleaseTag(tag);
  return version === null
    ? null
    : `${version.major}.${version.minor}.${version.patch}`;
}

/** 版から、タグの名前を作る。 */
export function formatReleaseTag(version: ReleaseVersion): string {
  return `v${version.major}.${version.minor}.${version.patch}`;
}

/** 名前が、リリースのタグ(`vX.Y.Z`)の形か。 */
export function isReleaseTag(name: string): boolean {
  return parseReleaseTag(name) !== null;
}

/**
 * 2つの版を、数の大きさで比べる。
 *
 * @returns `a` が後なら正、先なら負、同じなら 0。
 */
export function compareReleaseVersions(
  a: ReleaseVersion,
  b: ReleaseVersion,
): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/**
 * 名前の中から、いちばん大きい版のリリースのタグを選ぶ。
 *
 * 文字の並びではなく、数の大きさで比べる(`v0.10.0` は `v0.9.0` より後)。
 *
 * @param names タグの名前。リリースのタグでないものは、無視する。
 * @returns いちばん新しいリリースのタグ。1つもなければ null。
 */
export function highestReleaseTag(names: readonly string[]): string | null {
  let best: { readonly name: string; readonly version: ReleaseVersion } | null =
    null;
  for (const name of names) {
    const version = parseReleaseTag(name);
    if (version === null) continue;
    if (best === null || compareReleaseVersions(version, best.version) > 0) {
      best = { name, version };
    }
  }
  return best?.name ?? null;
}
