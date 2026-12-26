import type { RenderedImage } from "@/server/application/read-issue-images";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

// GitHub が描いた HTML(GraphQL の `bodyHTML`)を、見える文だけの、簡単な Markdown にする。
// 許すものを並べる作りにする。文の節と、決まった要素の構造だけを出し、ほかの要素は中の文だけを出す。
// 属性は、下で読むもののほかは、すべて捨てる。
//
// 中身を捨てる決まりは、Issue の書き手が HTML に書けるもので、描いて見える文を消せないようにする。
// GitHub は、書き手の class を外すが、`data-footnote-backref` などの属性と、画像の大きさは残す。
//
// 文は、Markdown や HTML に読める書き方を逃がして出す。画面で描いたときと、後で整え直したときに、
// 見えていた文が、見えない構文に変わらないようにするため。

/** 描いた HTML の要素。読む属性だけを持つ。 */
type Element = {
  readonly tag: string;
  readonly classes: readonly string[];
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: Node[];
  /** 片方の配色でだけ見えるリンクの中の画像か。 */
  readonly oneScheme: boolean;
  /** 子孫に、段落などのまとまりがあるか。 */
  holdsBlock: boolean;
};

/** 要素か、文。文は、文字参照を読む前の、HTML に書かれたままの値。 */
type Node = Element | string;

/** 1つの段落の中身の並び。`text` は逃がす前の見える文、`markup` は書き上がった Markdown。 */
type Segment =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "markup"; readonly value: string }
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
  "srcset",
  "data-canonical-src",
  "start",
  "checked",
  "width",
  "height",
  "data-footnote-ref",
  "data-footnote-backref",
];

// 打ち消し線の要素。
const STRUCK_TAGS: ReadonlySet<string> = new Set(["del", "s", "strike"]);

// 打ち消し線が、段落や一覧をまたぐときの、前と後ろに出す文。取り下げた指示が、生きた指示に読まれないようにする。
const STRUCK_START = "(struck through)";
const STRUCK_END = "(end of struck through)";

// 構造を保つ入れ子の深さの上限。超えた要素は、改行だけにして、中の文を外側に続ける。
// 呼び出しを重ねすぎて落ちないようにし、行の前に付ける印の長さも抑える。
const MAX_DEPTH = 32;

// 描いた式と図の代わりに出す文。元の書き方には、描くと見えない文を書けるので、写さない。
const MATH_MARKER = "(math not included)";
const DIAGRAM_MARKER = "(diagram not included)";
// 片方の配色でだけ見えるリンクの代わりに出す文。ラベルを付けた人が、中身を見ていないことがあるので、写さない。
const SCHEME_MARKER = "(content for one color scheme not included)";

// GitHub の CSS が、もう片方の配色で隠す `href` の末尾の印。
const SCHEME_MARK = /#gh-(?:dark|light)-mode-only$/;

function markerOf(node: Element): string | undefined {
  const { tag, classes, attributes } = node;
  if (tag === "math-renderer") return MATH_MARKER;
  // GitHub が見出しに付ける戻りのリンクは、見出しの文によっては印と同じ住所になる。中身がないので、代わりの文も出さない。
  if (SCHEME_MARK.test(attributes.get("href") ?? "") && !isDropped(node)) {
    return SCHEME_MARKER;
  }
  return classes.includes("js-render-needs-enrichment")
    ? DIAGRAM_MARKER
    : undefined;
}

function isDropped(element: Element): boolean {
  return (
    DROPPED_TAGS.has(element.tag) ||
    DROPPED_CLASSES.some((name) => element.classes.includes(name)) ||
    (element.tag === "a" && element.classes.includes("anchor"))
  );
}

function element(
  tag: string,
  classes: readonly string[],
  attributes: ReadonlyMap<string, string>,
  oneScheme = false,
): Element {
  return {
    tag,
    classes,
    attributes,
    oneScheme,
    children: [],
    holdsBlock: false,
  };
}

// 届いた要素から、読む属性と class だけを写す。
function nodeOf(
  source: HTMLRewriterTypes.Element,
  oneScheme: boolean,
): Element {
  const attributes = new Map<string, string>();
  for (const name of READ_ATTRIBUTES) {
    const value = source.getAttribute(name);
    if (value !== null) attributes.set(name, decodeReferences(value));
  }
  const classes = (source.getAttribute("class") ?? "").split(/\s+/);
  return element(source.tagName, classes, attributes, oneScheme);
}

// HTML を、読む要素と文だけの木にする。コメントは拾わない。
function parse(html: string): Element {
  const root = element("div", [], new Map());
  // 開いている要素。末尾が `top` である。
  const open: Element[] = [root];
  let top = root;
  // 今、何を拾うか。捨てる要素の中にいる間は、何も拾わない。
  // 片方の配色でだけ見えるリンクの中にいる間は、画像だけを拾う。取り込めない画像として数えるため。
  let taking: "all" | "images" | "nothing" = "all";
  const append = (node: Element) => {
    top.children.push(node);
    if (!BLOCK_TAGS.has(node.tag)) return;
    for (const ancestor of open) ancestor.holdsBlock = true;
  };
  new HTMLRewriter()
    .on("*", {
      element(source) {
        if (taking === "nothing") return;
        const node = nodeOf(source, taking === "images");
        if (taking === "images") {
          if (node.tag === "img") append(node);
          return;
        }
        const marker = markerOf(node);
        if (marker !== undefined) {
          const block = node.tag === "section";
          const holder = element(block ? "p" : "span", [], new Map());
          holder.children.push(marker);
          append(holder);
        }
        if (marker !== undefined || isDropped(node)) {
          if (!source.canHaveContent) return;
          taking = marker === SCHEME_MARKER ? "images" : "nothing";
          source.onEndTag(() => {
            taking = "all";
          });
          return;
        }
        // 深さの上限を超えた要素は、入れ子にしない。まとまりの要素は、前と後ろを改行にして、語がつながらないようにする。
        if (open.length > MAX_DEPTH) {
          const around = (before: () => void, after: () => void) => {
            before();
            source.onEndTag(after);
          };
          if (!source.canHaveContent) append(node);
          else if (BLOCK_TAGS.has(node.tag)) {
            const lineBreak = () => {
              append(element("br", [], new Map()));
            };
            around(lineBreak, lineBreak);
          } else if (STRUCK_TAGS.has(node.tag)) {
            around(
              () => {
                top.children.push(` ${STRUCK_START} `);
              },
              () => {
                top.children.push(` ${STRUCK_END} `);
              },
            );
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
        if (taking !== "all" || chunk.text === "") return;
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
  for (const segment of segments) {
    if (segment.kind === "text") {
      text += segment.value;
      continue;
    }
    if (segment.kind === "break") {
      flushText("");
      endLine();
      continue;
    }
    flushText(segment.value);
    // 続けて書くと、2つのコードの `` ` `` がつながり、1つのコードに読まれる。
    if (previousMarkup.endsWith("`") && segment.value.startsWith("`")) {
      line += " ";
    }
    line += segment.value;
    previousMarkup = segment.value;
  }
  flushText("");
  endLine();
  return lines.join("\n").replace(/^\n+|\n+$/g, "");
}

// 1行に収める場所(見出し、リンクの文)の文にする。
function assembleLine(segments: readonly Segment[], place: Place): string {
  return assemble(segments, place).replace(/\n+/g, " ");
}

// 要素の下の文を、書かれたままつなげる。`br` は改行、画像は代わりの印にする。
// 打ち消し線と、上付きと下付きは、意味が変わらないように印を付ける。コードと、文の確かめに使う。
function textOf(element: Element): string {
  return element.children
    .map((child) => {
      if (typeof child === "string") return decodeReferences(child);
      if (child.tag === "br") return "\n";
      if (child.tag === "img") return imageMarker(child);
      const inner = textOf(child);
      if (STRUCK_TAGS.has(child.tag)) {
        return inner.trim() === "" ? inner : `~~${inner}~~`;
      }
      return `${raisedMarkOf(child)}${inner}`;
    })
    .join("");
}

// GitHub が脚注の参照に付ける、番号だけのリンクか。属性は書き手も書けるので、文が番号のものに限る。
function isFootnoteRef(node: Node): boolean {
  return (
    typeof node !== "string" &&
    node.attributes.has("data-footnote-ref") &&
    /^\d+$/.test(textOf(node).trim())
  );
}

// GitHub が脚注の定義に足す、戻りのリンクか。文が戻りの印のものに限る。
// 属性は書き手も書けるので、ほかの文を持つリンクは、ふつうのリンクとして出す。
function isBackLink(link: Element): boolean {
  return (
    link.attributes.has("data-footnote-backref") &&
    /^↩(?:\^?\d+)?$/.test(visibleText(textOf(link)).trim())
  );
}

// 上付きと下付きの文の前に付ける印。続けて書くと、10の6乗が106になるように、意味が変わる。
// 脚注の番号は、`[番号]` の形で出すので、付けない。
function raisedMarkOf(element: Element): string {
  if (element.tag !== "sup" && element.tag !== "sub") return "";
  if (element.children.some(isFootnoteRef)) return "";
  if (visibleText(textOf(element)).trim() === "") return "";
  return element.tag === "sup" ? "^" : "_";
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

function withoutToken(address: string): string {
  const query = address.indexOf("?");
  const secret = query !== -1 && TOKEN_QUERY.test(address.slice(query + 1));
  return secret ? address.slice(0, query) : address;
}

// 大きさが0の画像は、描いても見えない。
function isUnseenImage(image: Element): boolean {
  return ["width", "height"].some(
    (name) => Number.parseFloat(image.attributes.get(name) ?? "") === 0,
  );
}

// 画像の代わりの印。見えない画像は、住所も出さない。
function imageMarker(image: Element): string {
  if (image.oneScheme || isUnseenImage(image)) return "";
  const address =
    image.attributes.get("data-canonical-src") ?? image.attributes.get("src");
  if (address === undefined || !/^https?:\/\//i.test(address)) return "(image)";
  return `(image: ${encodeAddress(withoutToken(address)).replace(/[*~]/g, (mark) => (mark === "*" ? "%2A" : "%7E"))})`;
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

// 文字そのものが住所のリンクは、`<住所>` と書く。住所の終わりが分かり、続く字が住所に読まれないようにする。
const BARE_ADDRESS = /^[^\s<>[\]`\\|]+$/;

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
  if (isBackLink(link)) return [];
  if (isFootnoteRef(link)) {
    // 脚注の番号は、`[` を逃がして書く。定義やリンクに読まれないようにするため。
    return [{ kind: "text", value: `[${textOf(link).trim()}]` }];
  }
  // 中の変換は、1回だけにする。2回にすると、リンクが入れ子のとき、深さの2の累乗の回数になる。
  const inner = inlineChildren(link, place);
  const address = link.attributes.get("href") ?? "";
  const mention =
    link.classes.includes("user-mention") ||
    link.classes.includes("team-mention");
  if (mention || !/^(?:https?:|mailto:)/i.test(address)) return inner;
  if (wrapsImageOf(link, address)) return inner;
  // 先頭の `^` は、脚注の参照に読まれる。
  const label = assembleLine(inner, { ...place, linked: true }).replace(
    /^\^/,
    "\\^",
  );
  // 文が空白だけのリンクは、画面で住所を確かめられないので、住所を出さない。
  if (label.trim() === "") return inner;
  const text = visibleText(textOf(link)).trim();
  const written =
    text === address && BARE_ADDRESS.test(text)
      ? `<${text}>`
      : `[${label}](${encodeAddress(address)})`;
  return [{ kind: "markup", value: written }];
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
    const marker = imageMarker(node);
    return marker === "" ? [] : [{ kind: "markup", value: marker }];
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
  if (!place.struck && STRUCK_TAGS.has(node.tag)) {
    const inner = inlineChildren(node, { ...place, struck: true });
    if (visibleText(textOf(node)).trim() === "") return inner;
    const mark: Segment = { kind: "markup", value: "~~" };
    return [mark, ...inner, mark];
  }
  const inner = inlineChildren(node, place);
  const raised = raisedMarkOf(node);
  if (raised !== "") return [{ kind: "text", value: raised }, ...inner];
  if (!BLOCK_TAGS.has(node.tag)) return inner;
  const space: Segment = { kind: "text", value: " " };
  return [space, ...inner, space];
}

// 空白だけの文(`&nbsp;` で空けた段落など)は、まとまりにしない。
function plain(text: string): readonly Block[] {
  return text.trim() === "" ? [] : [{ text, interrupts: false }];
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
  return fenced(content, language);
}

function fenced(content: string, language: string): readonly Block[] {
  if (content.trim() === "") return [];
  const longest = Math.max(
    2,
    ...(content.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  return plain(`${fence}${language}\n${content}\n${fence}`);
}

// GitHub が、コードの行を指す URL の代わりに埋め込む表。行の番号のセルは空で、コードのセルは、前後に空白を1つずつ持つ。
// 表にすると字下げが消えるので、コードの囲みにする。
function quotedLines(table: Element): readonly Block[] {
  const lines: string[] = [];
  const collect = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (typeof node === "string") {
        if (node.trim() !== "") lines.push(decodeReferences(node));
      } else if (node.tag === "tr") {
        lines.push(
          node.children
            .filter((cell) => typeof cell !== "string")
            .map((cell) => textOf(cell).replace(/^ | $/g, ""))
            .join(""),
        );
      } else {
        collect(node.children);
      }
    }
  };
  collect(table.children);
  return fenced(stripInvisibleCharacters(lines.join("\n")), "");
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

// 打ち消し線の中のまとまりを、前と後ろの文で挟む。
function struck(blocks: readonly Block[]): readonly Block[] {
  if (blocks.length === 0) return blocks;
  return [...plain(STRUCK_START), ...blocks, ...plain(STRUCK_END)];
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
  const add = (item: Element, withdrawn: boolean) => {
    const marker = ordered ? `${number}. ` : "- ";
    number += 1;
    const inner = blocksOf(item.children, language);
    const blocks = withdrawn ? struck(inner) : inner;
    if (blocks.length > 0) items.push(listItem(marker, blocks));
  };
  // 型の絞り込みは、項目の型にする。`Element` にすると、項目でない側から、要素が消える。
  const isItem = (node: Node): node is Element & { readonly tag: "li" } =>
    typeof node !== "string" && node.tag === "li";
  for (const child of element.children) {
    if (isItem(child)) {
      add(child, false);
    } else if (
      typeof child !== "string" &&
      STRUCK_TAGS.has(child.tag) &&
      child.children.some(isItem)
    ) {
      // GitHub は、`<ul><del><li>` を、そのままの入れ子で返す。項目の順と番号を保って、打ち消しを示す。
      for (const item of child.children.filter(isItem)) add(item, true);
      stray.push({
        ...child,
        children: child.children.filter((node) => !isItem(node)),
      });
    } else {
      stray.push(child);
    }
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
      return element.classes.includes("js-file-line-container")
        ? quotedLines(element)
        : table(element, language);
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
      const inner = blocksOf(node.children, language);
      blocks.push(...(STRUCK_TAGS.has(node.tag) ? struck(inner) : inner));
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
 * コードの行を引用した表は、コードの囲みにする。上付きと下付きの文の前には、`^` と `_` を付ける。
 * まとまりをまたぐ打ち消し線は、前と後ろの文で示す。
 * ほかの要素は、中の文だけを出す。属性は、リンクと画像の住所、一覧の始まりの番号、チェック、コードの言語のほかは出さない。
 * 動画、音声、`svg`、読み上げ専用の文、GitHub が足した操作の部品は、中身ごと捨てる。
 * 大きさが0の画像と、文が空白だけのリンクの住所は、出さない。
 * 描いた式と図と、片方の配色でだけ見えるリンクは、中身を写さず、代わりの文を出す。
 * 文のうち、Markdown や HTML に読める書き方は逃がす。見えていた文が、描き直したときに消えないようにするため。
 * 見えない文字は除く。時間は、入力の長さと、入れ子の深さ(上限は32)の積に比例する。
 *
 * @param html GraphQL の `bodyHTML`。
 * @returns Markdown。見える文がなければ、空の文字列。
 */
export function markdownOfRenderedHtml(html: string): string {
  return stripInvisibleCharacters(joined(blocksOf(parse(html).children, "")));
}

/**
 * GitHub が描いた本文の HTML から、見える画像の住所を、出る順に取り出す。
 *
 * 見えるかの決まりは、`markdownOfRenderedHtml` が画像の印を出す決まりと同じである。
 * 片方の配色でだけ見えるリンクの中の画像だけは、印を出さないが、替わりうる画像として含める。
 * 鍵と `#` の後ろを除いて同じ住所は、1枚にまとめる。GitHub が描いた絵文字の画像は、添付でも、書き手が載せた画像でもないので、含めない。
 *
 * @param html GraphQL の `bodyHTML`。
 * @returns 画像を描くときに読む住所(`src`)と、別の画像に替わりうるか。住所は、期限のある鍵も付いたままなので、保存せず、ログにも書かない。
 */
export function imageAddressesOfRenderedHtml(
  html: string,
): readonly RenderedImage[] {
  const images = new Map<string, RenderedImage>();
  const add = (image: Element, besideSource: boolean) => {
    const address = image.attributes.get("src");
    if (!address || isUnseenImage(image) || image.classes.includes("emoji")) {
      return;
    }
    // 配色の印は、取る画像を変えないので、同じ画像とみなす。
    const key = withoutToken(address.replace(/#.*$/, ""));
    const replaceable =
      besideSource || image.oneScheme || image.attributes.has("srcset");
    // 替わりうる画像でも、ほかの所でそのまま見えていれば、見えた画像とする。
    if (images.get(key)?.replaceable ?? true) {
      images.set(key, { address, replaceable });
    }
  };
  // `picture` ではなく `source` の有無で見る。深さの上限を超えた `picture` は、木に残らないため。
  const collect = (nodes: readonly Node[], besideSource: boolean) => {
    const elements = nodes.filter((node) => typeof node !== "string");
    const beside =
      besideSource || elements.some((element) => element.tag === "source");
    for (const element of elements) {
      if (element.tag === "img") add(element, beside);
      collect(element.children, beside);
    }
  };
  collect(parse(html).children, false);
  return [...images.values()];
}
