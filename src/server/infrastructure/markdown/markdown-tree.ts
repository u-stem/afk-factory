import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import type { Span } from "@/server/domain/text-span";

/** 読んだ Markdown の木の根。 */
export type MarkdownRoot = ReturnType<typeof fromMarkdown>;

/** 読んだ Markdown の木の節。 */
export type MarkdownNode = MarkdownRoot["children"][number];

// GFM(表、取り消し線、タスクの一覧、脚注、URL の自動リンク)を読む拡張。
// 自動リンクの変換(`transforms`)は外す。変換が、前後の文の節から、元の文の位置を消すため。
// 自動リンクそのものは、字句を読む段階で、節になる。位置も持つ。
const SYNTAX = [gfm()];
const FROM_MARKDOWN = gfmFromMarkdown().map((extension) => ({
  ...extension,
  transforms: [],
}));

/**
 * Markdown を、CommonMark と GFM の規則で読む。
 *
 * GitHub のコメントと同じ規則で読む。節は、元の文の位置(文字の番号)を持つ。
 *
 * @param text Markdown。
 */
export function parseMarkdown(text: string): MarkdownRoot {
  return fromMarkdown(text, {
    extensions: SYNTAX,
    mdastExtensions: FROM_MARKDOWN,
  });
}

/**
 * 節の、元の文の中の範囲。位置を持たない節は null。
 *
 * @param node 節。
 */
export function spanOf(node: MarkdownRoot | MarkdownNode): Span | null {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? null : { start, end };
}

/**
 * 節の子の並び。子を持たない節は空。
 *
 * @param node 節。
 */
export function childrenOf(
  node: MarkdownRoot | MarkdownNode,
): readonly MarkdownNode[] {
  return "children" in node ? node.children : [];
}

/**
 * 節と、その子孫を、文書の順に渡す。
 *
 * 入れ子が深くても、呼び出しの深さが増えないように、自分で積む。
 *
 * @param node 根か節。
 * @param visit 節ごとに呼ぶ関数。`false` を返すと、その節の子には入らない。
 */
export function walk(
  node: MarkdownRoot | MarkdownNode,
  visit: (node: MarkdownRoot | MarkdownNode) => boolean | void,
): void {
  const pending: (MarkdownRoot | MarkdownNode)[] = [node];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (visit(next) === false) continue;
    // 後ろの子から積むと、前の子から取り出せる。
    for (const child of childrenOf(next).toReversed()) pending.push(child);
  }
}

/** 節の置かれた場所。`walkContext` が、祖先の種類から求める。 */
export type NodeContext = {
  /** リンクの説明の中か(`[説明](宛先)`、`[説明][ラベル]`)。 */
  readonly inLink: boolean;
  /** 表のセルの中か。 */
  readonly inTable: boolean;
};

/**
 * 節と、その子孫を、文書の順に渡す。節が置かれた場所(リンクの中か、表のセルの中か)も渡す。
 *
 * 位置を持たない節は、渡さずに、子へ進む。入れ子が深くても、呼び出しの深さが増えないように、自分で積む。
 *
 * @param root 根。
 * @param visit 位置を持つ節ごとに呼ぶ関数。`false` を返すと、その節の子には入らない。
 */
export function walkContext(
  root: MarkdownRoot,
  visit: (
    node: MarkdownRoot | MarkdownNode,
    span: Span,
    context: NodeContext,
  ) => boolean | void,
): void {
  const pending: {
    node: MarkdownRoot | MarkdownNode;
    context: NodeContext;
  }[] = [{ node: root, context: { inLink: false, inTable: false } }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const span = spanOf(next.node);
    if (span !== null && visit(next.node, span, next.context) === false) {
      continue;
    }
    const context: NodeContext = {
      inLink:
        next.context.inLink ||
        next.node.type === "link" ||
        next.node.type === "linkReference",
      inTable: next.context.inTable || next.node.type === "tableCell",
    };
    for (const child of childrenOf(next.node).toReversed()) {
      pending.push({ node: child, context });
    }
  }
}

/**
 * 節と、その子孫を、文書の順に渡す。位置を持たない節は、渡さずに、子へ進む。
 *
 * @param node 根か節。
 * @param visit 位置を持つ節ごとに呼ぶ関数。`false` を返すと、その節の子には入らない。
 */
export function walkSpans(
  node: MarkdownRoot | MarkdownNode,
  visit: (node: MarkdownRoot | MarkdownNode, span: Span) => boolean | void,
): void {
  walk(node, (current) => {
    const span = spanOf(current);
    return span === null ? true : visit(current, span);
  });
}
