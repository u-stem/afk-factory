const SECTION_START = "diff --git ";

// 変更の中身(ハンクとバイナリのパッチ)が始まる行。この手前までが、ファイルの名前を持つ見出しである。
const BODY_START = /\n(?:@@|GIT binary patch)/;

// git が引用符で囲んだ名前の中の、1文字の逃がし方。
const SIMPLE_ESCAPES: ReadonlyMap<string, string> = new Map([
  ['"', '"'],
  ["\\", "\\"],
  ["a", "\x07"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
]);

// 引用符の中身を、8進数の1バイト、逃がした1文字、ただの文字の並びに分ける。
const QUOTED_PART = /\\([0-7]{3})|\\(.)|[^\\]+|\\/g;

// 先頭の引用符つきの名前。閉じる引用符は、逃がされていないものである。
const QUOTED_NAME = /^"((?:[^"\\]|\\.)*)"/;

// 引用符の中身を、名前に戻す。git は ASCII 以外の文字を、UTF-8 の1バイトずつの8進数で書く。
function unquote(inner: string): string {
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  for (const [whole, octal, escaped] of inner.matchAll(QUOTED_PART)) {
    if (octal !== undefined) {
      bytes.push(Number.parseInt(octal, 8));
    } else {
      const text =
        escaped === undefined ? whole : (SIMPLE_ESCAPES.get(escaped) ?? whole);
      bytes.push(...encoder.encode(text));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

// 行の先頭にある名前を読む。引用符で始まれば、閉じるところまで。そうでなければ、最初のタブまで。
// git は、空白を含む名前の後ろにタブを付ける。タブを含む名前は引用符で囲まれるので、タブで切ってよい。
function readName(text: string): string | null {
  if (text.startsWith('"')) {
    const inner = QUOTED_NAME.exec(text)?.[1];
    return inner === undefined ? null : unquote(inner);
  }
  const tab = text.indexOf("\t");
  return tab === -1 ? text : text.slice(0, tab);
}

// 名前から、`a/` か `b/` の接頭辞を除く。接頭辞のない名前と、ファイルがない側(`/dev/null`)は読まない。
function stripPrefix(name: string | null, prefix: "a/" | "b/"): string | null {
  return name?.startsWith(prefix) ? name.slice(prefix.length) : null;
}

// 名前を持つ行がないときに、`diff --git` の行から、変更の前後で同じパスを読む。
// 前後が違うパスは、リネームかコピーで、名前の行がある。見出しだけでは、空白と ` b/` を含むパスを分けられないので読まない。
function pathOfSectionLine(line: string): string | null {
  const rest = line.slice(SECTION_START.length);
  if (rest.startsWith('"')) return stripPrefix(readName(rest), "a/");
  if (!rest.startsWith("a/")) return null;
  const body = rest.slice(2);
  // 前後が同じなら、`<パス> b/<パス>` で、真ん中の ` b/` の位置は決まる。
  if ((body.length - 3) % 2 !== 0) return null;
  const middle = (body.length - 3) / 2;
  const before = body.slice(0, middle);
  return body.startsWith(" b/", middle) && body.slice(middle + 3) === before
    ? before
    : null;
}

// 1つの節が変えるファイルのパス。リネームとコピーは、元と先の両方を持つ。
function pathsOfSection(section: string): ReadonlySet<string> {
  const stop = section.search(BODY_START);
  const header = (stop === -1 ? section : section.slice(0, stop)).split("\n");
  const paths = new Set<string>();
  for (const line of header) {
    const found = pathOfHeaderLine(line);
    if (found !== null) paths.add(found);
  }
  if (paths.size > 0) return paths;
  const firstEnd = section.indexOf("\n");
  const fallback = pathOfSectionLine(
    firstEnd === -1 ? section : section.slice(0, firstEnd),
  );
  return fallback === null ? paths : paths.add(fallback);
}

const NAME_LINES: readonly {
  readonly prefix: string;
  readonly read: (text: string) => string | null;
}[] = [
  { prefix: "--- ", read: (text) => stripPrefix(readName(text), "a/") },
  { prefix: "+++ ", read: (text) => stripPrefix(readName(text), "b/") },
  { prefix: "rename from ", read: readName },
  { prefix: "rename to ", read: readName },
  { prefix: "copy from ", read: readName },
  { prefix: "copy to ", read: readName },
];

/**
 * ファイルの見出しの1行が持つパスを読む。
 *
 * @param line `--- `、`+++ `、`rename from ` などで始まる、1行の文。
 * @returns 接頭辞を除き、引用符を戻したパス。名前を持たない行と、ファイルがない側(`/dev/null`)は null。
 */
export function pathOfHeaderLine(line: string): string | null {
  for (const { prefix, read } of NAME_LINES) {
    if (line.startsWith(prefix)) return read(line.slice(prefix.length));
  }
  return null;
}

// 次の節の先頭の位置。なければ -1。
function nextSectionStart(diff: string, from: number): number {
  const index = diff.indexOf(`\n${SECTION_START}`, from);
  return index === -1 ? -1 : index + 1;
}

// 差分を節に分け、節の文と、差分の中での始まりと終わりの位置を返す。節の前の文は捨てる。
function* sectionsOf(diff: string): Generator<{
  readonly text: string;
  readonly start: number;
  readonly end: number;
}> {
  let start = diff.startsWith(SECTION_START) ? 0 : nextSectionStart(diff, 0);
  while (start !== -1) {
    const next = nextSectionStart(diff, start + 1);
    const end = next === -1 ? diff.length : next;
    yield { text: diff.slice(start, end), start, end };
    start = next;
  }
}

/**
 * `gh pr diff` が返す unified diff から、1つのファイルの節を取り出す。
 *
 * 節は、`diff --git a/<元> b/<先>` の行から、次の節の手前までである。
 * ファイルは、`---`、`+++`、`rename from`、`rename to`(コピーは `copy from` と `copy to`)の行のパスで決める。
 * 見出しの行は、パスに空白や ` b/` を含むと、元と先を分けられないので、これらの行がない節(バイナリと権限だけの変更)でだけ読む。
 * git が引用符で囲んだ名前(ASCII 以外の文字など)は、元の文字に戻して比べる。
 *
 * @param diff unified diff の全文。
 * @param path リポジトリの根からのパス。リネームは、元と先のどちらでもよい。
 * @returns 一致した節をつないだ文。一致する節がなければ null。
 */
export function diffForFile(diff: string, path: string): string | null {
  const matched: string[] = [];
  for (const section of sectionsOf(diff)) {
    if (pathsOfSection(section.text).has(path)) matched.push(section.text);
  }
  return matched.length === 0 ? null : matched.join("");
}

/** 文の中の範囲。位置は UTF-16 の単位で、始まりを含み、終わりを含まない。 */
export type TextRange = { readonly start: number; readonly end: number };

// 範囲を、始まりの順に並べ、重なるか接するものをつなぐ。空の範囲は捨てる。
function mergedRanges(ranges: readonly TextRange[]): readonly TextRange[] {
  const sorted = ranges
    .filter((range) => range.end > range.start)
    .toSorted((left, right) => left.start - right.start);
  const merged: { start: number; end: number }[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
}

/**
 * 差分のうち、いくつかの範囲を合わせたものが、節をまるごと覆うファイルのパスを返す。
 *
 * エージェントに返した差分のページから、どのファイルの差分を始めから終わりまで返したかを数えるために使う。
 * 1つの節が、続けて読んだ複数のページにまたがってもよい。範囲の間に隙間があれば、その隙間を含む節は覆わない。
 * 1つのパスが複数の節に分かれるときは、すべての節を覆ったときだけ返す。
 * ファイルは、`diffForFile` と同じ行で決める。リネームとコピーは、元と先の両方を返す。
 *
 * @param diff unified diff の全文。`diffForFile` で絞った文でもよい。
 * @param ranges 返した範囲。順と重なりは問わない。
 * @returns パス。同じパスは1つにする。最後の節の、差分の順。
 */
export function filesCoveredBy(
  diff: string,
  ranges: readonly TextRange[],
): readonly string[] {
  const merged = mergedRanges(ranges);
  const covered = new Map<string, boolean>();
  for (const section of sectionsOf(diff)) {
    const whole = merged.some(
      (range) => range.start <= section.start && section.end <= range.end,
    );
    for (const path of pathsOfSection(section.text)) {
      const before = covered.get(path) ?? true;
      covered.delete(path);
      covered.set(path, before && whole);
    }
  }
  return [...covered].filter(([, whole]) => whole).map(([path]) => path);
}

// 位置が、サロゲートペアの2つ目(下位)の単位か。
function isLowSurrogateAt(text: string, index: number): boolean {
  const unit = text.charCodeAt(index);
  return unit >= 0xdc00 && unit <= 0xdfff;
}

// 位置が、サロゲートペアの1つ目(上位)の単位か。
function isHighSurrogateAt(text: string, index: number): boolean {
  const unit = text.charCodeAt(index);
  return unit >= 0xd800 && unit <= 0xdbff;
}

/**
 * 文を、決まった長さの1ページに切る。
 *
 * 長さと位置は、UTF-16 の単位で数える。サロゲートペアは割らない。
 * ページの終わりが組の途中なら、組の終わりまで延ばす(1ページが `size` より1単位長くなりうる)。
 * 開始の位置が組の2つ目なら、組の頭まで戻す。1単位のページでも進み、単位は失われない。
 * 文の大きさに比例するのは、切り出す1ページだけで、全文は複製しない。
 *
 * @param text 切る文。
 * @param offset 開始の位置。文の長さ以上なら、空のページを返す。
 * @param size ページの長さ。1以上にする。
 * @returns ページの文、次のページの開始の位置(最後のページなら null)、文全体の長さ。
 */
export function pageOfText(
  text: string,
  offset: number,
  size: number,
): {
  readonly text: string;
  readonly nextOffset: number | null;
  readonly total: number;
} {
  const total = text.length;
  if (offset >= total) return { text: "", nextOffset: null, total };
  const start =
    isLowSurrogateAt(text, offset) && isHighSurrogateAt(text, offset - 1)
      ? offset - 1
      : offset;
  let end = Math.min(start + size, total);
  if (
    end < total &&
    isHighSurrogateAt(text, end - 1) &&
    isLowSurrogateAt(text, end)
  ) {
    end += 1;
  }
  return {
    text: text.slice(start, end),
    nextOffset: end < total ? end : null,
    total,
  };
}
