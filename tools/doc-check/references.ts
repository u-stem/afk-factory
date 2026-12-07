/**
 * 文書が名指しする、リポジトリのパスとシンボルを取り出す。
 *
 * 文書の指す先がコードの変更で消えても、気づけないことを防ぐための検査の部品。
 * 存在の確かめ方は `references.medium.test.ts` にある。
 */

// このリポジトリのパスとみなす、先頭のフォルダ。
const REPOSITORY_FOLDERS = ["src/", "tools/", "docs/", "bin/", ".github/"];

// 1 つのパスを指さない書き方。ワイルドカード、置き場の名前(`<name>`)、ルートのパラメータ(`:id`)。
const PLACEHOLDER = /[*<:]/;

// バッククォート 1 つで囲んだ文字列。改行はまたがない。
const INLINE_CODE = /`([^`\n]+)`/g;

// `<パス>` の `<シンボル>` の並び。
const SYMBOL_REFERENCE = /`([^`\s]+)` の `([^`\n]+)`/g;

/** 文書が、あるファイルの中のシンボルを指している。 */
export type SymbolReference = {
  readonly path: string;
  readonly symbol: string;
};

// フェンス付きのコードブロックを除く。中のバッククォートが、本文の組み合わせを崩さないようにするため。
function withoutFences(markdown: string): string {
  return markdown.replace(/^(`{3,}|~{3,}).*\n[\s\S]*?^\1[ \t]*$/gm, "");
}

// 1 つのパスを指す文字列か。空白を含めば、コマンドなどとみなして除く。
function isCheckablePath(code: string): boolean {
  return (
    REPOSITORY_FOLDERS.some((folder) => code.startsWith(folder)) &&
    !/\s/.test(code) &&
    !PLACEHOLDER.test(code)
  );
}

/**
 * 文書の中で、バッククォートで囲んだリポジトリのパスを、文書の順に返す。
 *
 * 置き場の名前やワイルドカードを含むパスと、コードブロックの中は返さない。
 *
 * @param markdown 文書の本文。
 * @returns 先頭が `src/`、`tools/`、`docs/`、`bin/`、`.github/` のパス。
 */
export function pathReferences(markdown: string): string[] {
  return Array.from(withoutFences(markdown).matchAll(INLINE_CODE)).flatMap(
    (match) => {
      const code = match[1];
      return code !== undefined && isCheckablePath(code) ? [code] : [];
    },
  );
}

/**
 * 文書の中で、`` `<パス>` の `<シンボル>` `` の形で、ファイルの中のシンボルを指している箇所を返す。
 *
 * @param markdown 文書の本文。
 * @returns パスがリポジトリのパスの箇所だけ。文書の順。
 */
export function symbolReferences(markdown: string): SymbolReference[] {
  return Array.from(withoutFences(markdown).matchAll(SYMBOL_REFERENCE)).flatMap(
    (match) => {
      const [, path, symbol] = match;
      return path !== undefined && symbol !== undefined && isCheckablePath(path)
        ? [{ path, symbol }]
        : [];
    },
  );
}
