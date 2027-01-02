import { withoutImageReferences } from "@/server/domain/image-references";
import { codeSpan } from "@/server/domain/markdown-code";

// 規則は、許す並びだけを通す。それ以外は、コードの範囲に入れるか、バックスラッシュで消す。
// 通すのは、次の3つだけである。
// - ASCII の英数字だけの語(16進数の列と、`www` などの特別な語を除く)
// - ASCII 以外の文字と空白
// - エージェント自身のバッククォートのコードの範囲
// 規則は、GitHub の描画(`POST /markdown`、`mode=gfm`)で確かめた振る舞いに頼る。
// 頼る振る舞いは、規則の横に書く。規則を変えるときは、作り物の文(`@octocat`、`#1`、`octocat/Hello-World` のコミット)だけを使って、もう一度描画させる。
// 描いた HTML の箇条書きの項目から、`<code>` を除いた後に、タグが残らず、リンクと通知と参照がないことを確かめる。
// 確かめた攻撃の文と、整えた後の文は、`markdown-prose.small.test.ts` にある。

// 空白として扱う文字。1つの空白にまとめる。改行は、行の外に出るので、空白にする。
const WHITESPACE = /[\s\u0085\p{Z}]+/gu;
/**
 * 取り除く文字。見えないまま、文の読み方を変えたり、空の文を中身があるように見せたりするため。
 *
 * - 制御文字(NUL を含む)と、書式の文字(向きの上書き、幅のない文字、BOM、タグの文字)
 * - 異体字選択子(U+FE00 から U+FE0F、U+E0100 から U+E01EF)と、結合書記素ジョイナー(U+034F)。直前の文字に付き、何も描かない
 * - ハングルの埋め字(U+115F、U+1160、U+3164、U+FFA0)と、点字の空白(U+2800)。文字だが、何も描かない
 */
// 異体字選択子は、`\p{Variation_Selector}` で書く。U+FE00 から U+FE0F と U+E0100 から U+E01EF のほかに、モンゴル文字の U+180B から U+180F を含む。
// 結合文字を文字クラスに入れると、lint が誤読を警告するので、U+034F は選択肢として書く。
const INVISIBLE =
  /[\p{Cc}\p{Cf}\p{Variation_Selector}\u115F\u1160\u2800\u3164\uFFA0]|\u034F/gu;

// ASCII の、空白でない文字の並び。通すかを、並びごとに決める。
// 頼る振る舞い: GitHub は、描画した後の文字の並びから、通知、参照、コミット、URL、メールアドレス、CVE の番号を見つけて、リンクにする。
// - `\@octocat`、`\#1`、`&#64;octocat` と書いても、描画した後は `@octocat` と `#1` で、リンクになる。バックスラッシュでは防げない。
// - `octocat/Hello-World/issues/1` のような、スキームのない参照もリンクになる。
// - `https://例え.jp` や `www.例え.jp` のように、ホスト名が ASCII でなくても、リンクになる。
// - `:smile:` は絵文字になる。`\:smile\:` と書いても同じである。
// - `$x$` は、`\$x\$` と書いても、数式になる。
// - `<code>` の中は、リンクにも通知にも絵文字にも数式にもしない。
// そのため、英数字だけの語以外は、並びごと、コードの範囲に入れる。
const ASCII_RUN = /[\x21-\x7E]+/g;

// 並びの両端から外して、そのまま(バックスラッシュで消して)置く、文の区切りの記号。
// 括弧と引用符は、対ごと外れるときか、対がないときだけ外す(`asciiPiece`)。`c.json(undefined)` の `)` だけを外すと、対がコードの範囲の端で割れるため。
// 外した残りが英数字だけの語なら、語は通す。始めには、閉じていない括弧と引用符だけを外す。`.gitignore` の `.` は、語の一部だからである。
// 終わりには `:` も外すが、始めには外さない。`:smile:` を、絵文字として読ませないため。
const LEADING_PUNCTUATION = new Set(["(", '"', "'"]);
const TRAILING_PUNCTUATION = new Set([
  ",",
  ".",
  "!",
  "?",
  ":",
  ";",
  ")",
  '"',
  "'",
]);

const PLAIN_WORD = /^[A-Za-z0-9]+$/;
// 7桁以上の16進数の列は、コミットの SHA として、リンクになりうる。
const HEX_LIKE = /^[0-9a-f]{7,}$/i;
// 英数字だけでも、続く文字でリンクになる語。`www.例え.jp` は、`www` と `.` と ASCII 以外の文字から、リンクになる。
const SPECIAL_WORDS = new Set([
  "www",
  "http",
  "https",
  "ftp",
  "mailto",
  "xmpp",
]);

// ASCII の記号。CommonMark は、ASCII の記号の前のバックスラッシュを、その記号の文字として読む。
const ASCII_PUNCTUATION = /[\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E]/g;

function escapeText(text: string): string {
  return text.replaceAll(ASCII_PUNCTUATION, "\\$&");
}

// 対にする記号。引用符は、開きと閉じが同じ文字である。
const PAIRED_MARK = /["'()]/g;
const LETTER_OR_DIGIT = /[A-Za-z0-9]/;

// 並びの中の、括弧と引用符の対を求める。位置から、相手の位置を引く。対は、交わらない。
// 英数字に挟まれた `'` は、`don't` のような語の一部とみて、数えない。
// 開きの記号の数を持って、対のない閉じで積み重ねを探さないので、線形である。
function pairedMarks(run: string): ReadonlyMap<number, number> {
  const partners = new Map<number, number>();
  const opened: { readonly mark: string; readonly at: number }[] = [];
  const counts = new Map<string, number>();
  const count = (mark: string, by: number): void => {
    counts.set(mark, (counts.get(mark) ?? 0) + by);
  };
  for (const { 0: mark, index: at } of run.matchAll(PAIRED_MARK)) {
    if (isApostrophe(run, at)) continue;
    const opener = mark === ")" ? "(" : mark;
    if (mark === "(" || (counts.get(opener) ?? 0) === 0) {
      if (mark === ")") continue;
      opened.push({ mark, at });
      count(mark, 1);
      continue;
    }
    // 間にある、閉じていない記号は、対のないものとして捨てる。
    let last = opened.pop();
    while (last !== undefined) {
      count(last.mark, -1);
      if (last.mark === opener) {
        partners.set(last.at, at).set(at, last.at);
        break;
      }
      last = opened.pop();
    }
  }
  return partners;
}

function isApostrophe(run: string, at: number): boolean {
  return (
    run.charAt(at) === "'" &&
    LETTER_OR_DIGIT.test(run.charAt(at - 1)) &&
    LETTER_OR_DIGIT.test(run.charAt(at + 1))
  );
}

// ASCII の並び1つを、置く文にする。線形である。
// 対のない括弧と引用符で並びを分け、その記号は、コードの範囲の外に置く。
// `path(3.0 から 4.1)` のように、対が並びをまたぐとき、片方だけがコードの範囲に入らないようにするため。
// 対の中にある、対のない記号では、分けない。分けると、外側の対が割れる。
function asciiRun(run: string): string {
  const partners = pairedMarks(run);
  const parts: string[] = [];
  let from = 0;
  let pairEnd = -1;
  for (const { 0: mark, index: at } of run.matchAll(PAIRED_MARK)) {
    const partner = partners.get(at);
    if (partner !== undefined) {
      pairEnd = Math.max(pairEnd, partner);
    } else if (at > pairEnd && !isApostrophe(run, at)) {
      parts.push(asciiPiece(run, from, at, partners), escapeText(mark));
      from = at + 1;
    }
  }
  parts.push(asciiPiece(run, from, run.length, partners));
  return parts.join("");
}

// 並びの `from` から `to` の前までのうち、両端の区切りの記号を外した、残す範囲を求める。両端から数えるだけである。
function coreRange(
  run: string,
  from: number,
  to: number,
  partners: ReadonlyMap<number, number>,
): { readonly start: number; readonly end: number } {
  let tail = to;
  while (tail > from && TRAILING_PUNCTUATION.has(run.charAt(tail - 1))) {
    tail -= 1;
  }
  let start = from;
  // 始めの記号は、相手も終わりの記号として外れるときだけ外す。
  while (
    start < to &&
    LEADING_PUNCTUATION.has(run.charAt(start)) &&
    (partners.get(start) ?? to) >= tail
  ) {
    start += 1;
  }
  let end = to;
  // 終わりの記号は、相手が残る所にあれば、外さない。
  while (end > Math.max(start, tail) && (partners.get(end - 1) ?? -1) < start) {
    end -= 1;
  }
  // 外した始めの記号の相手が、残す範囲にあれば、その記号から残す。
  // `"name":""` の終わりの `""` のように、終わりの記号が外れずに残ると、始めの `"` だけが外に出るため。
  for (let at = from; at < start; at += 1) {
    const partner = partners.get(at) ?? -1;
    if (partner >= start && partner < end) return { start: at, end };
  }
  return { start, end };
}

// 並びの `from` から `to` の前までを、置く文にする。正規表現を重ねない。
function asciiPiece(
  run: string,
  from: number,
  to: number,
  partners: ReadonlyMap<number, number>,
): string {
  const { start, end } = coreRange(run, from, to, partners);
  const core = run.slice(start, end);
  if (!LETTER_OR_DIGIT.test(core)) {
    // 記号だけの並び。バックスラッシュで消して置く。
    // ただし、`[` と `]` は、項目の頭の `[ ]` が、`\[ \]` と書いてもタスクの箱になる。
    // `$` は、コードの範囲を挟んだ `$`x`$` が、`\$` と書いても数式になる。この2つは、コードの範囲に入れる。
    const whole = run.slice(from, to);
    return /[[\]$]/.test(core) ? codeSpan(whole) : escapeText(whole);
  }
  const plain =
    PLAIN_WORD.test(core) &&
    !HEX_LIKE.test(core) &&
    !SPECIAL_WORDS.has(core.toLowerCase());
  return `${escapeText(run.slice(from, start))}${plain ? core : codeSpan(core)}${escapeText(run.slice(end, to))}`;
}

type Piece = { readonly kind: "code" | "text"; readonly text: string };

// 文を、エージェントが書いたバッククォートのコードの範囲と、それ以外に分ける。
// CommonMark と同じく、同じ長さのバッククォートの並びで、開きと閉じを対にする。対にならない並びは、ただの文字である。
// 閉じは、同じ長さの次の並びである。先に1回通して、開きごとの閉じを求めるので、線形である。
function splitCodeSpans(text: string): Piece[] {
  const runs = Array.from(text.matchAll(/`+/g), (match) => ({
    index: match.index,
    length: match[0].length,
  }));
  const closers = new Map<number, number>();
  const lastOfLength = new Map<number, number>();
  runs.forEach((run, at) => {
    const previous = lastOfLength.get(run.length);
    if (previous !== undefined) closers.set(previous, at);
    lastOfLength.set(run.length, at);
  });
  const pieces: Piece[] = [];
  let cursor = 0;
  let at = 0;
  while (at < runs.length) {
    const open = runs[at];
    const closeAt = closers.get(at);
    const close = closeAt === undefined ? undefined : runs[closeAt];
    if (open === undefined || closeAt === undefined || close === undefined) {
      at += 1;
      continue;
    }
    pieces.push({ kind: "text", text: text.slice(cursor, open.index) });
    pieces.push({
      kind: "code",
      text: text.slice(open.index + open.length, close.index),
    });
    cursor = close.index + close.length;
    at = closeAt + 1;
  }
  pieces.push({ kind: "text", text: text.slice(cursor) });
  return pieces;
}

// コードの範囲の中身。中身の両端の空白は、CommonMark が1つずつ除くので、同じに除く(`codeSpan` が必要なら足す)。
function codeText(content: string): string {
  const padded =
    content.length > 2 &&
    content.startsWith(" ") &&
    content.endsWith(" ") &&
    content.trim() !== "";
  return padded ? content.slice(1, -1) : content;
}

// コードの範囲の外の文。ASCII の並びを1つずつ決め、ASCII 以外の文字と空白は、そのまま置く。
function plainText(text: string): string[] {
  const parts: string[] = [];
  let cursor = 0;
  for (const match of text.matchAll(ASCII_RUN)) {
    parts.push(text.slice(cursor, match.index), asciiRun(match[0]));
    cursor = match.index + match[0].length;
  }
  parts.push(text.slice(cursor));
  return parts;
}

/**
 * エージェントが書いた文を、記号はそのままで、1行にする。`proseText` が、記号を整える前の文である。
 *
 * 画像への参照と、制御文字と、見えない文字(`INVISIBLE`)を取り除き、空白と改行は1つの空白にする。
 * `proseText` の結果は、記号の間にバックスラッシュとコードの範囲の印が入り、秘密の値の走査が値を見逃すことがある。走査には、この文も渡す。
 *
 * @param text エージェントが書いた文。
 * @returns 1行の文。Markdown として置くと、リンクや通知になりうる。
 */
export function flatText(text: string): string {
  // タスクの画像への参照は、コードの範囲を作る前に除く。後で除くと、範囲が壊れるため。
  return withoutImageReferences(
    text.replaceAll(WHITESPACE, " ").replaceAll(INVISIBLE, ""),
  )
    .replaceAll(/ {2,}/g, " ")
    .trim();
}

/**
 * エージェントが書いた1行の文を、PR の本文に、ふつうの文として置けるようにする。
 *
 * 通すのは、ASCII の英数字だけの語と、ASCII 以外の文字と、エージェント自身のバッククォートのコードの範囲だけである。
 * それ以外の ASCII の並び(ファイル名、パス、URL、通知、参照、記号を含む語)は、並びごとコードの範囲に入れる。
 * 文の区切りの記号(語の終わりの `.` `,` など)は、バックスラッシュで消して置く。描画では、バックスラッシュは見えない。
 * 並びの中で対になる丸括弧は、両方をコードの範囲に入れるか、両方を外に置く。並びの中で対にならない丸括弧は、外に置く。引用符も、同じに対にする。
 * 例外は2つある。丸括弧か引用符の対の中にある、対のない丸括弧と引用符は、コードの範囲に残ることがある。
 * 英数字に挟まれた `'` は、語の一部とみて対にしないので、`f'name'` は、終わりの `'` だけが外に出る。
 * 制御文字と、見えない文字(`INVISIBLE`)は取り除き、空白と改行は1つの空白にする。
 * 閉じた1行を返すので、どの位置に置いても、前後の行を巻き込まない。入力の長さに比例する時間で終わる。
 *
 * @param text エージェントが書いた文。
 * @returns 1行の Markdown。空の文は空文字を返す。
 */
export function proseText(text: string): string {
  const parts = splitCodeSpans(flatText(text)).flatMap((piece) =>
    piece.kind === "text"
      ? plainText(piece.text)
      : // 開きと閉じの間には、必ず1文字以上ある(同じ並びなら、1つの並びに数えるため)。中身は空にならない。
        [codeSpan(codeText(piece.text))],
  );
  // コードの範囲どうしが触れると、1つの範囲につながる。空白を1つ挟んで、別の範囲にする。
  // 文字列を伸ばしながら `endsWith` で調べると、毎回つなぎ直して、二乗の時間になる。前の部分だけを持って、最後に1回つなぐ。
  const joined: string[] = [];
  let previous = "";
  for (const part of parts) {
    if (part === "") continue;
    if (previous.endsWith("`") && part.startsWith("`")) joined.push(" ");
    joined.push(part);
    previous = part;
  }
  return joined.join("").trim();
}

/**
 * `proseText` がバックスラッシュで消した記号を、元の記号に戻す。
 *
 * PR の本文から読み戻した文を、Markdown にせず、文字のまま出すときに使う。
 * コードの範囲は、範囲の印も中身も変えない。
 *
 * @param text PR の本文の1行。
 */
export function unescapeProse(text: string): string {
  return text.replaceAll(
    /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|\\([\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E])/g,
    (matched, _ticks, symbol: string | undefined) => symbol ?? matched,
  );
}
