import {
  KEEP_TOGETHER_CLASS,
  splitKeptTogether,
  splitPhrases,
} from "@/client/lib/phrases";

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

const WBR: HastNode = {
  type: "element",
  tagName: "wbr",
  properties: {},
  children: [],
};

// 等幅の中は、書いたとおりに折り返す。
const KEEP_AS_IS = new Set(["code", "pre"]);

// 記号の前後は、改行させない(phrases.tsx の `Phrases` と同じ)。
function phraseNodes(phrase: string): HastNode[] {
  return splitKeptTogether(phrase).map((part): HastNode => {
    const text: HastNode = { type: "text", value: part.text };
    if (!part.keepTogether) return text;
    return {
      type: "element",
      tagName: "span",
      properties: { className: KEEP_TOGETHER_CLASS.split(" ") },
      children: [text],
    };
  });
}

function breakNode(node: HastNode): HastNode[] {
  if (node.type !== "text") return [insertPhraseBreaks(node)];
  return splitPhrases(node.value ?? "").flatMap((phrase, index) =>
    index === 0 ? phraseNodes(phrase) : [WBR, ...phraseNodes(phrase)],
  );
}

/**
 * 木の中の文字を文節に分け、あいだに `<wbr>` を入れた新しい木を返す。
 *
 * ASCII の記号とその両隣の英数字と、英数字と日本語の間の1つの空白とその両隣は、`span` で包み、途中で改行させない(`splitKeptTogether`)。
 * `code` と `pre` の中は分けない。元の木は変えない。
 *
 * @param node 木の根か、その中の節。
 * @returns `<wbr>` を入れた木。子を持たない節は、そのまま返す。
 */
export function insertPhraseBreaks<T extends HastNode>(node: T): T {
  if (node.children === undefined) return node;
  if (node.tagName !== undefined && KEEP_AS_IS.has(node.tagName)) return node;
  return { ...node, children: node.children.flatMap(breakNode) };
}

/**
 * react-markdown の `rehypePlugins` に渡す、文節の切れ目に `<wbr>` を入れる関数。
 *
 * @returns 木を受け取り、`insertPhraseBreaks` をかけた木を返す変換の関数。
 */
export function rehypePhraseBreaks(): <T extends HastNode>(tree: T) => T {
  return insertPhraseBreaks;
}
