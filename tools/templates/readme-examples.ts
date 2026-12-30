/**
 * テンプレートの README.md に書いた、1つのファイルの全体の例を取り出す。
 *
 * 例の印は、コードブロックの直前の行(空行は飛ばす)が、次の1行だけの形であること。
 *
 *     `<パス>` の例です。
 *
 * 印のないコードブロックは、コマンドや一部の抜粋なので、例として扱わない。
 * 例が読み方の決まりに合うことは `product-extension.medium.test.ts` が確かめる。
 */

/** README に書いた、ファイル1つ分の例。 */
export type ReadmeExample = {
  /** 拡張リポジトリの直下からのパス。 */
  readonly path: string;
  /** コードブロックの中身。各行の末尾に改行を付ける。 */
  readonly content: string;
};

const MARK = /^`([^`\s]+)` の例です。$/;
const OPEN_FENCE = /^(`{3,})[^`]*$/;

/**
 * README の Markdown から、印の付いたコードブロックを文書の順に取り出す。
 *
 * @param markdown README.md の全文。
 * @returns 例の並び。印のないコードブロックは含めない。
 */
export function readmeExamples(markdown: string): ReadmeExample[] {
  const examples: ReadmeExample[] = [];
  // コードブロックの外で、最後に読んだ空でない行。
  let lastText = "";
  let open:
    { fence: number; path: string | undefined; lines: string[] } | undefined;
  for (const line of markdown.split("\n")) {
    if (open === undefined) {
      const fence = OPEN_FENCE.exec(line)?.[1];
      if (fence === undefined) {
        if (line.trim() !== "") lastText = line;
        continue;
      }
      open = { fence: fence.length, path: MARK.exec(lastText)?.[1], lines: [] };
      // 印は、直後の1つのコードブロックだけに効く。
      lastText = "";
      continue;
    }
    const closing = /^(`{3,})[ \t]*$/.exec(line)?.[1];
    if (closing !== undefined && closing.length >= open.fence) {
      if (open.path !== undefined) {
        examples.push({ path: open.path, content: toContent(open.lines) });
      }
      open = undefined;
      continue;
    }
    open.lines.push(line);
  }
  // 閉じていないコードブロックは、文書の終わりまでを中身とする。
  if (open?.path !== undefined) {
    examples.push({ path: open.path, content: toContent(open.lines) });
  }
  return examples;
}

function toContent(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join("");
}
