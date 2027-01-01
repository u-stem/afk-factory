import { code, plain, type TextPart } from "@/client/lib/text-parts";

// 空でない、バッククォートで囲んだ片。
const INLINE_CODE = /`([^`\n]+)`/g;

/**
 * エージェントが書いた1行の文を、ただの文と名前の片に分ける。バッククォートで囲んだ部分を、名前の片にする。
 *
 * 調査内容の題と、結論の確信度の理由に使う。Markdown としては読まない(見出しの中にリンクなどを置かせない)。
 * エージェントが、関数やファイルの名前をバッククォートで囲んで書くので、囲みの記号をそのまま出さず、コードの字体で出す。
 * 閉じていない記号と、中身のない記号は、ただの文字として残す。
 *
 * @param title 1行の文。
 */
export function titleParts(title: string): readonly TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of title.matchAll(INLINE_CODE)) {
    if (match.index > last) parts.push(plain(title.slice(last, match.index)));
    parts.push(code(match[0].slice(1, -1)));
    last = match.index + match[0].length;
  }
  if (last < title.length) parts.push(plain(title.slice(last)));
  return parts;
}

/**
 * エージェントが書いた題を、囲みの記号を除いた文字にする。
 *
 * 題は、Markdown として読まずに出すので、エージェントが名前を囲んだバッククォートが、そのまま見えるため。
 * レビューの指摘、設計への反論、提案の問題の題に使う。短い題が続けて並び、字体が混ざると読みにくいので、コードの字体(`titleParts`)にはしない。
 *
 * @param title 題。
 * @returns 題の文字。閉じていない記号と、中身のない記号は残る。
 */
export function titleText(title: string): string {
  return titleParts(title)
    .map(({ text }) => text)
    .join("");
}
