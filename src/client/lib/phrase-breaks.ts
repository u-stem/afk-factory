import {
  keepTogetherClassName,
  needsBreakMark,
  type PhraseEdges,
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
      // 後ろから積み、前のサブ項目から取り出す。
      for (const child of node.children.toReversed()) pending.push(child);
    }
  }
  return parts.join("");
}

const WBR: HastNode = {
  type: "element",
  tagName: "wbr",
  properties: {},
  children: [],
};

// 等幅の中は、書いたとおりに折り返す。
const KEEP_AS_IS = new Set(["code", "pre"]);

// 中に文字を持てない要素(HTML の空要素)。
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

type Edge = { readonly text: string; readonly keptAsIs: boolean };

const NO_EDGE: Edge = { text: "", keptAsIs: false };

// 節の端にある、空でない文字の節の値と、そこまでたどる途中に `code` か `pre` があったか。
// `fromEnd` なら末尾の、そうでなければ先頭の節を探す。
// 端から子をたどり、文字が見つかったところで止める。節の文字をすべてつなげると、
// 入れ子の段ごとに下の段をすべて読み、深さの2乗で遅くなるため(`>>>…` の引用など、外部の入力で起きる)。
// 空要素(画像や改行)に当たったときも止め、端の文字はないものとする。
// 越えて奥の文字を見ると、画像を挟んだ空白を、その文字との間の空白として、改行させなくなるため。
// `depth` が上限(`MAX_TREE_DEPTH`)を超えたら、端の文字はないものとする。深い入れ子で、呼び出しを重ねすぎないため。
function edgeText(
  node: HastNode | undefined,
  fromEnd: boolean,
  depth = 0,
): Edge {
  if (node === undefined || depth > MAX_TREE_DEPTH) return NO_EDGE;
  if (node.type === "text") return { text: node.value ?? "", keptAsIs: false };
  const children = node.children ?? [];
  for (const child of fromEnd ? children.toReversed() : children) {
    if (isVoidElement(child)) return NO_EDGE;
    const edge = edgeText(child, fromEnd, depth + 1);
    if (edge.text !== "")
      return { ...edge, keptAsIs: edge.keptAsIs || isKeptAsIs(node) };
  }
  return NO_EDGE;
}

function isVoidElement(node: HastNode): boolean {
  return node.tagName !== undefined && VOID_ELEMENTS.has(node.tagName);
}

function isKeptAsIs(node: HastNode): boolean {
  return node.tagName !== undefined && KEEP_AS_IS.has(node.tagName);
}

// 記号の前後は、改行させない(phrases.tsx の `Phrases` と同じ)。
function phraseNodes(phrase: string, edges: PhraseEdges): HastNode[] {
  return splitKeptTogether(phrase, edges).map((part): HastNode => {
    const text: HastNode = { type: "text", value: part.text };
    if (!part.keepTogether) return text;
    return {
      type: "element",
      tagName: "span",
      properties: { className: keepTogetherClassName(part.text).split(" ") },
      children: [text],
    };
  });
}

function breakNode(
  node: HastNode,
  index: number,
  siblings: readonly HastNode[],
  depth: number,
): HastNode[] {
  if (node.type !== "text") return [breakTree(node, depth)];
  const value = node.value ?? "";
  if (value === "") return [];
  // 隣の要素(リンクや強調、`code` など、行の中の要素)の文字も見て、`` `code` を`` のような端の空白でも改行させない。
  // `code` と `pre` の中は包まないので、端が記号の並びでも、隣として扱う(`PhraseEdges`)。
  const before = edgeText(siblings[index - 1], true);
  const after = edgeText(siblings[index + 1], false);
  const edges = {
    before: before.text,
    beforeKeptAsIs: before.keptAsIs,
    after: after.text,
    afterKeptAsIs: after.keptAsIs,
  };
  const phrases = splitPhrases(value, edges);
  return phrases.flatMap((phrase, at) => {
    const nodes = phraseNodes(phrase, {
      ...edges,
      before: at === 0 ? edges.before : "",
      after: at === phrases.length - 1 ? edges.after : "",
    });
    return at > 0 && needsBreakMark(phrase) ? [WBR, ...nodes] : nodes;
  });
}

/**
 * 木の中の文字を文節に分け、あいだに `<wbr>` を入れた新しい木を返す。
 *
 * ASCII の記号とその両隣の英数字と、英数字と日本語の間の1つの空白とその両隣は、`span` で包み、途中で改行させない(`splitKeptTogether`)。
 * 空白の決まりは、リンクや強調、`code` など、行の中の要素の端もまたぐ(`` `code` を`` の空白でも改行させない)。
 * 包む `span` は、その要素の外の文字だけを包む。
 * `code` と `pre` の中は分けない。元の木は変えない。
 * `MAX_TREE_DEPTH` より深い入れ子は、中身を文字だけにして、分けない。
 *
 * @param node 木の根か、その中の節。
 * @returns `<wbr>` を入れた木。子を持たない節は、そのまま返す。
 */
export function insertPhraseBreaks<T extends HastNode>(node: T): T {
  if (node.children === undefined) return node;
  if (isKeptAsIs(node)) return node;
  return {
    ...node,
    children: node.children.flatMap((child, index, siblings) =>
      breakNode(child, index, siblings, 1),
    ),
  };
}

// `depth` 段目の節を分ける。上限(`MAX_TREE_DEPTH`)より深ければ、中身を1つの文字の節にして、たどらない。
function breakTree(node: HastNode, depth: number): HastNode {
  if (node.children === undefined) return node;
  if (isKeptAsIs(node)) return node;
  if (depth > MAX_TREE_DEPTH) return { type: "text", value: hastText(node) };
  return {
    ...node,
    children: node.children.flatMap((child, index, siblings) =>
      breakNode(child, index, siblings, depth + 1),
    ),
  };
}

/**
 * react-markdown の `rehypePlugins` に渡す、文節の切れ目に `<wbr>` を入れる関数。
 *
 * @returns 木を受け取り、`insertPhraseBreaks` をかけた木を返す変換の関数。
 */
export function rehypePhraseBreaks(): <T extends HastNode>(tree: T) => T {
  return insertPhraseBreaks;
}
