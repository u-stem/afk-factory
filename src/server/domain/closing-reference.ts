import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";

/** PR の本文に Issue を閉じる行を足すための、Issue の場所。`repositoryId` は、Issue を読んだときに GitHub が返したリポジトリの ID。 */
export type ClosedIssue = {
  /** Issue のあるリポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly repositoryId: string;
  readonly number: number;
};

// GitHub が、PR かコミットを閉じる語として読む語。大文字と小文字は区別しない。
const KEYWORD = String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)`;

// 語と参照の間。空白(タブと nbsp を含む)か、コロン(前後に空白と、強調の記号 `*` `_` `~` があってもよい)。改行は含めない。
// 改行を挟むと閉じないことと、強調の中のコロンでも閉じないことは、測ってある。強調の記号は、測った結果より広く数える。
// 空白の並びが、後戻りで長くならないよう、選択肢を分けて書く。
const SEPARATOR = String.raw`[*_~]*(?:[ \t ]*:[*_~]*[ \t ]*|[ \t ]+)`;

// 語の後ろに続くと、参照になりうるものの始まり。`\` の逃がしが前にあっても、閉じる(`Fixes \#35` は、測ってある)。`#`、`GH-`、`owner/name#`、URL の始まり、`github.com`、`<`(自動リンクと HTML の `a`)、`[`(Markdown のリンク)。
const REFERENCE_START = String.raw`#|GH-|[\w.-]+\/[\w.-]+#|https?:|www\.|github\.com|<|\[`;

// 参照になりうるものが続く語。後ろは先読みにして、語だけを包めるようにする。
const KEYWORD_BEFORE_REFERENCE = new RegExp(
  `${KEYWORD}(?=${SEPARATOR}\\\\?(?:${REFERENCE_START}))`,
  "gi",
);

/**
 * 文の中の、参照が続く閉じる語を、コードの範囲に包んで、閉じる力を外す。
 *
 * 語は `` `Fixes` `` のように包む。語の後ろ(コロン、空白、強調の記号の後)に、`#`、`GH-`、`owner/name#`、URL の始まり、`github.com`、`<`、`[` が続くときだけ包む。
 * 1つの規則で、`#12`、`owner/name#12`、`GH-12`、URL、`<URL>`、Markdown のリンク、参照式のリンク、HTML の `a`、カンマで並べた参照を、まとめて外せる。
 * 参照の側は変えない。続くものが参照になるかは見分けないので、`fixes [WIP]` のような文も包む。
 * 「this fixes the bug」のように、参照が続かない語は、変えない。
 * 2回通しても、同じ文になる。包んだ語は、後ろに空白かコロンが続かないので、もう当たらない。
 *
 * コードの範囲とコードブロックの中は、変えない(閉じないことを、測ってある)。見分けるのは、次の場合に限る。
 * - 文に `<` が1つもない(HTML と自動リンクは、コードの範囲より先に読まれうるので、見分けを諦め、全体を包む)
 * - コードブロックは、行頭から3つまでの空白の後に、同じ記号(`` ` `` か `~`)が3つ以上並ぶ囲みで、同じ記号の長さ以上の囲みで閉じるもの。閉じていない囲みは、コードとみなさない
 * - コードの範囲は、1行の中で、同じ長さの `` ` `` の並びが対になるもの。`\` の直後の `` ` `` は、数えない
 * 見分けられない場所の語は、包む。コードの範囲の中の語を包むと、バッククォートが入れ子になり、表示が崩れる。読めなくはならず、閉じる力は残らない。
 *
 * 測った結果(2026-12-11、GitHub の非公開のリポジトリで、開いた PR の GraphQL `closingIssuesReferences` を読んだ)。
 * - 本文の次の形は、閉じる: `Closes #20`、`Fixes: #23`、`Fixes #25, #26`(2つとも)、`fixes GH-29`、`Resolves <URL>` と URL の直書き、`Fixes [text](URL)`、`Fixes [text][r]` と `[r]: URL`、`Fixes <a href="URL">`、`Fixes \#35`(`\` の逃がしは効かない)
 * - 本文の次の形は、閉じない: 参照のコードの範囲(`` Closes `#21` ``)、URL のコードの範囲、`**Fixes:** #22`、語と参照の間の改行、コードブロックの中、`Fixes #21 and #22` の `#22`、コードの範囲に入れた語(`` `Fixes` #22 `` など、どの形でも)
 * - PR の題は、閉じる語を読まない(本文が空の PR で、`closes #27` を書いても結びつかない)。そのため、題は変えない(`publish` が、そのまま渡す)
 * - 測っていない: コミットのメッセージ(GitHub の文書は、閉じるとしている)。マージしたときの動き。ほかのリポジトリの Issue(`owner/name#N`)
 *
 * @param text エージェントが書いた、PR の本文。
 * @returns 参照が続く閉じる語を、コードの範囲に包んだ文。
 */
export function neutraliseClosingKeywords(text: string): string {
  return inertPieces(text)
    .map((piece) =>
      piece.inert
        ? piece.text
        : piece.text.replaceAll(
            KEYWORD_BEFORE_REFERENCE,
            (keyword) => `\`${keyword}\``,
          ),
    )
    .join("");
}

/** 文の一部。`inert` は、コードの範囲かコードブロックで、閉じる語を読まれない部分。 */
type Piece = { readonly inert: boolean; readonly text: string };

// コードブロックの始まりの行。行頭から3つまでの空白の後に、`` ` `` か `~` が3つ以上並ぶ。
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

// 改行を含めて、行に分ける。
function linesOf(text: string): string[] {
  return text.split(/(?<=\n)/);
}

function withoutBreak(line: string): string {
  return line.replace(/\r?\n$/, "");
}

// `start` の行(`line`)で始まり、閉じている囲みの、次の行の位置。囲みでないか、閉じていなければ undefined。
// 正規表現の取り込みは、当たれば必ずあるので、`String` で文字にする。
function fenceEnd(
  lines: readonly string[],
  start: number,
  line: string,
): number | undefined {
  const opening = FENCE.exec(withoutBreak(line));
  if (opening === null) return undefined;
  const fence = String(opening[1]);
  // `` ` `` の囲みの、情報の文字列は、`` ` `` を含めない。含むと、コードの範囲の始まりになる。
  if (fence.startsWith("`") && String(opening[2]).includes("`")) {
    return undefined;
  }
  for (const [offset, candidate] of lines.slice(start + 1).entries()) {
    const closing = FENCE_CLOSE.exec(withoutBreak(candidate));
    if (closing === null) continue;
    const mark = String(closing[1]);
    if (mark.startsWith(fence.slice(0, 1)) && mark.length >= fence.length) {
      return start + offset + 2;
    }
  }
  return undefined;
}

// `` ` `` の並びの長さ。
function runLength(line: string, from: number): number {
  let end = from;
  while (line.charAt(end) === "`") end += 1;
  return end - from;
}

// `from` 以降で、ちょうど `length` の長さの `` ` `` の並びが始まる位置。なければ undefined。
function findRun(
  line: string,
  from: number,
  length: number,
): number | undefined {
  let index = from;
  while (index < line.length) {
    if (line.charAt(index) !== "`") {
      index += 1;
      continue;
    }
    const run = runLength(line, index);
    if (run === length) return index;
    index += run;
  }
  return undefined;
}

// コードブロックの外の文を、1行の中のコードの範囲と、それ以外に分ける。
function inlinePieces(prose: string): Piece[] {
  const pieces: Piece[] = [];
  let plain = "";
  for (const line of linesOf(prose)) {
    let index = 0;
    while (index < line.length) {
      const char = line.charAt(index);
      // `\` の直後の `` ` `` は、文字である。並びの残りは、後で数える。
      if (char === "\\" && line.charAt(index + 1) === "`") {
        plain += line.slice(index, index + 2);
        index += 2;
        continue;
      }
      if (char !== "`") {
        plain += char;
        index += 1;
        continue;
      }
      const length = runLength(line, index);
      const close = findRun(line, index + length, length);
      if (close === undefined) {
        plain += line.slice(index, index + length);
        index += length;
        continue;
      }
      if (plain !== "") pieces.push({ inert: false, text: plain });
      plain = "";
      pieces.push({ inert: true, text: line.slice(index, close + length) });
      index = close + length;
    }
  }
  if (plain !== "") pieces.push({ inert: false, text: plain });
  return pieces;
}

// 文を、コードの範囲とコードブロックと、それ以外に分ける。つなげると、元の文になる。
function inertPieces(text: string): Piece[] {
  // `<` があれば、HTML か自動リンクが、バッククォートより先に読まれうる。見分けを諦め、全体を包む側に倒す。
  if (text.includes("<")) return [{ inert: false, text }];
  const lines = linesOf(text);
  const pieces: Piece[] = [];
  let prose = "";
  // 囲みの中の行は、囲みの次の行まで、読み飛ばす。
  let skipUntil = 0;
  for (const [index, line] of lines.entries()) {
    if (index < skipUntil) continue;
    const end = fenceEnd(lines, index, line);
    if (end === undefined) {
      prose += line;
      continue;
    }
    pieces.push(...inlinePieces(prose));
    prose = "";
    pieces.push({ inert: true, text: lines.slice(index, end).join("") });
    skipUntil = end;
  }
  pieces.push(...inlinePieces(prose));
  return pieces;
}

// 語と、その後ろの区切り。参照を読むときは、この後ろから始める。
const KEYWORD_WITH_SEPARATOR = new RegExp(`${KEYWORD}${SEPARATOR}`, "gi");

// 参照の URL。Issue か PR。`github.com` の前の `https://` と `www.` は、なくてもよい。1組目が `owner/name`、2組目が番号。
const ISSUE_URL = String.raw`(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)`;

// コンマの区切り。語は、カンマで並べた参照の、どの項目にも効く(測ってある)。`and` の後ろには効かない。
const LIST_COMMA = /[ \t]*,[ \t]*/y;

// 参照の書き方ごとの、読み方。`y` は、今の位置から始まるものだけを読む。
const REFERENCE_FORMS = [
  // URL(`<URL>` も)。
  {
    pattern: new RegExp(`<?${ISSUE_URL}(?:[?#][^\\s<>),]*)?>?`, "iy"),
    kind: "url",
  },
  // Markdown のリンク。文字は何でもよい。
  {
    pattern: new RegExp(`\\[[^\\]\\n]*\\]\\([ \\t]*<?${ISSUE_URL}`, "iy"),
    kind: "url",
  },
  // HTML の `a`。
  {
    pattern: new RegExp(`<a\\s[^>]*?href\\s*=\\s*["']?${ISSUE_URL}`, "iy"),
    kind: "url",
  },
  // 参照式のリンク(`[text][r]`、`[r][]`、`[r]`)。`[r]: URL` の定義を、同じ文から探す。
  {
    pattern: /\[([^\]\n]*)\](?:\[([^\]\n]*)\])?/y,
    kind: "label",
  },
  { pattern: /([\w.-]+\/[\w.-]+)#(\d+)/y, kind: "url" },
  { pattern: /\\?#(\d+)/y, kind: "number" },
  { pattern: /GH-(\d+)/iy, kind: "number" },
] as const;

/** 閉じる語に続く参照。`repository` は、書いてあるとき(`owner/name`)だけ。 */
type ClosingReference = {
  readonly repository: string | undefined;
  readonly number: number;
};

type ReferenceRead = {
  readonly reference: ClosingReference | undefined;
  readonly end: number;
};

// 文の `[label]: URL` の定義を、ラベルを小文字にして集める。
function readDefinitions(text: string): ReadonlyMap<string, ClosingReference> {
  const definitions = new Map<string, ClosingReference>();
  const pattern = new RegExp(
    `^[ \\t]{0,3}\\[([^\\]\\n]+)\\]:[ \\t]*<?${ISSUE_URL}`,
    "gim",
  );
  for (const match of text.matchAll(pattern)) {
    const [, label, repository, digits] = match;
    definitions.set(String(label).toLowerCase(), {
      repository: String(repository),
      number: Number(digits),
    });
  }
  return definitions;
}

function toReference(
  repository: string | undefined,
  digits: string | undefined,
): ClosingReference | undefined {
  const number = Number(digits);
  return Number.isSafeInteger(number) && number > 0
    ? { repository, number }
    : undefined;
}

// `position` から、参照を1つ読む。参照でなければ undefined。
// 番号が大きすぎるなど、Issue にならない参照は、`reference` が undefined で、読んだ長さだけを返す。
function readReference(
  text: string,
  position: number,
  definitions: ReadonlyMap<string, ClosingReference>,
): ReferenceRead | undefined {
  for (const form of REFERENCE_FORMS) {
    form.pattern.lastIndex = position;
    const match = form.pattern.exec(text);
    if (match === null) continue;
    const end = position + match[0].length;
    if (form.kind === "number") {
      return { reference: toReference(undefined, match[1]), end };
    }
    if (form.kind === "url") {
      // `owner/name#<番号>` と URL の形は、どちらも、1組目が `owner/name`、2組目が番号。
      return { reference: toReference(match[1], match[2]), end };
    }
    // 参照式のリンク。2組目があれば、それがラベル。なければ、1組目がラベル。
    const label = String(match[2] || match[1]);
    const defined = definitions.get(label.toLowerCase());
    if (defined === undefined) continue;
    return { reference: defined, end };
  }
  return undefined;
}

// 文の、閉じる語に続く参照を、出てきた順に読む。
// 語の後ろの参照と、カンマで続く参照を、すべて読む。`and` の後ろは読まない。
function closingReferences(text: string): ClosingReference[] {
  const definitions = readDefinitions(text);
  const found: ClosingReference[] = [];
  const keyword = new RegExp(KEYWORD_WITH_SEPARATOR.source, "gi");
  for (;;) {
    const match = keyword.exec(text);
    if (match === null) break;
    let item = readReference(text, keyword.lastIndex, definitions);
    while (item !== undefined) {
      if (item.reference !== undefined) found.push(item.reference);
      keyword.lastIndex = Math.max(keyword.lastIndex, item.end);
      LIST_COMMA.lastIndex = item.end;
      const comma = LIST_COMMA.exec(text);
      item =
        comma === null
          ? undefined
          : readReference(text, item.end + comma[0].length, definitions);
    }
  }
  return found;
}

/**
 * コミットのメッセージの、閉じる語に続く参照を、人が読む表記で並べる。
 *
 * 読む参照は、次のとおりである。測っていないので、コミットのメッセージは、GitHub の文書にある形に、広めに合わせる。
 * - `#<番号>`、`<owner>/<name>#<番号>`、`GH-<番号>`
 * - `github.com` の Issue と PR の URL(`<URL>` も)。`https://` と `www.` はなくてもよい
 * - Markdown のリンク(`[text](URL)`)、参照式のリンク(`[text][r]` と、同じメッセージの `[r]: URL`)、HTML の `a`(`<a href="URL">`)
 * - 語に続く参照の後ろに、カンマで続く参照は、すべて読む(`Fixes #1, #2` は、2つとも)。`and` の後ろは、最初の1つだけを読む
 * 語と参照の間は、空白かコロンである。改行は挟まない。
 *
 * 同じ参照は1つにする(リポジトリの名前は大文字と小文字を区別しない)。出てきた順に並べる。
 * 同じリポジトリの Issue は `#<番号>`、ほかのリポジトリの Issue と URL は `<owner>/<name>#<番号>` と書く。
 * ファクトリーが閉じる Issue(`closedByFactory`)は、閉じるのが決まりなので、並べない。
 * Issue かどうかは見分けない。PR の番号も、語に続けば並べる。
 *
 * @param messages 範囲のコミットのメッセージ。
 * @param closedByFactory ファクトリーが PR の本文で閉じる Issue(`factoryClosedIssue`)。ないときは undefined。
 * @returns 参照の表記。閉じる語がなければ空。
 */
export function commitClosingReferences(
  messages: readonly string[],
  closedByFactory: ClosedIssue | undefined,
): readonly string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const message of messages) {
    for (const { repository, number } of closingReferences(message)) {
      if (
        closedByFactory !== undefined &&
        number === closedByFactory.number &&
        (repository === undefined ||
          repository.toLowerCase() === closedByFactory.repository.toLowerCase())
      ) {
        continue;
      }
      const label = `${repository ?? ""}#${number}`;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push(label);
    }
  }
  return labels;
}

/**
 * ファクトリーが、PR の本文で閉じる Issue を決める。
 *
 * PR のリポジトリが、Issue のリポジトリと同じときだけ、閉じる。
 * 同じかは、GitHub のリポジトリの ID で見分ける(`isSameRepository`)。どちらかが ID を持たなければ、大文字と小文字を区別せずに名前で見分ける。
 * 違うリポジトリの Issue は閉じない。閉じる行を書くと、そのリポジトリの名前が PR の本文に載り、改名や名前の再利用で、別のリポジトリを指すことがあるため。
 * 番号は、正の整数のときだけ使う。
 *
 * @param issue 作業項目の元の Issue。
 * @param pullRequest PR を作るリポジトリ。名前と、登録した GitHub の ID(なければ null)。
 * @returns 閉じる Issue。閉じないときは undefined。
 */
export function factoryClosedIssue(
  issue: ClosedIssue,
  pullRequest: RepositoryOwner,
): ClosedIssue | undefined {
  if (!Number.isSafeInteger(issue.number) || issue.number <= 0) {
    return undefined;
  }
  return isSameRepository(pullRequest, {
    githubId: issue.repositoryId,
    fullName: issue.repository,
  })
    ? issue
    : undefined;
}

/**
 * PR の本文の後に足す、Issue を閉じる行を決める。
 *
 * 閉じるのは、`factoryClosedIssue` が決めた Issue だけで、`Closes #<番号>` を足す。
 * 本文は、足す前に `neutraliseClosingKeywords` を通す。エージェントが書いた閉じる語は残らないので、この行が、閉じる参照のただ1つになる。
 * 行を足す場所は、ファクトリーの記録の前である。記録の書き換え(`withRecord`)が、記録の前の文を残すため、行が1つのまま保たれる。
 *
 * @param issue 閉じる Issue。
 * @param pullRequest PR を作るリポジトリ。名前と、登録した GitHub の ID(なければ null)。
 * @returns 足す文の並び。足さないときは空。
 */
export function closingSections(
  issue: ClosedIssue,
  pullRequest: RepositoryOwner,
): string[] {
  const closed = factoryClosedIssue(issue, pullRequest);
  return closed === undefined ? [] : [`Closes #${closed.number}`];
}
