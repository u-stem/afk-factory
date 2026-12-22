import type { PackageRanges } from "@/server/application/ports/package-ranges";

// semver の範囲と版の読み方。
// `Bun.semver` は、読めない範囲と版を、投げたり、すべてに合うと答えたりするので、渡す前に形を確かめる。
// 空白で区切った語を、1語ずつ、前から1回だけ見る。
// 1つの正規表現に空白の読み方を重ねると、読めない範囲で指数的に遅くなる(ReDoS)ので、正規表現は、空白を含まない語だけに当てる。

// 先頭に 0 を置かない数。
const NUMBER = "(?:0|[1-9]\\d*)";
// 版の1つの部分。数か、ワイルドカード。
const PART = `(?:${NUMBER}|[xX*])`;
// 先行の版の識別子。空でなく、数だけの識別子は先頭に 0 を置かない。
const PRERELEASE_ID = "(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)";
// ビルドの識別子。空でない。
const BUILD_ID = "[0-9A-Za-z-]+";
// 3つの数がそろった版。先行の版とビルドは、これにだけ付く。
const FULL_VERSION = `${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-${PRERELEASE_ID}(?:\\.${PRERELEASE_ID})*)?(?:\\+${BUILD_ID}(?:\\.${BUILD_ID})*)?`;
// ワイルドカードか、欠けた部分のある版。
const PARTIAL_VERSION = `${PART}(?:\\.${PART}){0,2}`;
const VERSION_PART = `(?:${FULL_VERSION}|${PARTIAL_VERSION})`;

// 演算子のない版の語。
const BARE_VERSION = new RegExp(`^v?${VERSION_PART}$`);
// 演算子のついた版の語。
const OPERATOR_VERSION = new RegExp(`^(?:[<>]=?|=|\\^|~>?)v?${VERSION_PART}$`);
// 版と離れた演算子の語。
const LONE_OPERATOR = /^(?:[<>]=?|=|\^|~>?)$/;
// レジストリが答える、1つの版。3つの数がそろい、`v` も演算子も付かない。
const EXACT_VERSION = new RegExp(`^${FULL_VERSION}$`);

// 範囲として確かめる文字数の上限。リポジトリが書いた値なので、長い文を渡さない。
const MAX_RANGE_LENGTH = 200;

// 空白で区切った語の並びが、比較子の並びか。ハイフンの範囲(`1.2.3 - 2.3.4`)と、版から離れた演算子(`>= 1.2.3`)を含む。
function isComparatorSet(tokens: readonly string[]): boolean {
  const rest = [...tokens];
  for (let token = rest.shift(); token !== undefined; token = rest.shift()) {
    if (BARE_VERSION.test(token)) {
      // ハイフンの範囲は、演算子のない版2つを結ぶ。
      if (rest[0] === "-") {
        rest.shift();
        if (!BARE_VERSION.test(rest.shift() ?? "")) return false;
      }
    } else if (!OPERATOR_VERSION.test(token)) {
      // 版から離れた演算子は、次の語の版につく。
      if (
        !LONE_OPERATOR.test(token) ||
        !BARE_VERSION.test(rest.shift() ?? "")
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * 範囲として読めるかを確かめ、`Bun.semver` に渡せる形にする。
 *
 * `||` で分けた選択肢のうち、空のものは、npm と同じく、すべての版(`*`)として読む。空の範囲も、`*` である。
 * 長さが上限(200文字)を超えるものと、読めない書き方は、読めないものとする。
 * 読めなかったことと、どの版にも合わないことは、別である。呼ぶ側が、分けて扱う。
 *
 * @param range 宣言した範囲。
 * @returns 渡せる範囲。読めなければ undefined。
 */
export function readSemverRange(range: string): string | undefined {
  if (range.length > MAX_RANGE_LENGTH) return undefined;
  const sets = range.split("||").map((set) => set.trim());
  const readable = sets.every(
    (set) => set === "" || isComparatorSet(set.split(/\s+/)),
  );
  return readable
    ? sets.map((set) => (set === "" ? "*" : set)).join(" || ")
    : undefined;
}

/**
 * 文字列が、レジストリの1つの版として読めるか答える。
 *
 * 3つの数がそろった semver だけを読む。`v` は付かない。数の先頭に 0 は置かない。
 *
 * @param version レジストリの版のキーか、dist-tag が指す値。
 */
export function isExactVersion(version: string): boolean {
  return EXACT_VERSION.test(version);
}

// 演算子と版の間の空白を詰める。`>= 1.2.3` を1語にする。
function joinOperators(set: string): string {
  return set.replace(/([<>=^~])\s+(?=[\dvxX*])/g, "$1");
}

// 下の端を含む語。演算子と版に分ける。`<` と `<=` と `>` は、始まりの版を名指ししないので、読まない。
const LOWER_BOUND = new RegExp(`^(\\^|~>?|>=|=)?v?(${VERSION_PART})$`);

// 欠けた部分とワイルドカードを 0 で埋めて、3つの数にそろえる。ビルドは、版の順に関わらないので除く。
function padVersion(version: string): string {
  if (isExactVersion(version)) return version.replace(/\+.*$/, "");
  const parts = version.split(".");
  return [0, 1, 2]
    .map((index) => (/^\d+$/.test(parts[index] ?? "") ? parts[index] : "0"))
    .join(".");
}

// 下の端のない語(`<` と `<=`)。
const UPPER_BOUND = /^<=?/;

// `||` で分けた選択肢ごとの、始まりの版。1つでも決められなければ undefined。
// `unbounded` は、`<` で始まる選択肢の始まりとする版。渡さなければ、その選択肢は決められない。
function floorsOf(
  range: string,
  unbounded?: string,
): readonly string[] | undefined {
  const readable = readSemverRange(range);
  if (readable === undefined) return undefined;
  const floors: string[] = [];
  for (const set of readable.split("||")) {
    const joined = joinOperators(set.trim());
    const first = joined.replace(/\s[\s\S]*$/, "");
    const version = UPPER_BOUND.test(first)
      ? unbounded
      : LOWER_BOUND.exec(first)?.[2];
    if (version === undefined) return undefined;
    const floor = padVersion(version);
    // 後ろの語が、もっと新しい版から始まるときは、最初の語は始まりではない。
    if (!Bun.semver.satisfies(floor, joined)) return undefined;
    floors.push(floor);
  }
  return floors;
}

function includes(range: string, version: string): boolean | undefined {
  const readable = readSemverRange(range);
  return readable === undefined || !isExactVersion(version)
    ? undefined
    : Bun.semver.satisfies(version, readable);
}

/** `Bun.semver` で計算する `PackageRanges`。 */
export const SEMVER_RANGES: PackageRanges = {
  named(range) {
    if (readSemverRange(range) === undefined) return undefined;
    const match = LOWER_BOUND.exec(joinOperators(range.trim()));
    const version = match?.[2];
    return version === undefined ||
      match?.[1] === ">=" ||
      !isExactVersion(version)
      ? undefined
      : padVersion(version);
  },
  major(range) {
    const floors = floorsOf(range);
    return floors === undefined
      ? undefined
      : Math.max(...floors.map((floor) => Number.parseInt(floor, 10)));
  },
  includes,
  // 始まりを含む2つの範囲が重なるのは、どちらかの始まりが、両方に入るときである。
  // 先行の版の始まりは、npm の決まりで相手に入らないことがあるので、先行の版の印を除いた版でも見る。
  // `<` で始まる範囲は、いちばん古い版から始まるとする。
  overlaps(a, b) {
    const floorsA = floorsOf(a, "0.0.0");
    const floorsB = floorsOf(b, "0.0.0");
    if (floorsA === undefined || floorsB === undefined) return undefined;
    return [...floorsA, ...floorsB]
      .flatMap((floor) => [floor, floor.replace(/-.*$/, "")])
      .some((version) => includes(a, version) && includes(b, version));
  },
};
