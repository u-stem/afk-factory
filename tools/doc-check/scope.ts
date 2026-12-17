/**
 * 層と依存の規則の文書の、範囲を守るための取り出し。
 *
 * 見出しと、1つのファイルを名指す書き方を、文書から取り出す。
 * 何を許すかは `scope.medium.test.ts` にある。
 */
import { inlineCodes, withoutFences } from "./references";

// `##` と `###` の見出し。`#` の数を残して、節の入れ子も固定できるようにする。
const SECTION_HEADING = /^(#{2,3})[ \t]+(.+?)[ \t]*$/;

// 1つのファイルの名前。拡張子で終わる。ワイルドカード、置き場の名前(`<name>`)、空白を含むものは入らない。
const FILE_NAME =
  /^[\w@./-]*[\w-]\.(?:ts|tsx|js|cjs|mjs|json|html|css|md|yml|yaml|toml|sql|png|svg|lock)$/;

/**
 * 文書の `##` と `###` の見出しを、文書の順に返す。
 *
 * @param markdown 文書の本文。
 * @returns `## 見出し` の形。バッククォートは除く。コードブロックの中は読まない。
 */
export function sectionHeadings(markdown: string): string[] {
  return withoutFences(markdown)
    .split("\n")
    .flatMap((line) => {
      const match = SECTION_HEADING.exec(line);
      return match?.[1] === undefined || match[2] === undefined
        ? []
        : [`${match[1]} ${match[2].replaceAll("`", "")}`];
    });
}

/**
 * 文書の中で、バッククォートで囲んで1つのファイルを名指した書き方を返す。
 *
 * フォルダ、ワイルドカード、置き場の名前、リンクの行き先は返さない。
 *
 * @param markdown 文書の本文。
 * @returns 書かれたままの名前。重ねず、出てきた順。
 */
export function fileMentions(markdown: string): string[] {
  const names = inlineCodes(withoutFences(markdown)).filter((code) =>
    FILE_NAME.test(code),
  );
  return Array.from(new Set(names));
}
