import { splitKeptParts } from "@/client/lib/wrapped-text";

/**
 * rehype(HTML の構文木)の節。ここで読む項目だけを書く。
 *
 * hast の型は `@types/hast`(開発用)にあり、本番のコードから読めないので、形だけを書く。
 */
export type HastNode = {
  readonly type: string;
  readonly value?: string;
  readonly tagName?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly children?: readonly HastNode[];
};

/**
 * 木をたどる深さの上限。これより深い入れ子は、中身を文字だけにして、それ以上たどらない。
 *
 * `>>>…` の引用や、深い箇条書きは、外部の入力で、何千段にもなる。再帰が、呼び出しの深さの上限を超えて、画面ごと落ちるため。
 * 人が読む入れ子は、数段である。
 */
export const MAX_TREE_DEPTH = 50;

/**
 * 木の中の文字を、順につなげる。
 *
 * 呼び出しを重ねず、自分で積んだ列でたどる。どれほど深い木でも、呼び出しの深さを超えないため。
 *
 * @param root 木の根か、その中の節。
 */
export function hastText(root: HastNode): string {
  const parts: string[] = [];
  const pending: HastNode[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === "text") {
      parts.push(node.value ?? "");
    } else if (node.children !== undefined) {
      // 後ろから積み、前の子から取り出す。
      for (const child of node.children.toReversed()) pending.push(child);
    }
  }
  return parts.join("");
}

// 等幅の中は、書いたとおりに折り返す。
const KEEP_AS_IS = new Set(["code", "pre"]);

function isKeptAsIs({ tagName }: HastNode): boolean {
  return tagName !== undefined && KEEP_AS_IS.has(tagName);
}

// 途中で改行させない部分を、`span` で包む(`WrappedText` と同じ)。
function keptNodes(value: string): readonly HastNode[] {
  return splitKeptParts(value).map((part): HastNode => {
    const text: HastNode = { type: "text", value: part.text };
    if (!part.keepTogether) return text;
    return {
      type: "element",
      tagName: "span",
      properties: { className: ["whitespace-nowrap"] },
      children: [text],
    };
  });
}

// `depth` 段目の節を包む。上限(`MAX_TREE_DEPTH`)より深ければ、中身を1つの文字の節にして、たどらない。
function keepInTree(node: HastNode, depth: number): readonly HastNode[] {
  if (node.type === "text") return keptNodes(node.value ?? "");
  if (node.children === undefined || isKeptAsIs(node)) return [node];
  if (depth > MAX_TREE_DEPTH) return [{ type: "text", value: hastText(node) }];
  return [
    {
      ...node,
      children: node.children.flatMap((child) => keepInTree(child, depth + 1)),
    },
  ];
}

/**
 * 木の中の文字の、途中で改行させない部分を `span` で包んだ、新しい木を返す。
 *
 * `code` と `pre` の中は包まない。元の木は変えない。
 * `MAX_TREE_DEPTH` より深い入れ子は、中身を文字だけにして、包まない。
 *
 * @param root 木の根。
 * @returns 包んだ木。子を持たない節は、そのまま返す。
 */
export function keepPartsTogether<T extends HastNode>(root: T): T {
  if (root.children === undefined) return root;
  return {
    ...root,
    children: root.children.flatMap((child) => keepInTree(child, 1)),
  };
}

/**
 * react-markdown の `rehypePlugins` に渡す、途中で改行させない部分を包む関数。
 *
 * @returns 木を受け取り、`keepPartsTogether` をかけた木を返す変換の関数。
 */
export function rehypeKeptParts(): <T extends HastNode>(tree: T) => T {
  return keepPartsTogether;
}
