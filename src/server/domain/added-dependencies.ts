import { codeSpan } from "@/server/domain/markdown-code";

/** レジストリを引けなかった理由。 */
export type PackageLookupFailure =
  "timeout" | "network" | "status" | "unreadable" | "too_large";

/**
 * npm のレジストリに1つのパッケージを問い合わせた結果。
 *
 * 引けなかったことは、`missing`(レジストリが「ない」と答えた)と、`unknown`(答えを読めなかった)に分ける。
 * `unknown` を「ない」として扱わないため。
 */
export type PackageLookup =
  | {
      readonly kind: "found";
      /** パッケージが最初に公開された時刻。 */
      readonly firstPublishedAt: Date;
      /** 宣言した範囲に合う、いちばん新しい版。範囲に合う版がなければ、ない。 */
      readonly matchingVersion?: {
        readonly version: string;
        readonly publishedAt: Date;
      };
    }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown"; readonly reason: PackageLookupFailure };

/** 足した依存1つの確かめの結果。問い合わせの結果に、問い合わせなかったものを足す。 */
export type DependencyOutcome =
  | PackageLookup
  | { readonly kind: "invalid_name" }
  | { readonly kind: "not_looked_up" };

/**
 * `package.json` に足した、レジストリのパッケージ1つ。
 *
 * `name` は `package.json` に書いてあるキー、`target` は問い合わせる名前、`range` は問い合わせる範囲である。
 * `npm:` の別名(`"alias": "npm:real@^1"`)では、`target` が実在の名前になる。
 */
export type AddedPackage = {
  readonly name: string;
  readonly target: string;
  readonly range: string;
};

/** 確かめた、足した依存1つ。同じ依存を足したファイルのパスを、すべて持つ。 */
export type DependencyEntry = AddedPackage & {
  readonly paths: readonly string[];
  readonly outcome: DependencyOutcome;
};

/**
 * 変わった `package.json` から、足した依存を確かめた結果。
 */
export type DependencyCheck = {
  readonly entries: readonly DependencyEntry[];
  /** 読めなかった `package.json` のパス。足した依存を確かめられなかった。 */
  readonly unread: readonly string[];
};

/** 足した依存がなく、読めなかったファイルもない結果。記録に節を足さない。 */
export const NO_DEPENDENCY_CHECK: DependencyCheck = {
  entries: [],
  unread: [],
};

/** 公開から、この日数より新しいパッケージは、人の確かめを促す。 */
const YOUNG_PACKAGE_DAYS = 3;

// 依存を書く節。
const SECTIONS: readonly string[] = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const DAY_MS = 24 * 60 * 60 * 1000;

// npm のパッケージ名の長さの上限。
const MAX_NAME_LENGTH = 214;

// 名前の1つの部分(スコープか、スコープを除いた名前)。URL に載せても形が変わらない文字だけを許し、`.` と `_` で始まる名前は断る。
const NAME_PART = "[a-z0-9~-][a-z0-9._~-]*";
const NAME_PATTERN = new RegExp(`^(?:@${NAME_PART}/)?${NAME_PART}$`, "i");

// 名前として使えない語。
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  "node_modules",
  "favicon.ico",
]);

/**
 * 文字列が、レジストリに問い合わせてよい npm のパッケージ名か答える。
 *
 * URL に載せる前の確かめである。npm の名前の決まりに沿い、URL の区切りや `..` になる文字を含む名前を断る。
 * 大文字は、古いパッケージにあるので許す。
 *
 * @param name 確かめる名前。
 */
export function isRegistryPackageName(name: string): boolean {
  return (
    name.length <= MAX_NAME_LENGTH &&
    NAME_PATTERN.test(name) &&
    !RESERVED_NAMES.has(name)
  );
}

// 値が、キーを持つ普通のオブジェクトならその項目を、そうでなければ undefined を返す。
function entriesOf(value: unknown): [string, unknown][] | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : undefined;
}

// `package.json` の文を、節ごとの「名前から指定」の表にする。読めなければ undefined。
function readSections(text: string): ReadonlyMap<string, string> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const top = entriesOf(parsed);
  if (top === undefined) return undefined;
  const specs = new Map<string, string>();
  for (const [key, value] of top) {
    if (!SECTIONS.includes(key)) continue;
    for (const [name, spec] of entriesOf(value) ?? []) {
      // 文字列でない指定は、npm も読めない。既に別の節にある名前は、先に見つけた指定を残す。
      if (typeof spec === "string" && !specs.has(name)) specs.set(name, spec);
    }
  }
  return specs;
}

// レジストリのパッケージを指さない指定か。`workspace:` `file:` `link:` `portal:` `catalog:` `git+...:` `https:` などのスキームと、GitHub の短い書き方(`user/repo`)と、パスは、レジストリを引かない。
function isNonRegistrySpec(spec: string): boolean {
  return !spec.startsWith("npm:") && /[:/]/.test(spec);
}

// 指定から、問い合わせる名前と範囲を決める。`npm:real@range` は実在の名前と範囲、それ以外は、キーの名前と指定そのもの。範囲が空なら、最新の版を指す。
function targetOf(name: string, spec: string): AddedPackage {
  if (spec.startsWith("npm:")) {
    const body = spec.slice("npm:".length);
    // 名前の先頭の `@`(スコープ)は、範囲の区切りではない。
    const at = body.lastIndexOf("@");
    return at > 0
      ? { name, target: body.slice(0, at), range: body.slice(at + 1) || "*" }
      : { name, target: body, range: "*" };
  }
  return { name, target: name, range: spec.trim() === "" ? "*" : spec };
}

/**
 * 前と後の `package.json` の文から、足した依存を決める。
 *
 * 足した依存とは、後の名前のうち、前のどの節にもない、レジストリのパッケージである。
 * 既にある名前の指定の変更は、足したことにしない。
 * 前が読めないか、ないときは、前に依存がなかったものとする。
 * レジストリを引かない指定(`workspace:` `file:` `link:` `catalog:`、URL、GitHub の短い書き方)は、除く。
 *
 * @param before 前の文。ファイルがなかったときは null。
 * @param after 後の文。
 * @returns 足した依存。キーの名前の順。後の文が JSON として読めないときは undefined。
 */
export function addedPackages(
  before: string | null,
  after: string,
): readonly AddedPackage[] | undefined {
  const next = readSections(after);
  if (next === undefined) return undefined;
  const previous =
    (before === null ? undefined : readSections(before)) ?? new Map();
  return [...next]
    .filter(([name]) => !previous.has(name))
    .filter(([, spec]) => !isNonRegistrySpec(spec))
    .map(([name, spec]) => targetOf(name, spec))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

// 時刻の差を、切り捨てた日数にする。時計のずれで負になるときは 0。
function daysSince(at: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - at.getTime()) / DAY_MS));
}

const FAILURE_TEXTS: Readonly<Record<PackageLookupFailure, string>> = {
  timeout: "時間切れ",
  network: "つながらなかった",
  status: "想定外の応答",
  unreadable: "応答を読めなかった",
  too_large: "応答が大きすぎる",
};

// 確かめの結果を、行の後半の文にする。
function outcomeText(outcome: DependencyOutcome, now: Date): string {
  switch (outcome.kind) {
    case "found": {
      const published = `npm で公開から ${daysSince(outcome.firstPublishedAt, now)} 日`;
      const match = outcome.matchingVersion;
      return match === undefined
        ? `${published}（範囲に合う版はない）`
        : `${published}（範囲に合う最新の版 ${codeSpan(match.version)} は公開から ${daysSince(match.publishedAt, now)} 日）`;
    }
    case "missing":
      return "npm のレジストリにない";
    case "unknown":
      return `確かめられなかった（${FAILURE_TEXTS[outcome.reason]}）`;
    case "invalid_name":
      return "確かめられなかった（npm のパッケージ名として正しくない）";
    case "not_looked_up":
      return "確かめていない（確かめる数の上限を超えた）";
  }
}

// 行の先頭の、名前と、別名と、足したファイル。ルートの `package.json` だけに足したときは、ファイルを書かない。
function subjectText(entry: DependencyEntry): string {
  const alias =
    entry.target === entry.name ? "" : `（${codeSpan(entry.target)} の別名）`;
  const where = entry.paths.every((path) => path === "package.json")
    ? ""
    : `（${entry.paths.map(codeSpan).join(", ")}）`;
  return `${codeSpan(entry.name)}${alias}${where}`;
}

/**
 * 確かめた結果を、PR の記録の箇条書きの行にする。
 *
 * 足した依存の行を先に、読めなかったファイルの行を後に並べる。
 *
 * @param check 確かめた結果。
 * @param now 公開からの日数を数える、今の時刻。
 * @param limit 並べる行の上限。超えた分は、数だけを書く。
 * @returns 箇条書きの各行(先頭の `- ` は含まない)。何も足していなければ空。
 */
export function dependencyRecordLines(
  check: DependencyCheck,
  now: Date,
  limit: number,
): readonly string[] {
  const lines = [
    ...check.entries.map(
      (entry) => `${subjectText(entry)}: ${outcomeText(entry.outcome, now)}`,
    ),
    ...check.unread.map(
      (path) =>
        `${codeSpan(path)}: 読めなかったので、足した依存を確かめられなかった`,
    ),
  ];
  const omitted = lines.length - limit;
  return omitted > 0
    ? [...lines.slice(0, limit), `ほか ${omitted} 件は確かめていない`]
    : lines;
}

/**
 * 人が見たほうがよい結果があるか答える。折りたたみの見出しに印を付けるかを決める。
 *
 * 次のどれかがあれば、見たほうがよい。
 * - レジストリにない依存
 * - 確かめられなかった依存と、読めなかった `package.json`
 * - 最初の公開から `YOUNG_PACKAGE_DAYS` 日に満たない依存
 *
 * @param check 確かめた結果。
 * @param now 公開からの日数を数える、今の時刻。
 */
export function needsDependencyLook(
  check: DependencyCheck,
  now: Date,
): boolean {
  return (
    check.unread.length > 0 ||
    check.entries.some(
      ({ outcome }) =>
        outcome.kind !== "found" ||
        daysSince(outcome.firstPublishedAt, now) < YOUNG_PACKAGE_DAYS,
    )
  );
}
