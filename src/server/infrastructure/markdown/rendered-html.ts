import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

// GitHub が描いた HTML(GraphQL の `bodyHTML`)を、見える文だけの、簡単な Markdown にする。
// 許すものを並べる作りにする。文の節と、決まった要素の構造だけを出し、ほかの要素は中の文だけを出す。
// 属性は、下で読むもののほかは、すべて捨てる。
//
// 文は、Markdown や HTML に読める書き方を逃がして出す。画面で描いたときと、後で整え直したときに、
// 見えていた文が、見えない構文に変わらないようにするため。

/** 描いた HTML の要素。読む属性だけを持つ。 */
type Element = {
  readonly tag: string;
  readonly classes: readonly string[];
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: Node[];
  /** 子孫に、段落などのまとまりがあるか。 */
  holdsBlock: boolean;
};

/** 要素か、文。文は、文字参照を読む前の、HTML に書かれたままの値。 */
type Node = Element | string;

/** 1つの段落の中身の並び。`text` は逃がす前の見える文、`markup` は書き上がった Markdown。 */
type Segment =
  | { readonly kind: "text"; readonly value: string }
  | {
      readonly kind: "markup";
      readonly value: string;
      /** 後ろに文字が続くときの書き方。終わりが分かる書き方でないと、続く字まで住所に読まれる。 */
      readonly closed?: string;
    }
  | { readonly kind: "break" };

/** 書き上がった1つのまとまり。`interrupts` は、直前の行に空行なしで続けられる一覧であること。 */
type Block = { readonly text: string; readonly interrupts: boolean };

/** 段落の中を書くときの場所。 */
type Place = {
  /** 表のセルの中。`|` を逃がす。 */
  readonly cell: boolean;
  /** 打ち消し線の中。重ねて印を付けない。3つ以上並ぶ `~` は、コードの囲みになるため。 */
  readonly struck: boolean;
  /** リンクの文の中。`]` を逃がす。コードの中の `]` は、リンクを閉じないので、逃がさない。 */
  readonly linked: boolean;
};

const PROSE: Place = { cell: false, struck: false, linked: false };
const CELL: Place = { cell: true, struck: false, linked: false };

// 中身ごと捨てる要素。描いても文が見えないか、GitHub が足した操作の部品である。
const DROPPED_TAGS: ReadonlySet<string> = new Set([
  "video",
  "audio",
  "rp",
  "template",
  "svg",
  "style",
  "script",
  "button",
  "clipboard-copy",
]);

// 読み上げにだけ読ませる文の class。画面には出ない。
const DROPPED_CLASSES: readonly string[] = ["sr-only", "visually-hidden"];

// 段落を分ける要素。中の語が、隣の語とつながらないようにする。
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "caption",
  "center",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

// 読む属性。ほかは、要素に写さない。
const READ_ATTRIBUTES = [
  "href",
  "src",
  "data-canonical-src",
  "start",
  "checked",
  "data-footnote-ref",
  "data-footnote-backref",
];

// 構造を保つ入れ子の深さの上限。超えた要素は、改行だけにして、中の文を外側に続ける。
// 呼び出しを重ねすぎて落ちないようにし、行の前に付ける印の長さも抑える。
const MAX_DEPTH = 32;

// 描いた式と図の代わりに出す文。元の書き方には、描くと見えない文を書けるので、写さない。
const MATH_MARKER = "(math not included)";
const DIAGRAM_MARKER = "(diagram not included)";

function markerOf(tag: string, classes: readonly string[]): string | undefined {
  if (tag === "math-renderer") return MATH_MARKER;
  return classes.includes("js-render-needs-enrichment")
    ? DIAGRAM_MARKER
    : undefined;
}

function isDropped(element: Element): boolean {
  return (
    DROPPED_TAGS.has(element.tag) ||
    DROPPED_CLASSES.some((name) => element.classes.includes(name)) ||
    (element.tag === "a" &&
      (element.classes.includes("anchor") ||
        element.attributes.has("data-footnote-backref")))
  );
}

// HTML を、読む要素と文だけの木にする。コメントは拾わない。
function parse(html: string): Element {
  const element = (
    tag: string,
    classes: readonly string[],
    attributes: ReadonlyMap<string, string>,
  ): Element => ({
    tag,
    classes,
    attributes,
    children: [],
    holdsBlock: false,
  });
  const root = element("div", [], new Map());
  // 開いている要素。末尾が `top` である。
  const open: Element[] = [root];
  let top = root;
  // 捨てる要素の中にいる間は、何も拾わない。
  let skipping = false;
  const append = (node: Element) => {
    top.children.push(node);
    if (!BLOCK_TAGS.has(node.tag)) return;
    for (const ancestor of open) ancestor.holdsBlock = true;
  };
  new HTMLRewriter()
    .on("*", {
      element(source) {
        if (skipping) return;
        const attributes = new Map<string, string>();
        for (const name of READ_ATTRIBUTES) {
          const value = source.getAttribute(name);
          if (value !== null) attributes.set(name, decodeReferences(value));
        }
        const classes = (source.getAttribute("class") ?? "").split(/\s+/);
        const node = element(source.tagName, classes, attributes);
        const marker = markerOf(node.tag, classes);
        if (marker !== undefined) {
          const block = node.tag === "section";
          const holder = element(block ? "p" : "span", [], new Map());
          holder.children.push(marker);
          append(holder);
        }
        if (marker !== undefined || isDropped(node)) {
          if (!source.canHaveContent) return;
          skipping = true;
          source.onEndTag(() => {
            skipping = false;
          });
          return;
        }
        // 深さの上限を超えた要素は、入れ子にしない。まとまりの要素は、前と後ろを改行にして、語がつながらないようにする。
        if (open.length > MAX_DEPTH) {
          if (!source.canHaveContent) append(node);
          else if (BLOCK_TAGS.has(node.tag)) {
            const lineBreak = () => {
              append(element("br", [], new Map()));
            };
            lineBreak();
            source.onEndTag(lineBreak);
          }
          return;
        }
        append(node);
        if (!source.canHaveContent) return;
        const parent = top;
        const depth = open.length;
        open.push(node);
        top = node;
        // 閉じタグのない子は、通知が来ないことがある。開いた時点まで戻す。
        source.onEndTag(() => {
          open.length = depth;
          top = parent;
        });
      },
    })
    .onDocument({
      text(chunk) {
        if (skipping || chunk.text === "") return;
        const { children } = top;
        const last = children.at(-1);
        // 1つの文が、いくつにも分けて届く。文字参照が分かれないように、つなげる。
        if (typeof last === "string") {
          children[children.length - 1] = last + chunk.text;
        } else {
          children.push(chunk.text);
        }
      },
    })
    .transform(html);
  return root;
}

// GitHub の HTML が使う名前つきの文字参照。ほかの文字は、そのままの文字で届く。
const NAMED_REFERENCES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", "\u00A0"],
]);

const REFERENCE = /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-z]+);/g;

const LAST_CODE_POINT = 0x10ffff;

function characterOf(codePoint: number): string {
  return codePoint > LAST_CODE_POINT
    ? "\uFFFD"
    : String.fromCodePoint(codePoint);
}

function decodeReferences(text: string): string {
  return text.replace(REFERENCE, (whole, body: string) => {
    if (!body.startsWith("#")) return NAMED_REFERENCES.get(body) ?? whole;
    // `#x` で始まるものは16進、ほかは10進である。`Number` は、`0x` を付けると16進に読む。
    return characterOf(Number(body.replace(/^#[xX]/, "0x").replace("#", "")));
  });
}

// ブラウザが空白1つにまとめる、ASCII の空白の並び。
const SPACES = /[ \t\n\r\f]+/g;

function visibleText(raw: string): string {
  return stripInvisibleCharacters(raw).replace(SPACES, " ");
}

// 段落の中の文を、Markdown と HTML に読まれないように逃がす。
function escapeText(text: string, place: Place): string {
  const escaped = text
    // 後ろが記号か文の終わりの `\` は、次の字を逃がすか、改行になる。
    .replace(/\\(?=[!-/:-@[-`{-~]|$)/g, "\\\\")

    // `<!` と `<?` は、`<` の後ろを逃がす。整え直し(`stripHiddenHtml`)が、この2字の並びで探すため。
    .replace(/<(?=[!?])/g, "<\\")
    // タグと、`<住所@...>` のメールの自動リンクは、`<` と `>` が描かれない。
    .replace(/<(?=[A-Za-z/]|[^\s<>]*@)/g, "\\<")
    .replace(/&(?=#[0-9]+;|#[xX][0-9a-fA-F]+;|[A-Za-z][0-9A-Za-z]*;)/g, "\\&")
    .replace(/[`[~]/g, "\\$&")
    // 両側が空白の `*` と `_` は、強調にならない。語の中の `_` も、ならない。
    .replace(/(?<! )\*|\*(?! )/g, "\\*")
    .replace(
      /(?<![\p{L}\p{N} ])_|_(?![\p{L}\p{N} ])|(?<= )_(?! )|(?<! )_(?= )/gu,
      "\\_",
    );
  const inCell = place.cell ? escaped.replaceAll("|", "\\|") : escaped;
  if (place.linked) return inCell.replaceAll("]", "\\]");
  // リンクの外の住所は、GitHub がリンクにしなかった文である。描き直すと自動リンクになり、
  // 後ろの `\` や記号まで住所に読むので、自動リンクにならない形にする。
  return inCell
    .replace(/(?<=https?):(?=\/\/)/gi, "\\:")
    .replace(/(?<=www)\./gi, "\\.");
}

// 行の頭で、見出し、引用、一覧、区切り線、表の区切りになる書き方を逃がす。
function escapeLineStart(line: string): string {
  // `*` と `_` は、前の空白を削ると、行の頭の書き方になる。
  if (
    /^(?:>|#{1,6}(?: |$)|[-+*](?: |$))/.test(line) ||
    /^[-=_*](?: ?[-=_*])*$/.test(line) ||
    (/^[|:-][|: -]*$/.test(line) && line.includes("-"))
  ) {
    return `\\${line}`;
  }
  return line.replace(/^(\d{1,9})([.)])(?= |$)/, "$1\\$2");
}

// 住所の終わりに読まれない後ろ。空白か、空白か段落の終わりの前の句読点である。
// 句読点の後に要素が続くときは、句読点も住所に読まれうる。
function endsAddress(
  next: Segment | undefined,
  after: Segment | undefined,
): boolean {
  if (next === undefined || next.kind === "break") return true;
  if (next.kind === "markup") return false;
  const rest = next.value.replace(/^[.,:;!?)]+/, "");
  if (rest !== "") return /^[ \t\n\r\f]/.test(rest);
  return after === undefined || after.kind === "break";
}

// 段落の中身を、行の並びにする。隣り合う文は、つないでから逃がす。要素をまたぐ書き方も逃がすため。
function assemble(segments: readonly Segment[], place: Place): string {
  const lines: string[] = [];
  let line = "";
  let text = "";
  let startsWithText = false;
  let previousMarkup = "";
  const flushText = (next: string) => {
    let visible = visibleText(text);
    text = "";
    if (visible === "") return;
    previousMarkup = "";
    startsWithText ||= line.trim() === "" && visible.trim() !== "";
    visible = escapeText(visible, place);
    // `!` の後ろに `[` が続くと、リンクが画像になる。
    // `<!` の `!` のように、すでに逃がしたものは、重ねない。
    if (next.startsWith("[")) {
      visible = visible.replace(/(?<!\\)((?:\\\\)*)!$/, "$1\\!");
    }
    // `<` の後ろに、空白を挟まず印が続くと、印の字まで含めて、メールの自動リンクに読まれうる。
    // 後ろに `\` があれば、自動リンクにはならない。
    if (next !== "") {
      visible = visible.replace(/(?<!\\)((?:\\\\)*)<(?=[^\s<>\\]*$)/, "$1\\<");
    }
    line += visible;
  };
  const endLine = () => {
    // 後ろの空白を削ると、行の末尾に残る `\` が、改行や、リンクの閉じ括弧を逃がす印に読まれる。
    const trimmed = line
      .replace(/^ +| +$/g, "")
      .replace(/(?<!\\)((?:\\\\)*)\\$/, "$1\\\\");
    lines.push(startsWithText ? escapeLineStart(trimmed) : trimmed);
    line = "";
    startsWithText = false;
    previousMarkup = "";
  };
  for (const [index, segment] of segments.entries()) {
    if (segment.kind === "text") {
      text += segment.value;
      continue;
    }
    if (segment.kind === "break") {
      flushText("");
      endLine();
      continue;
    }
    const value =
      segment.closed === undefined ||
      endsAddress(segments[index + 1], segments[index + 2])
        ? segment.value
        : segment.closed;
    flushText(value);
    // 続けて書くと、2つのコードの `` ` `` がつながり、1つのコードに読まれる。
    if (previousMarkup.endsWith("`") && value.startsWith("`")) line += " ";
    line += value;
    previousMarkup = value;
  }
  flushText("");
  endLine();
  return lines.join("\n").replace(/^\n+|\n+$/g, "");
}

// 1行に収める場所(見出し、リンクの文)の文にする。
function assembleLine(segments: readonly Segment[], place: Place): string {
  return assemble(segments, place).replace(/\n+/g, " ");
}

// 要素の下の文を、書かれたままつなげる。`br` は改行、画像は代わりの印にする。コードに使う。
function textOf(element: Element): string {
  return element.children
    .map((child) => {
      if (typeof child === "string") return decodeReferences(child);
      if (child.tag === "br") return "\n";
      return child.tag === "img" ? imageMarker(child) : textOf(child);
    })
    .join("");
}

// リンクと画像の住所を、Markdown の構文を崩さない形にする。
function encodeAddress(address: string): string {
  return address
    .replace(/[\s()<>[\]`\\|]/g, (character) =>
      encodeURIComponent(character).replace("(", "%28").replace(")", "%29"),
    )
    .replace(/&(?=#?[0-9A-Za-z]+;)/g, "\\&");
}

// 期限のある鍵を持つ問い合わせの部分。GitHub が、非公開の画像の住所に付ける。
const TOKEN_QUERY = /(?:^|&)(?:jwt|token|x-amz-[a-z-]+)=/i;

function imageMarker(image: Element): string {
  const address =
    image.attributes.get("data-canonical-src") ?? image.attributes.get("src");
  if (address === undefined || !/^https?:\/\//i.test(address)) return "(image)";
  const query = address.indexOf("?");
  const secret = query !== -1 && TOKEN_QUERY.test(address.slice(query + 1));
  const shown = secret ? address.slice(0, query) : address;
  return `(image: ${encodeAddress(shown).replace(/[*~]/g, (mark) => (mark === "*" ? "%2A" : "%7E"))})`;
}

function inlineCode(element: Element, place: Place): readonly Segment[] {
  const content = visibleText(textOf(element));
  // 表のセルで `\` の直後の `|` は、コードの書き方では区切りに読まれ、後ろのセルが描かれなくなる。文として書く。
  if (content.trim() === "" || (place.cell && content.includes("\\|"))) {
    return [{ kind: "text", value: content }];
  }
  const longest = Math.max(
    0,
    ...(content.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  const padded =
    content.startsWith("`") ||
    content.endsWith("`") ||
    (content.startsWith(" ") && content.endsWith(" "))
      ? ` ${content} `
      : content;
  const code = `${fence}${padded}${fence}`;
  return [
    {
      kind: "markup",
      value: place.cell ? code.replaceAll("|", "\\|") : code,
    },
  ];
}

// 文字そのものが住所のリンクは、住所だけを書く。自動リンクとして読めるように、逃がさない。
const BARE_ADDRESS = /^[^\s<>[\]`\\|]+$/;

function showsAddress(text: string, address: string): boolean {
  return (
    text === address ||
    text === address.replace(/^(?:https?:\/\/|mailto:)/i, "")
  );
}

// 画像を包むだけの、GitHub が足したリンクか。
function wrapsImageOf(link: Element, address: string): boolean {
  const [only, ...others] = link.children;
  return (
    others.length === 0 &&
    typeof only === "object" &&
    only.tag === "img" &&
    only.attributes.get("src") === address
  );
}

function linkSegments(link: Element, place: Place): readonly Segment[] {
  const inner = inlineChildren(link, place);
  const labelPlace = { ...place, linked: true };
  const address = link.attributes.get("href") ?? "";
  const mention =
    link.classes.includes("user-mention") ||
    link.classes.includes("team-mention");
  if (link.attributes.has("data-footnote-ref")) {
    // 脚注の番号は、`[` を逃がして書く。定義やリンクに読まれないようにするため。
    return [{ kind: "text", value: `[${textOf(link)}]` }];
  }
  if (mention || !/^(?:https?:|mailto:)/i.test(address)) return inner;
  if (wrapsImageOf(link, address)) return inner;
  // 先頭の `^` は、脚注の参照に読まれる。
  const label = assembleLine(
    inlineChildren(link, labelPlace),
    labelPlace,
  ).replace(/^\^/, "\\^");
  if (label === "") return [];
  const full = `[${label}](${encodeAddress(address)})`;
  const text = visibleText(textOf(link)).trim();
  if (!showsAddress(text, address) || !BARE_ADDRESS.test(text)) {
    return [{ kind: "markup", value: full }];
  }
  // `<住所>` の書き方は、`http:` などを持つ住所だけが読まれる。持たない住所は、リンクの書き方にする。
  const closed = text === address ? `<${text}>` : full;
  return [{ kind: "markup", value: text, closed }];
}

function inlineChildren(element: Element, place: Place): readonly Segment[] {
  return element.children.flatMap((child) => inlineOf(child, place));
}

// 要素を、1つの段落の中身にする。まとまりの要素(表のセルと見出しの中)は、空白で区切って続ける。
function inlineOf(node: Node, place: Place): readonly Segment[] {
  if (typeof node === "string") {
    return [{ kind: "text", value: decodeReferences(node) }];
  }
  if (node.tag === "br") return [{ kind: "break" }];
  if (node.tag === "img") {
    return [{ kind: "markup", value: imageMarker(node) }];
  }
  if (node.tag === "input") {
    // GitHub が描く入力の部品は、チェックリストの印だけである。
    if (!node.classes.includes("task-list-item-checkbox")) return [];
    const box = node.attributes.has("checked") ? "[x]" : "[ ]";
    return [
      { kind: "markup", value: box },
      { kind: "text", value: " " },
    ];
  }
  if (node.tag === "code") return inlineCode(node, place);
  if (node.tag === "pre") return inlineCode(node, place);
  if (node.tag === "a") return linkSegments(node, place);
  if (
    !place.struck &&
    (node.tag === "del" || node.tag === "s" || node.tag === "strike")
  ) {
    const inner = inlineChildren(node, { ...place, struck: true });
    if (visibleText(textOf(node)).trim() === "") return inner;
    const mark: Segment = { kind: "markup", value: "~~" };
    return [mark, ...inner, mark];
  }
  const inner = inlineChildren(node, place);
  if (!BLOCK_TAGS.has(node.tag)) return inner;
  const space: Segment = { kind: "text", value: " " };
  return [space, ...inner, space];
}

function plain(text: string): readonly Block[] {
  return text === "" ? [] : [{ text, interrupts: false }];
}

// 言語は、GitHub が色分けに付ける class からだけ読む。短くて安全な形の名前だけを写す。
const SOURCE_CLASS = /^highlight-source-([a-z0-9+#-]{1,20})$/;

function languageOf(element: Element): string | undefined {
  for (const name of element.classes) {
    const language = SOURCE_CLASS.exec(name)?.[1];
    if (language !== undefined) return language;
  }
  return undefined;
}

function codeBlock(pre: Element, language: string): readonly Block[] {
  const [first] = pre.children;
  // `<pre>` の直後の改行1つは、ブラウザが読み捨てる。
  const dropped = typeof first === "string" && first.startsWith("\n") ? 1 : 0;
  const content = stripInvisibleCharacters(textOf(pre).slice(dropped)).replace(
    /\n$/,
    "",
  );
  if (content.trim() === "") return [];
  const longest = Math.max(
    2,
    ...(content.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  return plain(`${fence}${language}\n${content}\n${fence}`);
}

function heading(element: Element, level: number): readonly Block[] {
  const line = assembleLine(inlineChildren(element, PROSE), PROSE)
    // 行の末尾の `#` は、見出しの閉じの印に読まれて、消える。
    .replace(/(^| )(#+)$/, "$1\\$2");
  return plain(line === "" ? "" : `${"#".repeat(level)} ${line}`);
}

function joined(blocks: readonly Block[]): string {
  return blocks.map((block) => block.text).join("\n\n");
}

function quote(element: Element, language: string): readonly Block[] {
  const inner = joined(blocksOf(element.children, language));
  if (inner === "") return [];
  return plain(
    inner
      .split("\n")
      .map((line) => (line === "" ? ">" : `> ${line}`))
      .join("\n"),
  );
}

// 一覧の項目1つを、印と、印の幅だけ下げた続きの行にする。
function listItem(marker: string, blocks: readonly Block[]): string {
  const body = blocks
    .map((block, index) => {
      if (index === 0) return block.text;
      return `${block.interrupts ? "\n" : "\n\n"}${block.text}`;
    })
    .join("");
  const indent = " ".repeat(marker.length);
  return body
    .split("\n")
    .map((line, index) => {
      if (index === 0) return `${marker}${line}`;
      return line === "" ? "" : `${indent}${line}`;
    })
    .join("\n");
}

function list(element: Element, language: string): readonly Block[] {
  const ordered = element.tag === "ol";
  const start = element.attributes.get("start") ?? "";
  const first = /^\d{1,9}$/.test(start) ? Number(start) : 1;
  let number = first;
  const items: string[] = [];
  const stray: Node[] = [];
  for (const child of element.children) {
    if (typeof child === "string" || child.tag !== "li") {
      stray.push(child);
      continue;
    }
    const marker = ordered ? `${number}. ` : "- ";
    number += 1;
    const blocks = blocksOf(child.children, language);
    if (blocks.length > 0) items.push(listItem(marker, blocks));
  }
  return [
    ...(items.length === 0
      ? []
      : [{ text: items.join("\n"), interrupts: !ordered || first === 1 }]),
    ...blocksOf(stray, language),
  ];
}

function table(element: Element, language: string): readonly Block[] {
  const rows: string[][] = [];
  const outside: Node[] = [];
  const collect = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (typeof node !== "string" && node.tag === "tr") {
        const cells: string[] = [];
        for (const cell of node.children) {
          // セルの外の文は、ブラウザが表の前に出して描く。
          if (typeof cell === "string") outside.push(cell);
          else cells.push(assembleLine(inlineChildren(cell, CELL), CELL));
        }
        if (cells.length > 0) rows.push(cells);
      } else if (
        typeof node !== "string" &&
        ["thead", "tbody", "tfoot"].includes(node.tag)
      ) {
        collect(node.children);
      } else {
        outside.push(node);
      }
    }
  };
  collect(element.children);
  const before = blocksOf(outside, language);
  const [header, ...body] = rows;
  if (header === undefined) return before;
  // 見出しの行より列の多い行は、超えたセルが描かれない。見出しの行を、一番長い行の列の数にする。
  // ほかの行は、足さない。短い行は、空のセルとして描かれる。
  const columns = rows.reduce((most, row) => Math.max(most, row.length), 0);
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [
    ...before,
    ...plain(
      [
        line([...header, ...Array(columns - header.length).fill("")]),
        line(Array(columns).fill("---")),
        ...body.map(line),
      ].join("\n"),
    ),
  ];
}

function blockOf(element: Element, language: string): readonly Block[] {
  const level = /^h([1-6])$/.exec(element.tag)?.[1];
  if (level !== undefined) return heading(element, Number(level));
  switch (element.tag) {
    case "pre":
      return codeBlock(element, language);
    case "blockquote":
      return quote(element, language);
    case "ul":
    case "ol":
      return list(element, language);
    case "table":
      return table(element, language);
    default:
      return blocksOf(element.children, languageOf(element) ?? language);
  }
}

// 節の並びを、まとまりにする。まとまりの間の文と段落の中の要素は、1つの段落にする。
function blocksOf(nodes: readonly Node[], language: string): readonly Block[] {
  const blocks: Block[] = [];
  let paragraph: Segment[] = [];
  const flush = () => {
    blocks.push(...plain(assemble(paragraph, PROSE)));
    paragraph = [];
  };
  for (const node of nodes) {
    if (typeof node !== "string" && BLOCK_TAGS.has(node.tag)) {
      flush();
      blocks.push(...blockOf(node, language));
    } else if (typeof node !== "string" && node.holdsBlock) {
      flush();
      blocks.push(...blocksOf(node.children, language));
    } else {
      paragraph.push(...inlineOf(node, PROSE));
    }
  }
  flush();
  return blocks;
}

/**
 * GitHub が描いた本文の HTML を、描いて見える文だけの Markdown にする。
 *
 * 出すのは、見出し、段落、改行、番号とチェックを持つ一覧、引用、コードの囲み、文の中のコード、打ち消し線、表、
 * `http:` と `https:` と `mailto:` のリンク、画像の代わりの印、`details` の題と中身である。
 * ほかの要素は、中の文だけを出す。属性は、リンクと画像の住所、一覧の始まりの番号、チェック、コードの言語のほかは出さない。
 * 動画、音声、`svg`、読み上げ専用の文、GitHub が足した操作の部品は、中身ごと捨てる。
 * 描いた式と図は、元の書き方を写さず、代わりの文を出す。
 * 文のうち、Markdown や HTML に読める書き方は逃がす。見えていた文が、描き直したときに消えないようにするため。
 * 見えない文字は除く。時間は、入力の長さに比例する。
 *
 * @param html GraphQL の `bodyHTML`。
 * @returns Markdown。見える文がなければ、空の文字列。
 */
export function markdownOfRenderedHtml(html: string): string {
  return stripInvisibleCharacters(joined(blocksOf(parse(html).children, "")));
}
