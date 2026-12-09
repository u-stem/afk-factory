import { foldName } from "@/server/domain/extension";

// 先頭の区切りの行。
const OPENING = /^---[ \t]*\n/;

// 閉じる区切りの行。
const CLOSING = /^---[ \t]*$/m;

// YAML として読めない frontmatter で、最上位のキーに見える `hooks`。
// 行の先頭(字下げは許す)か、`{` と `,` の直後にある `hooks:` を拾う。値の中の語(`runs hooks: see ...`)は拾わない。
const HOOKS_KEY_TEXT = /(?:^|[{,])\s*(?:\?\s*)?["']?hooks["']?\s*:/m;

// frontmatter の本文を取り出す。区切りで始まらなければ undefined。
// 閉じる区切りがなければ、残りのすべてを frontmatter とみなす。見逃すより、広く拾うほうを選ぶため。
function frontmatterOf(content: string): string | undefined {
  const text = content.replace(/^﻿/, "").replaceAll("\r\n", "\n");
  const opening = OPENING.exec(text);
  if (opening === null) return undefined;
  const rest = text.slice(opening[0].length);
  const closing = CLOSING.exec(rest);
  return closing === null ? rest : rest.slice(0, closing.index);
}

/**
 * skill かサブエージェントの Markdown の frontmatter が、`hooks` の最上位のキーを持つかを調べる。
 *
 * `hooks` は、skill やサブエージェントが呼び出されたときに、ホストでコマンドを動かせる。
 * エージェントの道具の呼び出しの外で動くので、信頼しない段(リポジトリの拡張)には渡せない。
 * 見逃すと、渡してしまうので、迷うときは、持つ側に倒す。
 * - キーは、大文字と小文字、全角と半角の違いを同じとみなす(`foldName`)
 * - YAML として読めるなら、読んだ結果の最上位のキーを見る。`<<` の取り込みも、読んだ結果に現れる
 * - YAML として読めないときは、最上位のキーに見える `hooks:` が行にあれば、持つとみなす
 *
 * @param content skill の `SKILL.md` か、サブエージェントのファイルの中身。
 * @returns `hooks` のキーを持つなら true。frontmatter がなければ false。
 */
export function hasFrontmatterHooks(content: string): boolean {
  const frontmatter = frontmatterOf(content);
  if (frontmatter === undefined) return false;
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(frontmatter);
  } catch {
    return HOOKS_KEY_TEXT.test(foldName(frontmatter));
  }
  return (
    typeof parsed === "object" &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    Object.keys(parsed).some((key) => foldName(key) === "hooks")
  );
}
