import { common, createLowlight } from "lowlight";

import { type HastNode, MAX_TREE_DEPTH } from "@/client/lib/phrase-breaks";

/**
 * highlight.js が登録していない、SQL の方言の名前。`sql` の別名にする。
 *
 * ほかの別名(`sh`、`ts`、`yml`、`md` など)は、highlight.js の定義が持つものをそのまま使う。
 */
const SQL_ALIASES = ["mysql", "mariadb", "postgres", "postgresql", "sqlite"];

// Markdown の囲みコードを色分けする言語は、lowlight の `common`(highlight.js が一般的とする言語の組)と、上の別名である。
// 全言語(`all`)は読まない。包みが大きくなるため。
// 差分の部品の色分けは、これとは別に YAML だけを持つ(tools/build/highlight-plugin.ts)。
const LOWLIGHT = createLowlight(common);
LOWLIGHT.registerAlias({ sql: SQL_ALIASES });

// remark-rehype が、囲みコードの言語に付ける class の前置き。
const LANGUAGE_PREFIX = "language-";

/**
 * 色分けする囲みコードの、文字の数の上限。超えれば、色分けせずに出す。
 *
 * 色分けは描く前に同期で済ませるので、大きなコードでは画面が止まるため。
 */
export const MARKDOWN_HIGHLIGHT_MAX_CHARS = 100_000;

/** `highlightCodeBlocks` が使う色分けの道具。`lowlight` の形のうち、使う分だけを書く。 */
export type Highlighter = {
  readonly registered: (language: string) => boolean;
  readonly highlight: (
    language: string,
    value: string,
  ) => { readonly children: readonly HastNode[] };
};

// `code` に付いた `language-xxx` の言語。なければ undefined。
function languageOf(code: HastNode): string | undefined {
  const names = code.properties?.className;
  if (!Array.isArray(names)) return undefined;
  const found = names.find(
    (name) => typeof name === "string" && name.startsWith(LANGUAGE_PREFIX),
  );
  return typeof found === "string"
    ? found.slice(LANGUAGE_PREFIX.length)
    : undefined;
}

// `code` の中の文字。文字の節だけでできていなければ undefined。
function sourceOf(code: HastNode): string | undefined {
  if (code.children === undefined) return undefined;
  const parts: string[] = [];
  for (const child of code.children) {
    if (child.type !== "text" || child.value === undefined) return undefined;
    parts.push(child.value);
  }
  return parts.join("");
}

// 色分けできる `code` なら、色分けした子に替える。色分けできないときと、道具が失敗したときは、そのまま返す。
// 言語がないときと、一覧にない言語のときに色を付けないのは、当て推量の色を付けないため。
function highlightedCode(code: HastNode, highlighter: Highlighter): HastNode {
  const language = languageOf(code);
  const source = sourceOf(code);
  if (language === undefined || source === undefined) return code;
  if (source.length > MARKDOWN_HIGHLIGHT_MAX_CHARS) return code;
  try {
    if (!highlighter.registered(language)) return code;
    return {
      ...code,
      children: highlighter.highlight(language, source).children,
    };
  } catch {
    return code;
  }
}

function isCode(node: HastNode): boolean {
  return node.type === "element" && node.tagName === "code";
}

/**
 * 木の中の、言語つきの囲みコード(`pre` の直下の `code`)を色分けした、新しい木を返す。
 *
 * 一覧にない言語、言語のないコード、文の中のコード(`pre` の外の `code`)は、そのまま残す。
 * 色分けの class(`hljs-*`)を付けた `span` に替えるだけで、`code` の class(`language-xxx`)は残す。
 * 元の木は変えない。
 *
 * @param node 木の根か、その中の節。
 * @param highlighter 色分けの道具。既定は、`common` の言語と SQL の別名だけを持つ。
 * @returns 色分けした木。子を持たない節は、そのまま返す。
 */
export function highlightCodeBlocks<T extends HastNode>(
  node: T,
  highlighter: Highlighter = LOWLIGHT,
): T {
  if (node.children === undefined) return node;
  return {
    ...node,
    children: node.children.map((child) =>
      highlightChild(node, child, highlighter, 1),
    ),
  };
}

// 親の下の子を、色分けする。`depth` が上限(`MAX_TREE_DEPTH`)を超えたら、たどらない。呼び出しを重ねすぎて落ちないため。
function highlightChild(
  parent: HastNode,
  child: HastNode,
  highlighter: Highlighter,
  depth: number,
): HastNode {
  if (parent.type === "element" && parent.tagName === "pre" && isCode(child)) {
    return highlightedCode(child, highlighter);
  }
  if (child.children === undefined || depth > MAX_TREE_DEPTH) return child;
  return {
    ...child,
    children: child.children.map((grandchild) =>
      highlightChild(child, grandchild, highlighter, depth + 1),
    ),
  };
}

/**
 * react-markdown の `rehypePlugins` に渡す、囲みコードを色分けする関数。
 *
 * 描く前に同期で済ませるので、描いた後に色が替わってちらつくことがない。
 * 色は `hljs-*` の class で付け、トークンへの割り当ては src/client/styles/syntax.css が持つ。
 *
 * @returns 木を受け取り、`highlightCodeBlocks` をかけた木を返す変換の関数。
 */
export function rehypeSyntaxHighlight(): <T extends HastNode>(tree: T) => T {
  return (tree) => highlightCodeBlocks(tree);
}
