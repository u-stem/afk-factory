import { MAX_TREE_DEPTH } from "@/client/lib/phrase-breaks";

/**
 * remark(Markdown の構文木)の節。ここで読む項目だけを書く。
 *
 * mdast の型は `@types/mdast`(開発用)にあり、本番のコードから読めないので、形だけを書く。
 */
export type MdastNode = {
  readonly type: string;
  readonly value?: string;
  readonly label?: string | null;
  readonly identifier?: string;
  readonly children?: readonly MdastNode[];
};

function labelOf(node: MdastNode): string {
  return node.label ?? node.identifier ?? "";
}

// 節の下の文字を、順につなげる。コードの文字(`value` を持つ節)も含める。呼び出しは重ねず、自分で積んだ列でたどる。
function textBelow(root: MdastNode): string {
  const parts: string[] = [];
  const pending: MdastNode[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.value !== undefined) parts.push(node.value);
    // 後ろから積み、前のサブ項目から取り出す。
    for (const child of (node.children ?? []).toReversed()) pending.push(child);
  }
  return parts.join("");
}

// `depth` 段目の節を直す。脚注の参照と定義は、書かれたとおりの文字にする。
// 上限(`MAX_TREE_DEPTH`)より深ければ、中身を文字だけにする。深い所の脚注が、末尾の脚注の節を作らないため。
function literal(node: MdastNode, depth: number): readonly MdastNode[] {
  if (node.type === "footnoteReference") {
    return [{ type: "text", value: `[^${labelOf(node)}]` }];
  }
  if (node.type === "footnoteDefinition") {
    const prefix: MdastNode = { type: "text", value: `[^${labelOf(node)}]: ` };
    const children = (node.children ?? []).flatMap((child) =>
      literal(child, depth + 1),
    );
    const [first, ...rest] = children;
    if (first?.type === "paragraph") {
      return [
        { ...first, children: [prefix, ...(first.children ?? [])] },
        ...rest,
      ];
    }
    return [{ type: "paragraph", children: [prefix] }, ...children];
  }
  if (node.children === undefined) return [node];
  if (depth > MAX_TREE_DEPTH) return [{ type: "text", value: textBelow(node) }];
  return [
    {
      ...node,
      children: node.children.flatMap((child) => literal(child, depth + 1)),
    },
  ];
}

/**
 * 木の中の脚注(GFM の `[^1]` と `[^1]: 本文`)を、書かれたとおりの文字に替えた、新しい木を返す。
 *
 * 参照は `[^1]` の文字に、定義は `[^1]: ` で始まる段落にする。
 * 脚注として描くと、参照が `#user-content-fn-1` へのリンクになり、末尾に脚注の節ができ、`id` が作られる。
 * 報告は、調査内容の1件ごとに本文を別々に描くので、同じ `id` が何度も並び、リンクは押せないのに行き先だけが残る。
 * 元の木は変えない。
 *
 * @param tree 木の根。
 * @returns 脚注を文字に替えた木。
 */
export function literalFootnotes<T extends MdastNode>(tree: T): T {
  if (tree.children === undefined) return tree;
  return {
    ...tree,
    children: tree.children.flatMap((child) => literal(child, 1)),
  };
}

/**
 * react-markdown の `remarkPlugins` に渡す、脚注を書かれたとおりの文字にする変換。
 *
 * @returns 木を受け取り、`literalFootnotes` をかけた木を返す変換の関数。
 */
export function remarkLiteralFootnotes(): <T extends MdastNode>(tree: T) => T {
  return literalFootnotes;
}
