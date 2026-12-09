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
  if (typeof href !== "string" || showsHref(hastText(node), href)) {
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

// 見出しを、3段下げる。h4 より下は、h6 に留める。
const DEMOTED: ReadonlyMap<string, string> = new Map([
  ["h1", "h4"],
  ["h2", "h5"],
  ["h3", "h6"],
  ["h4", "h6"],
  ["h5", "h6"],
  ["h6", "h6"],
]);

/**
 * 木の中の見出しを、3段下げた新しい木を返す(h1 は h4、h4 より下は h6)。
 *
 * 根拠の本文の見出しが、根拠の題(h3)より目立たないようにするため。
 * h4 より下は、本文と同じ大きさの太字になる(`MarkdownBody` と同じ決まり)。
 * 元の木は変えない。
 *
 * @param node 木の根か、その中の節。
 * @returns 見出しを下げた木。子を持たない節は、そのまま返す。
 */
export function demoteHeadings<T extends HastNode>(node: T): T {
  if (node.children === undefined) return node;
  const tagName =
    node.tagName === undefined ? undefined : DEMOTED.get(node.tagName);
  return {
    ...node,
    ...(tagName === undefined ? {} : { tagName }),
    children: node.children.map((child) => demote(child, 1)),
  };
}

// `depth` 段目の節の見出しを下げる。上限(`MAX_TREE_DEPTH`)より深ければ、中身を文字だけにする。
function demote(node: HastNode, depth: number): HastNode {
  if (node.children === undefined) return node;
  if (depth > MAX_TREE_DEPTH) return { type: "text", value: hastText(node) };
  const tagName =
    node.tagName === undefined ? undefined : DEMOTED.get(node.tagName);
  return {
    ...node,
    ...(tagName === undefined ? {} : { tagName }),
    children: node.children.map((child) => demote(child, depth + 1)),
  };
}

/**
 * react-markdown の `rehypePlugins` に渡す、エージェントが書いた文のための変換。
 *
 * リンクを押せない文字に替え(`replaceLinksWithText`)、見出しを下げる(`demoteHeadings`)。
 *
 * @returns 木を受け取り、2つの変換をかけた木を返す変換の関数。
 */
export function rehypeAgentText(): <T extends HastNode>(tree: T) => T {
  return (tree) => demoteHeadings(replaceLinksWithText(tree));
}
