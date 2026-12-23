import { headingAnchor } from "@/client/features/docs/lib/doc-text";
import { type HastNode, hastText } from "@/client/lib/phrase-breaks";

/** 囲みの種類。GitHub の Markdown の `> [!NOTE]` などの書き方を使い、GitHub で開いても囲みになるようにする。 */
const CALLOUT_KINDS = ["note", "tip", "warning"] as const;

/** 囲みの種類の1つ。 */
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

const MARKER = /^\[!(NOTE|TIP|WARNING)\]$/;

/**
 * 値が、囲みの種類かを判定する。
 *
 * @param value 節の属性 `data-callout` の値。
 */
export function isCalloutKind(value: unknown): value is CalloutKind {
  return CALLOUT_KINDS.some((kind) => kind === value);
}

// 印の後ろの改行(`<br>` と、その後ろの改行の文字)を除く。残すと、囲みの本文の前に空の行ができるため。
function afterMarker(children: readonly HastNode[]): readonly HastNode[] {
  const start = children.findIndex(
    (child, index) =>
      index > 0 && child.tagName !== "br" && child.value !== "\n",
  );
  return start === -1 ? [] : children.slice(start);
}

function toCallout(quote: HastNode): HastNode {
  const children = quote.children ?? [];
  const index = children.findIndex((child) => child.type === "element");
  const paragraph = children[index];
  const words = paragraph?.children ?? [];
  const kind = MARKER.exec(words[0]?.value ?? "")?.[1];
  if (paragraph === undefined || kind === undefined) return quote;
  return {
    ...quote,
    properties: { ...quote.properties, "data-callout": kind.toLowerCase() },
    children: children.with(index, {
      ...paragraph,
      children: afterMarker(words),
    }),
  };
}

function transformBlock(node: HastNode): HastNode {
  switch (node.tagName) {
    case "h2":
    case "h3":
      return {
        ...node,
        properties: { ...node.properties, id: headingAnchor(hastText(node)) },
      };
    case "blockquote":
      return toCallout(node);
    default:
      return node;
  }
}

/**
 * ガイドのページの木に、見出しの `id` と、囲みの印を付ける。
 *
 * 見るのは、木のいちばん上の段だけである。見出しと囲みは、箇条書きの中に書かないため。
 *
 * @param tree 木の根。
 * @returns 印を付けた、新しい木。元の木は変えない。
 */
export function transformDocTree<T extends HastNode>(tree: T): T {
  if (tree.children === undefined) return tree;
  return { ...tree, children: tree.children.map(transformBlock) };
}

/** react-markdown の `rehypePlugins` に渡す、`transformDocTree` をかける変換。 */
export function rehypeDocTree(): <T extends HastNode>(tree: T) => T {
  return transformDocTree;
}
