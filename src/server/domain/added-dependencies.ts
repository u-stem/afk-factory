import { codeSpan } from "@/server/domain/markdown-code";

/** レジストリを引けなかった理由。 */
export type PackageLookupFailure =
  | "timeout"
  | "network"
  | "status"
  | "unreadable"
  | "too_large"
  | "invalid_name";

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
      /** true なら、宣言した範囲を読めなかった。範囲に合う版がないこととは別で、それだけでは、人に見せる印にしない。 */
      readonly rangeUnreadable?: true;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown"; readonly reason: PackageLookupFailure };

/** 足した依存1つの確かめの結果。問い合わせの結果に、問い合わせなかったものを足す。 */
export type DependencyOutcome =
  | PackageLookup
  | { readonly kind: "not_looked_up" }
  | {
      readonly kind: "not_sent";
      /** 送らなかったわけ。別のレジストリを使う設定か、設定のファイルを読めなかった。 */
      readonly reason: "other_registry" | "config_unreadable";
    };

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
  /** true なら、この実行が足した依存を確かめない実行で、そのことを記録に書く(`DEPENDENCIES_UNCHECKED_LINE`)。 */
  readonly skipped?: true;
};

/** 足した依存がなく、読めなかったファイルもない結果。記録に節を足さない。 */
export const NO_DEPENDENCY_CHECK: DependencyCheck = {
  entries: [],
  unread: [],
};

/**
 * 衝突の解消の実行が、前の記録にあった「足した依存」の節を、書き換えるときに書く結果。
 *
 * 衝突の解消の実行は、足した依存を確かめない。前の実行が書いた節を、黙って消さないため、確かめていないことを書く。
 */
export const DEPENDENCIES_UNCHECKED: DependencyCheck = {
  entries: [],
  unread: [],
  skipped: true,
};

/** 確かめていない実行が、「足した依存」の節に書く、ファクトリーが決めた1行。 */
export const DEPENDENCIES_UNCHECKED_LINE =
  "この実行は衝突の解消なので、足した依存を確かめていない";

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

type Spec = { readonly name: string; readonly spec: string };

// `package.json` の文から、依存の節の「名前と指定」をすべて読む。読めなければ undefined。
// 同じ名前が複数の節にあっても、すべて返す。別の節に書いた別名の先も、確かめるため。
function readSpecs(text: string): readonly Spec[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const top = entriesOf(parsed);
  if (top === undefined) return undefined;
  return top
    .filter(([key]) => SECTIONS.includes(key))
    .flatMap(([, value]) => entriesOf(value) ?? [])
    .flatMap(([name, spec]) =>
      // 文字列でない指定は、npm も読めない。
      typeof spec === "string" ? [{ name, spec }] : [],
    );
}

// `npm:` の別名の接頭辞。npm は大文字と小文字を区別しない。
const NPM_ALIAS = /^npm:/i;

// レジストリのパッケージを指さない指定か。`workspace:` `file:` `link:` `portal:` `catalog:` `git+...:` `https:` などのスキームと、GitHub の短い書き方(`user/repo`)と、パスは、レジストリを引かない。
function isNonRegistrySpec(spec: string): boolean {
  return !NPM_ALIAS.test(spec) && /[:/]/.test(spec);
}

// 指定から、問い合わせる名前と範囲を決める。`npm:real@range` は実在の名前と範囲、それ以外は、キーの名前と指定そのもの。範囲が空なら、最新の版を指す。
function targetOf(name: string, spec: string): AddedPackage {
  if (NPM_ALIAS.test(spec)) {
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
 * 足した依存とは、後の依存のうち、前のどの節にも同じ実在の名前がない、レジストリのパッケージである。
 * 実在の名前は、`npm:` の別名なら別名の先、それ以外はキーの名前である。
 * 同じキーの指定を、別のパッケージを指すように書き換えたものは、足したことにする(`"a": "^1"` から `"a": "npm:b@1"`)。
 * 同じパッケージの範囲の変更は、足したことにしない。
 * 前が読めないか、ないときは、前に依存がなかったものとする。
 * レジストリを引かない指定(`workspace:` `file:` `link:` `catalog:`、URL、GitHub の短い書き方)は、除く。
 * 前が引かない指定で、後が引く指定のものは、足したことになる。
 *
 * @param before 前の文。ファイルがなかったときは null。
 * @param after 後の文。
 * @returns 足した依存。キーの名前、実在の名前、範囲の順。同じキーと実在の名前と範囲は1つにまとめる。後の文が JSON として読めないときは undefined。
 */
export function addedPackages(
  before: string | null,
  after: string,
): readonly AddedPackage[] | undefined {
  const next = readSpecs(after);
  if (next === undefined) return undefined;
  const previous = (before === null ? undefined : readSpecs(before)) ?? [];
  const known = new Set(
    previous
      .filter(({ spec }) => !isNonRegistrySpec(spec))
      .map(({ name, spec }) => targetOf(name, spec).target),
  );
  const added = new Map<string, AddedPackage>();
  for (const { name, spec } of next) {
    if (isNonRegistrySpec(spec)) continue;
    const found = targetOf(name, spec);
    const key = `${found.name}\0${found.target}\0${found.range}`;
    if (!known.has(found.target) && !added.has(key)) added.set(key, found);
  }
  return [...added]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([, found]) => found);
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
  invalid_name: "npm のパッケージ名として正しくない",
};

// 版の文字数の上限。レジストリが答えた文字列なので、長さを決めておく。
const MAX_VERSION_CHARS = 100;

// パスの文字数の上限。リポジトリが書いた文字列なので、長さを決めておく。
const MAX_PATH_CHARS = 200;

// 1つの行に書くパスの数の上限。
const MAX_PATHS_PER_LINE = 3;

// 表示できない文字列の代わりに書く文。
const HIDDEN_PATH = "表示できないパス";
const HIDDEN_VERSION = "表示できない版";

// 文字数を上限に切る。サロゲートペアの途中では切らない。
function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

// リポジトリかレジストリから来た文を、コードの範囲にして書く。
// `<` と `>` を含む文は、書かない。記録の終わりを探す処理(`</details>`)や、HTML として読まれる文字を、本文に残さないため。
function safeSpan(text: string, max: number, hidden: string): string {
  return /[<>]/.test(text) ? hidden : codeSpan(clip(text, max));
}

// 確かめの結果を、行の後半の文にする。
function outcomeText(outcome: DependencyOutcome, now: Date): string {
  switch (outcome.kind) {
    case "found": {
      const published = `npm で公開から ${daysSince(outcome.firstPublishedAt, now)} 日`;
      const match = outcome.matchingVersion;
      if (outcome.rangeUnreadable === true) {
        return `${published}（範囲を読めなかった）`;
      }
      return match === undefined
        ? `${published}（範囲に合う版はない）`
        : `${published}（範囲に合う最新の版 ${safeSpan(match.version, MAX_VERSION_CHARS, HIDDEN_VERSION)} は公開から ${daysSince(match.publishedAt, now)} 日）`;
    }
    case "missing":
      return "npm のレジストリにない";
    case "unknown":
      return `確かめられなかった（${FAILURE_TEXTS[outcome.reason]}）`;
    case "not_looked_up":
      return "確かめていない（確かめる数の上限を超えた）";
    case "not_sent":
      return outcome.reason === "other_registry"
        ? "別のレジストリを使う設定なので確かめていない"
        : "レジストリの設定を読めなかったので確かめていない";
  }
}

// パスの並び。上限を超えた分は、数だけを書く。
function pathsText(paths: readonly string[]): string {
  const shown = paths
    .slice(0, MAX_PATHS_PER_LINE)
    .map((path) => safeSpan(path, MAX_PATH_CHARS, HIDDEN_PATH));
  const omitted = paths.length - shown.length;
  return [...shown, ...(omitted > 0 ? [`ほか ${omitted} 件`] : [])].join(", ");
}

// 名前を、そのまま書いてよいか。npm の名前の決まりに合う名前だけを書く。
// 合わない名前は、`</details>` のような、本文を壊す文字列でありうる。
function hasPlainName(entry: DependencyEntry): boolean {
  return (
    isRegistryPackageName(entry.name) && isRegistryPackageName(entry.target)
  );
}

// 行の先頭の、名前と、別名と、足したファイル。ルートの `package.json` だけに足したときは、ファイルを書かない。
function subjectText(entry: DependencyEntry): string {
  const alias =
    entry.target === entry.name ? "" : `（${codeSpan(entry.target)} の別名）`;
  const where = entry.paths.every((path) => path === "package.json")
    ? ""
    : `（${pathsText(entry.paths)}）`;
  return `${codeSpan(entry.name)}${alias}${where}`;
}

// 名前を書けない依存を、1行にまとめる。名前は書かず、数と、足したファイルだけを書く。
function unreadableNamesLine(entries: readonly DependencyEntry[]): string {
  const paths = [...new Set(entries.flatMap((entry) => entry.paths))];
  return `名前として読めない依存（${entries.length} 件）（${pathsText(paths)}）: 確かめられなかった`;
}

/** 並べる行の上限。 */
export type DependencyLineLimits = {
  /** 行の数の上限。 */
  readonly maxLines: number;
  /** 行の文字数の合計の上限。記録が、本文の大きさの上限に近づかないため。 */
  readonly maxChars: number;
};

// 人が見たほうがよい行か。
function looksOdd(entry: DependencyEntry, now: Date): boolean {
  return needsDependencyLook({ entries: [entry], unread: [] }, now);
}

/**
 * 確かめた結果を、PR の記録の箇条書きの行にする。
 *
 * 人が見たほうがよい行を先に、問題のない行を後に並べる。
 * 読めなかったファイルの行は、見たほうがよい行として並べる。
 * 名前の決まりに合わない依存は、名前を書かず、1行にまとめる。
 * パスと版は、`<` と `>` を含めば書かず、長ければ切る。
 * 上限(`DependencyLineLimits`)を超えた行は、数だけを書く。
 *
 * @param check 確かめた結果。
 * @param now 公開からの日数を数える、今の時刻。
 * @param limits 並べる行の上限。
 * @returns 箇条書きの各行(先頭の `- ` は含まない)。何も足していなければ空。
 */
export function dependencyRecordLines(
  check: DependencyCheck,
  now: Date,
  limits: DependencyLineLimits,
): readonly string[] {
  const plain = check.entries.filter(hasPlainName);
  const unreadable = check.entries.filter((entry) => !hasPlainName(entry));
  const rendered = plain.map((entry) => ({
    text: `${subjectText(entry)}: ${outcomeText(entry.outcome, now)}`,
    odd: looksOdd(entry, now),
  }));
  const extra = [
    ...(unreadable.length === 0
      ? []
      : [{ text: unreadableNamesLine(unreadable), odd: true }]),
    ...check.unread.map((path) => ({
      text: `${safeSpan(path, MAX_PATH_CHARS, HIDDEN_PATH)}: 読めなかったので、足した依存を確かめられなかった`,
      odd: true,
    })),
  ];
  const all = [
    ...(check.skipped === true
      ? [{ text: DEPENDENCIES_UNCHECKED_LINE, odd: true }]
      : []),
    ...rendered,
    ...extra,
  ];
  const lines = [...all.filter((l) => l.odd), ...all.filter((l) => !l.odd)].map(
    (l) => l.text,
  );
  return fitLines(lines, limits);
}

// 「ほか N 件」の行。
function omittedLine(count: number): string {
  return `ほか ${count} 件は、数が多いので書かない`;
}

// 行を、箇条書きにしたときの、行の数と文字数の上限に収める。
// 省いた行があるときは、「ほか N 件」の行も、上限の中に入れる。箇条書きの `- ` と、行の間の改行も、文字数に数える。
function fitLines(
  lines: readonly string[],
  limits: DependencyLineLimits,
): readonly string[] {
  // 1行を箇条書きにした長さ。行の前の `- `(2 文字)と、次の行との間の改行(1 文字)。
  const BULLET = 3;
  const total = lines.reduce((sum, line) => sum + line.length + BULLET, -1);
  if (lines.length <= limits.maxLines && total <= limits.maxChars) return lines;
  // 省く数は、行の数を超えない。桁数が最大になる数で、「ほか N 件」の行の長さを見積もる。
  const reserve = omittedLine(lines.length).length + BULLET;
  let used = -1;
  let shown = 0;
  for (const line of lines) {
    const next = used + line.length + BULLET;
    if (shown + 2 > limits.maxLines || next + reserve > limits.maxChars) break;
    used = next;
    shown += 1;
  }
  return [...lines.slice(0, shown), omittedLine(lines.length - shown)];
}

/**
 * 人が見たほうがよい結果があるか答える。折りたたみの見出しに印を付けるかを決める。
 *
 * 次のどれかがあれば、見たほうがよい。
 * - レジストリにない依存
 * - 名前が npm の決まりに合わない依存
 * - 確かめられなかった依存と、確かめていない依存と、読めなかった `package.json`
 * - 衝突の解消の実行が、前の節を確かめ直さずに書き換えたこと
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
    check.skipped === true ||
    check.unread.length > 0 ||
    check.entries.some(
      (entry) =>
        !hasPlainName(entry) ||
        entry.outcome.kind !== "found" ||
        daysSince(entry.outcome.firstPublishedAt, now) < YOUNG_PACKAGE_DAYS,
    )
  );
}
