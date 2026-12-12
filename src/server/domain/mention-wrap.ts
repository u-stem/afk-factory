// エージェントが書いた Markdown の、`@名前` を、コードの範囲(`` `@名前` ``)に包む。
// GitHub は、描画した後の文字から、`@名前` を見つけて通知にする。コードの範囲の中は、通知にならない。
// ファクトリーが GitHub に書く文は、利用者のアカウントで書かれる。無関係の人に、通知が届かないようにするため。
// 包む以外には、何も書き換えない。

// 通知の宛先を含む、語の文字。`@types/node`、`@sugara/web`、`react@18`、`a@example.com` の全体を、1つの語として読む。
const WORD_CHARACTER = /[A-Za-z0-9_.+/@~-]/;

// `@` の表し方。文字そのもの、数値の文字参照(`&#64;`、`&#x40;`)、名前の文字参照(`&commat;`)。
// 描画した後は、どれも `@` になり、通知になる。バックスラッシュで消した `\@` も、同じである。
const AT_REFERENCE = /&(?:#0*64|#[xX]0*40|commat);/y;

// 通知の宛先として読める並び。`@` の後に、英数字か `_` が続く。
const MENTION_SHAPE = /@[A-Za-z0-9_]/;

// 描画しない、あるいは宛先を見に行かない場所。HTML のタグ、メールと URL の自動リンク。
const TAG_OR_AUTOLINK =
  /<(?:\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?|[A-Za-z][A-Za-z0-9+.-]*:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/y;

// 地の文の URL。リンクになるので、その中の `@` は、通知にならない。
const BARE_URL = /(?:https?:\/\/|www\.)[^\s<]*/iy;

// 参照定義の行。`[名前]: 宛先 "題"` の全体を、そのまま残す。
// 脚注の定義(`[^1]: …`)は、文を持つので、含めない。
const REFERENCE_DEFINITION = /^ {0,3}\[(?!\^)[^\]\n]+\]:/;

// コードの囲みの始まりと終わり。字下げは3つまで。バッククォートの囲みの情報の文字列には、バッククォートを含めない。
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;

// HTML のブロックの始まり。字下げは3つまで。
const HTML_START = /^ {0,3}<[A-Za-z/!?]/;

type Mode = "markdown" | "html";

// 囲みの閉じる行か。始まりと同じ文字で、同じかそれ以上の長さで、ほかに何もない。
function closesFence(line: string, open: string): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  const fence = match?.[1];
  return (
    fence !== undefined &&
    fence.startsWith(open.charAt(0)) &&
    fence.length >= open.length
  );
}

// 開きの長さと同じバッククォートの並びで閉じる、コードの範囲の終わりの位置(閉じの後ろ)。なければ -1。
function codeSpanEnd(text: string, from: number, length: number): number {
  let at = from;
  while (at < text.length) {
    if (text.charAt(at) !== "`") {
      at += 1;
      continue;
    }
    let end = at;
    while (text.charAt(end) === "`") end += 1;
    if (end - at === length) return end;
    at = end;
  }
  return -1;
}

// 閉じ括弧までの位置(閉じ括弧の後ろ)。入れ子の括弧を数える。なければ -1。
function parenthesisEnd(text: string, from: number): number {
  let depth = 1;
  for (let at = from; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === "\\") {
      at += 1;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  return -1;
}

// 語の両端から、宛先の一部でない記号を外す。外した記号は、そのまま残す。
function splitWord(word: string): {
  readonly lead: string;
  readonly core: string;
  readonly tail: string;
} {
  const lead = /^[.+/-]*/.exec(word)?.[0] ?? "";
  const rest = word.slice(lead.length);
  const tail = /[.+/-]*$/.exec(rest)?.[0] ?? "";
  return { lead, core: rest.slice(0, rest.length - tail.length), tail };
}

// 1つの語を、宛先を含むなら包む。数値と名前の文字参照は、`@` にして書く。
// `fence` は、包むバッククォートの並び。文の中の、どのバッククォートの並びより長い。
function wrapWord(word: string, mode: Mode, fence: string): string {
  const decoded = word.replaceAll(/&(?:#0*64|#[xX]0*40|commat);/g, "@");
  if (!MENTION_SHAPE.test(decoded)) return word;
  const { lead, core, tail } = splitWord(decoded);
  if (!MENTION_SHAPE.test(core)) return decoded;
  return `${lead}${mode === "html" ? `<code>${core}</code>` : `${fence}${core}${fence}`}${tail}`;
}

// 位置から、固定位置の正規表現(`y`)が当たる文字列。当たらなければ undefined。位置から後ろを切り出さないので、長い文でも線形で終わる。
function matchAt(
  pattern: RegExp,
  text: string,
  at: number,
): string | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

// 文の中で一番長い、バッククォートの並びの長さ。
function longestBacktickRun(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
}

// 読んだ文の1つの断片。`word` は、包むかを決める語。ほかは、そのまま残す。
type Item = { readonly text: string; readonly word: boolean };

// 1つのまとまりの文を、先頭から読んで、宛先を包む。コードの範囲、タグ、リンクの宛先、URL は、そのまま残す。
// 包むバッククォートは、そのまま残した文の中の、対にならないバッククォートの並びより長くする。
// 同じ長さの並びとだけが対になるので、対にならない並びが、包んだ範囲と対にならない。
function wrapInline(text: string, mode: Mode): string {
  const items: Item[] = [];
  let loose = 0;
  const keep = (kept: string): void => {
    items.push({ text: kept, word: false });
  };
  let at = 0;
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === "`" && mode === "markdown") {
      let end = at;
      while (text.charAt(end) === "`") end += 1;
      const close = codeSpanEnd(text, end, end - at);
      if (close === -1) loose = Math.max(loose, end - at);
      const stop = close === -1 ? end : close;
      keep(text.slice(at, stop));
      at = stop;
    } else if (char === "\\") {
      // `\@` は、描画すると `@` になる。バックスラッシュを外して、語として読む。
      if (text.charAt(at + 1) === "@") {
        at += 1;
      } else {
        keep(text.slice(at, at + 2));
        at += 2;
      }
    } else if (char === "<") {
      const tag = matchAt(TAG_OR_AUTOLINK, text, at) ?? char;
      loose = Math.max(loose, longestBacktickRun(tag));
      keep(tag);
      at += tag.length;
    } else if (char === "]" && text.charAt(at + 1) === "(") {
      const end = parenthesisEnd(text, at + 2);
      const stop = end === -1 ? at + 2 : end;
      loose = Math.max(loose, longestBacktickRun(text.slice(at, stop)));
      keep(text.slice(at, stop));
      at = stop;
    } else if (
      WORD_CHARACTER.test(char) ||
      matchAt(AT_REFERENCE, text, at) !== undefined
    ) {
      // 地の文の URL は、リンクになる。語として読まずに、そのまま残す。
      const url = matchAt(BARE_URL, text, at);
      const word = url ?? readWord(text, at);
      if (url === undefined) {
        items.push({ text: word, word: true });
      } else {
        keep(word);
      }
      at += word.length;
    } else {
      keep(char);
      at += 1;
    }
  }
  const fence = "`".repeat(loose + 1);
  return items
    .map((item, index) => {
      const wrapped = item.word ? wrapWord(item.text, mode, fence) : item.text;
      if (mode === "html" || wrapped === item.text) return wrapped;
      // 包んだ範囲の隣に、バッククォートがあると、並びがつながる。空白で離す。
      const before = items[index - 1]?.text.endsWith("`") === true;
      const after = items[index + 1]?.text.startsWith("`") === true;
      return `${before ? " " : ""}${wrapped}${after ? " " : ""}`;
    })
    .join("");
}

// 位置から続く、語の文字と、`@` の文字参照の並びを読む。
function readWord(text: string, from: number): string {
  let at = from;
  while (at < text.length) {
    const reference = matchAt(AT_REFERENCE, text, at);
    if (reference !== undefined) {
      at += reference.length;
    } else if (WORD_CHARACTER.test(text.charAt(at))) {
      at += 1;
    } else {
      break;
    }
  }
  return text.slice(from, Math.max(at, from + 1));
}

/**
 * エージェントが書いた Markdown の、`@名前` を、コードの範囲に包む。
 *
 * 包むのは、地の文の `@名前` だけである。`@types/node`、`@sugara/web` のようなスコープ付きの名前も、1つの語として包む。
 * `react@18` や `a@example.com` のように、`@` の前に文字がある語も、語の全体を包む。
 * `&#64;`、`&#x40;`、`&commat;` と書いた `@` は、`@` にして書く。描画した後は、どれも通知になるため。`\@` も同じである。
 * 次の場所は、そのまま残す。
 * - コードの囲み(`` ``` `` と `~~~`)の中。`suggestion` の囲みも含む。囲みが閉じていなければ、文の終わりまで
 * - バッククォートのコードの範囲の中
 * - リンクと画像の宛先(`](…)`)、参照定義の行、HTML のタグ、自動リンク(`<…>`)、地の文の URL
 * HTML のブロック(行頭の `<` の行から、次の空行まで)の中では、Markdown が読まれない。`<code>@名前</code>` に包む。
 * 行頭が `<` の行は、HTML のブロックとして扱う。その行の後の囲みは、囲みと読まない。囲みと読むと、囲みの中を包まずに残すため、通知を外へ漏らすことがある。
 * 字下げが4つ以上の行と、引用や箇条書きの中の囲みは、囲みと読まない。その中の `@名前` は包む。包みすぎるだけで、通知は漏れない。
 *
 * @param markdown エージェントが書いた Markdown。
 */
export function wrapMentions(markdown: string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  let fence: string | null = null;
  let html = false;
  const flush = (): void => {
    if (paragraph.length > 0) {
      out.push(wrapParagraph(paragraph));
      paragraph = [];
    }
  };
  for (const line of markdown.split("\n")) {
    if (fence !== null) {
      out.push(line);
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    if (line.trim() === "") {
      flush();
      html = false;
      out.push(line);
      continue;
    }
    if (html || HTML_START.test(line)) {
      flush();
      html = true;
      out.push(wrapInline(line, "html"));
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    const info = open?.[2] ?? "";
    const marks = open?.[1] ?? "";
    if (open !== null && !(marks.startsWith("`") && info.includes("`"))) {
      flush();
      out.push(line);
      fence = marks;
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out.join("\n");
}

// 空行と囲みに挟まれた、行の並びを包む。コードの範囲は、行をまたげるので、まとめて読む。参照定義の行は、そのまま残す。
function wrapParagraph(lines: readonly string[]): string {
  const kept = lines.map((line) => REFERENCE_DEFINITION.test(line));
  const groups: { readonly keep: boolean; readonly lines: string[] }[] = [];
  lines.forEach((line, index) => {
    const keep = kept[index] === true;
    const last = groups.at(-1);
    if (last !== undefined && last.keep === keep) {
      last.lines.push(line);
    } else {
      groups.push({ keep, lines: [line] });
    }
  });
  return groups
    .map((group) =>
      group.keep
        ? group.lines.join("\n")
        : wrapInline(group.lines.join("\n"), "markdown"),
    )
    .join("\n");
}
