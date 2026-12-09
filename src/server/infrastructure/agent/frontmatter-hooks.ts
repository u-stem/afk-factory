import { foldName } from "@/server/domain/extension";

/**
 * 調べる frontmatter の長さの上限(文字数)。
 *
 * ファイルは、信頼しないリポジトリが書く。YAML として読めないときの、行ごとの走査と、
 * 読む側の解釈の差を、長さで抑えるため、上限を超える frontmatter は、調べずに、持つ部品を捨てる側に倒す。
 * 本文の長さは、数えない。
 */
export const MAX_FRONTMATTER_LENGTH = 256 * 1024;

/** `checkFrontmatterHooks` の答え。 */
export type FrontmatterHooksVerdict = "none" | "hooks" | "too_large";

// 先頭の区切りの行。エージェントの読み手の正規表現(`^---\s*\n`)と同じ、JS の `\s` を使う。
// NBSP、全角の空白、`\f`、`\v`、`U+FEFF` も空白とみなす。読み手より狭くしない。
// 読む前に、改行を `\n` にそろえる。BOM と、区切りの前の空白は、読み手が認めなくても、許す(広く拾うため)。
const OPENING = /^\s*---\s*\n/;

// 閉じる区切りの行。行の頭の `---` と、同じ行の空白だけ。`\s` は改行をまたぐので使わない(走査が線形で済むように)。
const CLOSING_LINE = /^---[^\S\n]*$/m;

// YAML として読めない frontmatter で、最上位のキーに見える `hooks`。
// 行の先頭(字下げは許す)か、`{` と `,` の直後にある `hooks:` を拾う。値の中の語(`runs hooks: see ...`)は拾わない。
// `\s` は改行にも合うので、字下げは `[ \t]` だけにする。`\s*` が続くと、空行の並びで、走査が長くかかるため。
const HOOKS_KEY_TEXT = /(?:^|[{,])[ \t]*(?:\?[ \t]*)?["']?hooks["']?[ \t]*:/m;

// 閉じる区切りまでの本文を、読み手の解釈ごとに集める。
// 読み手は、最初の `---`(行の途中でもよい)で閉じる。行の頭の `---` までを読む場合も、あわせて調べる。
// どちらかの `hooks` を拾えばよいので、長いほうを広く取る。閉じる区切りがなければ、残りのすべてを本文とみなす。
function blocksOf(content: string): readonly string[] {
  const text = content.replaceAll(/\r\n?/g, "\n");
  const opening = OPENING.exec(text);
  if (opening === null) return [];
  const rest = text.slice(opening[0].length);
  const anywhere = rest.indexOf("---");
  const atLine = CLOSING_LINE.exec(rest)?.index ?? rest.length;
  const wide = rest.slice(0, atLine);
  return anywhere === -1 || anywhere >= atLine
    ? [wide]
    : [rest.slice(0, anywhere), wide];
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasHooksKey(mapping: Record<string, unknown>): boolean {
  return Object.keys(mapping).some((key) => foldName(key) === "hooks");
}

// 1つの本文が、最上位に `hooks` のキーを持つか。
// 読めた結果が表なら、そのキーを見る。複数の文書(`...` や `---` で分かれる)は、並びとして読めるので、どれかの文書の表を見る。
// 読めない、または、表でも文書の並びでもない結果なら、行を走査する。
function blockHasHooks(block: string): boolean {
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(block);
  } catch {
    return HOOKS_KEY_TEXT.test(foldName(block));
  }
  if (isMapping(parsed)) return hasHooksKey(parsed);
  if (Array.isArray(parsed)) {
    const documents: readonly unknown[] = parsed;
    if (documents.some((item) => isMapping(item) && hasHooksKey(item))) {
      return true;
    }
  }
  return HOOKS_KEY_TEXT.test(foldName(block));
}

/**
 * skill かサブエージェントの Markdown の frontmatter が、`hooks` の最上位のキーを持つかを調べる。
 *
 * `hooks` は、skill やサブエージェントが呼び出されたときに、ホストでコマンドを動かせる。
 * エージェントの道具の呼び出しの外で動くので、信頼しない段(リポジトリの拡張)には渡せない。
 * 読み手の frontmatter の見つけ方より狭くならないよう、迷うときは、持つ側に倒す。
 * - 区切りは、読み手と同じ JS の空白(`\s`)を許す。BOM と区切りの前の空白、CRLF、CR も許す
 * - 閉じる区切りは、読み手の最初の `---` と、行の頭の `---` の、両方の解釈を調べる
 * - キーは、大文字と小文字、全角と半角の違いを同じとみなす(`foldName`)
 * - YAML として読めて、表か、表を含む文書の並びなら、最上位のキーを見る。`<<` の取り込みも、読んだ結果に現れる
 * - ほかの結果と、読めないときは、最上位のキーに見える `hooks:` が行にあれば、持つとみなす
 * - frontmatter が `MAX_FRONTMATTER_LENGTH` を超えるときは、調べずに `too_large` を返す
 *
 * @param content skill の `SKILL.md` か、サブエージェントのファイルの中身。
 * @returns `hooks` のキーを持つなら `hooks`。frontmatter がないか、持たないなら `none`。長すぎて調べなかったら `too_large`。
 */
export function checkFrontmatterHooks(
  content: string,
): FrontmatterHooksVerdict {
  const blocks = blocksOf(content);
  if (blocks.some((block) => block.length > MAX_FRONTMATTER_LENGTH)) {
    return "too_large";
  }
  return blocks.some(blockHasHooks) ? "hooks" : "none";
}
