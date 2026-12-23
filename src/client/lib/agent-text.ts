import {
  type HastNode,
  hastText,
  MAX_TREE_DEPTH,
} from "@/client/lib/phrase-breaks";

// 見えている文字が、行き先そのものか。`www.example.com` の自動リンクは、行き先に `http://` が付くので、付く前の形も同じとみなす。
function showsHref(visible: string, href: string): boolean {
  const bare = href.replace(/^(?:https?:\/\/|mailto:)/i, "");
  return visible === href || visible === bare;
}

function isLink(node: HastNode): boolean {
  return node.type === "element" && node.tagName === "a";
}

// リンクを、押せない文字に替える。行き先が見えている文字と違えば、後ろに括弧で添える。`depth` は、リンクの節の深さである。
function unwrapLink(node: HastNode, depth: number): readonly HastNode[] {
  const children = (node.children ?? []).map((child) =>
    replaceLinks(child, depth + 1),
  );
  const href = node.properties?.["href"];
  // `#` で始まる行き先は、同じページの中への移動である。エージェントの文には、移る先がないので、添えない。
  if (
    typeof href !== "string" ||
    href.startsWith("#") ||
    showsHref(hastText(node), href)
  ) {
    return children;
  }
  return [...children, { type: "text", value: ` (${href})` }];
}

// `depth` 段目の節のリンクを替える。上限(`MAX_TREE_DEPTH`)より深ければ、中身を文字だけにする。リンクは残らない。
function replaceLinks(node: HastNode, depth: number): HastNode {
  if (node.children === undefined) return node;
  if (depth > MAX_TREE_DEPTH) return { type: "text", value: hastText(node) };
  return {
    ...node,
    children: node.children.flatMap((child) =>
      isLink(child)
        ? unwrapLink(child, depth + 1)
        : [replaceLinks(child, depth + 1)],
    ),
  };
}

/**
 * 木の中のリンクを、押せない文字に替えた、新しい木を返す。
 *
 * エージェントが書いた文には、押せるリンクを出さない。リンク先は、エージェントが選べる値であるため。
 * 書かれた文字を、そのまま出す。行き先が見えている文字と違えば、後ろに ` (行き先)` を添える。
 * ただし `#` で始まる行き先(同じページの中への移動)は、添えない。
 * 行き先は文字として出すだけなので、`javascript:` のような値も、押せない。
 * `MAX_TREE_DEPTH` より深い入れ子は、中身を文字だけにする。呼び出しを重ねすぎて落ちないため。リンクは残らない。
 * 元の木は変えない。
 *
 * @param node 木の根か、その中の節。
 * @returns リンクを替えた木。子を持たない節は、そのまま返す。
 */
export function replaceLinksWithText<T extends HastNode>(node: T): T {
  if (node.children === undefined) return node;
  return {
    ...node,
    children: node.children.flatMap((child) =>
      isLink(child) ? unwrapLink(child, 1) : [replaceLinks(child, 1)],
    ),
  };
}

// 見出しの要素の名前から、段(1から6)を読む。見出しでなければ undefined。
function headingLevelOf(tagName: string | undefined): number | undefined {
  const match = /^h([1-6])$/.exec(tagName ?? "");
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** 文書の中の、今開いている見出しの並び。書かれた段が浅い順に、書かれた段と置いた段を持つ。 */
type Outline = { source: number; target: number }[];

// 書かれた段が `source` の見出しを置く段を決め、並びに加える。
// `source` 以上の見出しは、閉じる。残った一番深い見出しが、親である。
function place(outline: Outline, source: number, base: number): number {
  while ((outline.at(-1)?.source ?? 0) >= source) outline.pop();
  const parent = outline.at(-1);
  const target = parent === undefined ? base : Math.min(parent.target + 1, 6);
  outline.push({ source, target });
  return target;
}

/**
 * 木の中の見出しを、文書の見出しの並びに合わせて下げた新しい木を返す。
 *
 * 文の見出しは、その文を置く場所の見出しの、すぐ下から始める。
 * `base` は、文の見出しの一番上の段である。ページの見出し(h1)の直下なら 2、節の見出し(h2)の下なら 3、調査内容の題(h3)の下なら 4。
 * 文の最初の見出しは、何段で書かれていても `base` に置く。
 * 次からの見出しは、書かれた段が自分より浅い、一番近い見出しの1つ下に置く。そういう見出しがなければ `base` に置く。
 * 同じ段で書かれた、同じ親の下の見出しは、同じ段になる。h6 を超えない。
 * 段は飛ばさない。h2 の次が h4 でも、h2 の1つ下に置く。
 * 見出しの段が飛ぶと、読み上げの見出しの一覧で、途中の段が抜けるため。
 * h4 より下は、本文と同じ大きさの太字になる(`MarkdownBody` と同じ決まり)。
 * 元の木は変えない。
 *
 * @param node 木の根か、その中の節。
 * @param base 文の見出しの一番上の段(2 から 6)。
 * @returns 見出しを下げた木。子を持たない節は、そのまま返す。
 */
export function demoteHeadings<T extends HastNode>(node: T, base: number): T {
  if (node.children === undefined) return node;
  const outline: Outline = [];
  return {
    ...node,
    children: node.children.map((child) => demote(child, 1, base, outline)),
  };
}

// `depth` 段目の節の見出しを下げる。上限(`MAX_TREE_DEPTH`)より深ければ、中身を文字だけにする。
// 見出しは、文書の順(木の先頭から)に見る。
function demote(
  node: HastNode,
  depth: number,
  base: number,
  outline: Outline,
): HastNode {
  if (node.children === undefined) return node;
  if (depth > MAX_TREE_DEPTH) return { type: "text", value: hastText(node) };
  const level = headingLevelOf(node.tagName);
  let tagName: string | undefined;
  if (level !== undefined) {
    tagName = `h${place(outline, level, base)}`;
  }
  return {
    ...node,
    ...(tagName === undefined ? {} : { tagName }),
    children: node.children.map((child) =>
      demote(child, depth + 1, base, outline),
    ),
  };
}

/**
 * react-markdown の `rehypePlugins` に渡す、エージェントが書いた文のための変換。
 *
 * リンクを押せない文字に替え(`replaceLinksWithText`)、見出しを下げる(`demoteHeadings`)。
 *
 * @param options `base` は、文の見出しの一番上の段(`demoteHeadings`)。
 * @returns 木を受け取り、2つの変換をかけた木を返す変換の関数。
 */
export function rehypeAgentText(options: {
  readonly base: number;
}): <T extends HastNode>(tree: T) => T {
  return (tree) => demoteHeadings(replaceLinksWithText(tree), options.base);
}
