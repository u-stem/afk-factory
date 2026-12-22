import { isOneOf } from "@/server/domain/is-one-of";
import { codeSpan, safeSpan } from "@/server/domain/markdown-code";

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
      /**
       * 送らなかったわけ。
       *
       * - `other_registry`: 着手のコミットの時点から、別のレジストリを使う設定だった
       * - `registry_changed`: この変更が、レジストリの設定を変えたので、別のレジストリかもしれない
       * - `config_unreadable`: 設定のファイルを読めなかった
       */
      readonly reason:
        "other_registry" | "registry_changed" | "config_unreadable";
    }
  | {
      /** レジストリの外から入れる依存。問い合わせない。 */
      readonly kind: "outside_registry";
      readonly source: RemoteSource;
    };

/**
 * レジストリの外から入れる依存の入れ元。
 *
 * - `git`: git の URL、`user@host:path` の形、GitHub などの短い書き方
 * - `url`: `http(s):` の tarball
 * - `other`: 手元の指定でも、上の2つでもない。形を分類できない指定と、知らないスキームを含む
 */
type RemoteSource = "git" | "url" | "other";

/**
 * `package.json` に足した、パッケージ1つ。
 *
 * `name` は `package.json` に書いてあるキー、`target` は問い合わせる名前、`range` は問い合わせる範囲である。
 * `npm:` の別名(`"alias": "npm:real@^1"`)では、`target` が実在の名前になる。
 * `remote` があるのは、レジストリの外から入れる依存で、そのとき `range` は指定の文そのものである。
 * リポジトリが書いた文なので、問い合わせにも、記録にも出さず、同じ指定かを比べるためだけに持つ。
 */
export type AddedPackage = {
  readonly name: string;
  readonly target: string;
  readonly range: string;
  readonly remote?: RemoteSource;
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
  /** 上書きの入れ子が深すぎて、一部を読めなかった `package.json` のパス。足した依存を、一部しか確かめられなかった。 */
  readonly cutOff?: readonly string[];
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

/** 依存を書く節。 */
export const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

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

/**
 * 値が、キーを持つ普通のオブジェクトならその項目を、そうでなければ undefined を返す。
 *
 * @param value JSON として読んだ値。
 */
export function entriesOf(value: unknown): [string, unknown][] | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : undefined;
}

type Spec = { readonly name: string; readonly spec: string };

/** 版を固定する、上書きの節。`overrides`(npm)と `resolutions`(yarn)。 */
export const OVERRIDE_SECTIONS = ["overrides", "resolutions"] as const;

// 入れ子の上書きを読む深さ。キーの段の数である(`{ a: { b: { c: "1" } } }` の `c` まで)。
const MAX_OVERRIDE_DEPTH = 3;

/**
 * 上書きのキーを、道筋つきの名前と、版の選び方に分ける。
 *
 * @param key `foo`、`foo@^1`、`a/foo`、`@scope/foo@^1` のようなキー。
 * @returns `path` は選び方を除いたキー。`selector` は `@` の後ろで、なければ null。
 */
export function splitOverrideKey(key: string): {
  readonly path: string;
  readonly selector: string | null;
} {
  // 版の選び方の始まりは、先頭でも `/` の直後でもない、最初の `@` である。スコープの `@` は、先頭か `/` の直後にある。
  // 選び方の中に `/` や `:` があっても(`foo@acme/x`、`foo@github:a/b`)、名前は、その `@` の前までである。
  const selector = /[^/]@/.exec(key);
  return selector === null
    ? { path: key, selector: null }
    : {
        path: key.slice(0, selector.index + 1),
        selector: key.slice(selector.index + 2),
      };
}

// 上書きのキーから、パッケージの名前を取る。`foo@^1` の版の選び方と、`**/foo` や `a/foo` の道筋は、除く。スコープつきの名前は、そのまま残す。
function overrideKeyName(key: string): string {
  const bare = splitOverrideKey(key).path;
  return /(@[^/]+\/[^/]+|[^/]+)$/.exec(bare)?.[1] ?? bare;
}

// 上書きの節の値から、「名前と指定」を読む。入れ子の中の、`.` は、外のキーのパッケージ自身を指す。
function overrideSpecs(
  value: unknown,
  parent: string | undefined,
  depth: number,
): readonly Spec[] {
  return (entriesOf(value) ?? []).flatMap(([key, child]): readonly Spec[] => {
    const name = key === "." ? parent : overrideKeyName(key);
    // いちばん外の `.` は、指すパッケージがないので、読まない。
    if (name === undefined) return [];
    if (typeof child === "string") return [{ name, spec: child }];
    return depth + 1 < MAX_OVERRIDE_DEPTH
      ? overrideSpecs(child, name, depth + 1)
      : [];
  });
}

// 上書きの節の値に、`MAX_OVERRIDE_DEPTH` より深くて、読まなかった表があるか。
function cutOffBelow(value: unknown, depth: number): boolean {
  return (entriesOf(value) ?? []).some(([, child]) => {
    const inner = entriesOf(child);
    if (inner === undefined) return false;
    return depth + 1 < MAX_OVERRIDE_DEPTH
      ? cutOffBelow(child, depth + 1)
      : inner.length > 0;
  });
}

/**
 * `package.json` の文の `overrides` と `resolutions` に、読む深さ(`MAX_OVERRIDE_DEPTH`)より深い入れ子があるか答える。
 *
 * 深い入れ子の指定は読まないので、足した依存を、一部しか確かめられない。呼ぶ側が、そのことを記録に書く。
 * JSON として読めない文は、別に「読めなかった」と書くので、ここでは false を返す。
 *
 * @param text 後の `package.json` の文。
 */
export function overridesCutOff(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  return (entriesOf(parsed) ?? [])
    .filter(([key]) => isOneOf(OVERRIDE_SECTIONS, key))
    .some(([, value]) => cutOffBelow(value, 0));
}

// `package.json` の文から、依存の節と上書きの節の「名前と指定」をすべて読む。読めなければ undefined。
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
  const declared = top
    .filter(([key]) => isOneOf(DEPENDENCY_SECTIONS, key))
    .flatMap(([, value]) => entriesOf(value) ?? [])
    .flatMap(([name, spec]) =>
      // 文字列でない指定は、npm も読めない。
      typeof spec === "string" ? [{ name, spec }] : [],
    );
  const overridden = top
    .filter(([key]) => isOneOf(OVERRIDE_SECTIONS, key))
    .flatMap(([, value]) => overrideSpecs(value, undefined, 0));
  return [...declared, ...overridden];
}

// `npm:` の別名の接頭辞。npm は大文字と小文字を区別しない。
const NPM_ALIAS = /^npm:/i;

// `npm:` の後ろが、名前ではなく版の範囲か(`npm:^5.0.1`)。yarn の書き方で、キーの名前の依存の範囲である。
// 数か `*` で始まる版に、演算子が付いたものを読む。`7zip-bin` や `~name` のような、名前として正しい語と、dist-tag と見分けられない語(`latest`)は、名前とする。
const BARE_RANGE = /^(?:[\^~<>=]+\s*)?(?:\*|v?\d+(?:\.(?:\d|[xX*])|\s|\||$))/;

// git から入れる指定の始まり。`git+https:` などの `git+` つきの URL、`git:`、`ssh:`、GitHub などの短い書き方のスキーム。
const GIT_SCHEME =
  /^(?:git\+[a-z]+:|git:|ssh:|github:|gitlab:|bitbucket:|gist:)/i;

// GitHub の短い書き方(`user/repo`、`user/repo#ref`)。`./` や `../` で始まるパスと、段の多いパスは、含まない。
const GIT_SHORTHAND = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]+(?:#.*)?$/;

// `user@host:path` の形(git の scp 風の書き方)。ユーザーとホストは、空白と `/` と `@` と `:` を含まない。
const GIT_SCP_LIKE = /^[^\s/@:]+@[^\s/@:]+:/;

// 手元の指定の始まり。`workspace:` `file:` `link:` `portal:` `catalog:` は、リポジトリの中で決まる。
const LOCAL_SCHEME = /^(?:workspace|file|link|portal|catalog):/i;

// 手元のパス。`./` `../` `/` `~/` で始まるものと、`.` `..` `~` だけのもの。
const LOCAL_PATH = /^(?:\.\.?(?:\/|$)|\/|~(?:\/|$))/;

// 読まない指定か。手元の指定とパスと、別の依存への参照(`$name`)だけが、足した依存にならない。
function isLocalSpec(spec: string): boolean {
  return (
    LOCAL_SCHEME.test(spec) || LOCAL_PATH.test(spec) || spec.startsWith("$")
  );
}

// レジストリの外から入れる指定なら、その入れ元。
// git と URL に分類できなくても、`:` か `/` を含む指定(知らないスキーム、分類できない形)は `other` にする。黙って除かず、人に見せるため。
function remoteSourceOf(spec: string): RemoteSource | undefined {
  if (
    GIT_SCHEME.test(spec) ||
    GIT_SHORTHAND.test(spec) ||
    GIT_SCP_LIKE.test(spec)
  ) {
    return "git";
  }
  if (/^https?:/i.test(spec)) return "url";
  return /[:/]/.test(spec) ? "other" : undefined;
}

/**
 * 指定を読む。
 *
 * `remote` のない結果は、レジストリのパッケージで、問い合わせる名前と範囲を持つ。`npm:real@range` は実在の名前と範囲、`npm:` の後ろに名前がない書き方(`npm:^5.0.1`)は、キーの名前とその範囲、それ以外は、キーの名前と指定そのもの。範囲が空なら、最新の版を指す。
 * `remote` のある結果は、レジストリの外から入れる依存で、`range` は指定の文そのもの。
 *
 * @param name `package.json` に書いてあるキー。
 * @param rawSpec 指定の文。
 * @returns 読んだ依存。足したことにしない指定(`isLocalSpec`)は undefined。
 */
export function readSpec(
  name: string,
  rawSpec: string,
): AddedPackage | undefined {
  const spec = rawSpec.trim();
  if (NPM_ALIAS.test(spec)) {
    const body = spec.slice("npm:".length);
    // 名前の先頭の `@`(スコープ)は、範囲の区切りではない。
    const at = body.lastIndexOf("@");
    if (at > 0) {
      return {
        name,
        target: body.slice(0, at),
        range: body.slice(at + 1) || "*",
      };
    }
    const range = body.trim();
    return range === "" || BARE_RANGE.test(range)
      ? { name, target: name, range: range || "*" }
      : { name, target: body, range: "*" };
  }
  if (isLocalSpec(spec)) return undefined;
  const remote = remoteSourceOf(spec);
  if (remote !== undefined) return { name, target: name, range: spec, remote };
  return { name, target: name, range: spec === "" ? "*" : spec };
}

/**
 * 前と後の `package.json` の文から、足した依存を決める。
 *
 * 読む節は、依存の4つの節と、上書きの2つの節(`overrides`、`resolutions`)である。
 * 上書きの入れ子は、`MAX_OVERRIDE_DEPTH` 段まで読み、文字列の指定だけを取る。キーの `foo@^1` や、道筋の `a/foo` は、パッケージの名前(`foo`)にする。
 * 足した依存とは、後の指定のうち、前のどの節にも同じ実在の名前がない、レジストリのパッケージである。
 * 実在の名前は、`npm:` の別名なら別名の先、それ以外はキーの名前である。`npm:` の後ろが版の範囲だけなら(`npm:^5.0.1`)、キーの名前である。
 * 同じキーの指定を、別のパッケージを指すように書き換えたものは、足したことにする(`"a": "^1"` から `"a": "npm:b@1"`)。
 * 同じパッケージの範囲の変更は、足したことにしない。
 * 前が読めないか、ないときは、前に依存がなかったものとする。
 * 前が引かない指定で、後が引く指定のものは、足したことになる。
 *
 * レジストリの外から入れる指定(git の URL、`github:` などのスキーム、GitHub の短い書き方、`http(s):` の URL)は、`remote` を持つ足した依存になる。
 * 前に同じキーで、同じ指定がなければ、足したことにする。指定が変わっても、足したことにする。
 * 手元のもの(`workspace:` `file:` `link:` `portal:`、パス)と、`catalog:` と、`$name` の参照は、除く。
 * `catalog` の定義、`pnpm.overrides`、`bundleDependencies` は、読まない。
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
  const earlier = previous.flatMap(({ name, spec }) => {
    const found = readSpec(name, spec);
    return found === undefined ? [] : [found];
  });
  const knownTargets = new Set(
    earlier.filter(({ remote }) => remote === undefined).map((p) => p.target),
  );
  const knownRemotes = new Set(
    earlier.filter(({ remote }) => remote !== undefined).map(remoteKey),
  );
  const added = new Map<string, AddedPackage>();
  for (const { name, spec } of next) {
    const found = readSpec(name, spec);
    if (found === undefined) continue;
    const known =
      found.remote === undefined
        ? knownTargets.has(found.target)
        : knownRemotes.has(remoteKey(found));
    const key = `${found.name}\0${found.target}\0${found.range}`;
    if (!known && !added.has(key)) added.set(key, found);
  }
  return [...added]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([, found]) => found);
}

// レジストリの外から入れる指定を、同じ指定かを比べる鍵にする。
function remoteKey(found: AddedPackage): string {
  return `${found.name}\0${found.range}`;
}

// 時刻の差を、切り捨てた日数にする。時計のずれで負になるときは 0。
function daysSince(at: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - at.getTime()) / DAY_MS));
}

/** 引けなかった理由の言い方。 */
export const LOOKUP_FAILURE_TEXTS: Readonly<
  Record<PackageLookupFailure, string>
> = {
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

/** 送らなかったわけごとの文。 */
export const NOT_SENT_TEXTS = {
  other_registry: "別のレジストリを使う設定なので確かめていない",
  registry_changed: "この変更がレジストリの設定を変えたので確かめていない",
  config_unreadable: "レジストリの設定を読めなかったので確かめていない",
} as const;

// 確かめの結果を、行の後半の文にする。
function outcomeText(outcome: DependencyOutcome, now: Date): string {
  switch (outcome.kind) {
    case "found": {
      const published = `npm で公開から${daysSince(outcome.firstPublishedAt, now)}日`;
      const match = outcome.matchingVersion;
      if (outcome.rangeUnreadable === true) {
        return `${published}（範囲を読めなかった）`;
      }
      return match === undefined
        ? `${published}（範囲に合う版はない）`
        : `${published}（範囲に合う最新の版 ${safeSpan(match.version, HIDDEN_VERSION, MAX_VERSION_CHARS)} は公開から${daysSince(match.publishedAt, now)}日）`;
    }
    case "missing":
      return "npm のレジストリにない";
    case "unknown":
      return `確かめられなかった（${LOOKUP_FAILURE_TEXTS[outcome.reason]}）`;
    case "not_looked_up":
      return "確かめていない（確かめる数の上限を超えた）";
    case "not_sent":
      return NOT_SENT_TEXTS[outcome.reason];
    case "outside_registry":
      // 指定の文は、リポジトリが書いた文なので、書かない。入れ元の種類だけを書く。
      return `レジストリの外から入れる（${OUTSIDE_LABELS[outcome.source]}）`;
  }
}

// レジストリの外から入れる依存の、入れ元ごとの言い方。
const OUTSIDE_LABELS: Readonly<Record<RemoteSource, string>> = {
  git: "git",
  url: "URL",
  other: "ほか",
};

// パスの並び。上限を超えた分は、数だけを書く。
function pathsText(paths: readonly string[]): string {
  const shown = paths
    .slice(0, MAX_PATHS_PER_LINE)
    .map((path) => safeSpan(path, HIDDEN_PATH, MAX_PATH_CHARS));
  const omitted = paths.length - shown.length;
  return [...shown, ...(omitted > 0 ? [`ほか${omitted}件`] : [])].join(", ");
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
  return `名前として読めない依存（${entries.length}件）（${pathsText(paths)}）: 確かめられなかった`;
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
      text: `${safeSpan(path, HIDDEN_PATH, MAX_PATH_CHARS)}: 読めなかったので、足した依存を確かめられなかった`,
      odd: true,
    })),
    ...(check.cutOff ?? []).map((path) => ({
      text: `${safeSpan(path, HIDDEN_PATH, MAX_PATH_CHARS)}: 入れ子が深すぎて、足した依存の一部を確かめられなかった`,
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
  return `ほか${count}件は、数が多いので書かない`;
}

// 行を、箇条書きにしたときの、行の数と文字数の上限に収める。
// 省いた行があるときは、「ほか N 件」の行も、上限の中に入れる。箇条書きの `- ` と、行の間の改行も、文字数に数える。
function fitLines(
  lines: readonly string[],
  limits: DependencyLineLimits,
): readonly string[] {
  // 1行を箇条書きにした長さ。行の前の `- `(2文字)と、次の行との間の改行(1文字)。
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
 * - 確かめられなかった依存と、確かめていない依存(この変更がレジストリの設定を変えたために、送らなかったものを含む)と、読めなかった `package.json`
 * - レジストリの外から入れる依存(git、URL)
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
    (check.cutOff?.length ?? 0) > 0 ||
    check.entries.some(
      (entry) =>
        !hasPlainName(entry) ||
        entry.outcome.kind !== "found" ||
        daysSince(entry.outcome.firstPublishedAt, now) < YOUNG_PACKAGE_DAYS,
    )
  );
}
